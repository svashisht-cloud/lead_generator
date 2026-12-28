import "server-only";
import { revalidatePath } from "next/cache";
import type { Tables } from "@/lib/database.types";
import { decryptPassword } from "@/lib/crypto";
import { describeSmtpError, isLoginFailure, openTransport } from "@/lib/smtp";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Sends one email from a mailbox to that same mailbox. There is deliberately no way to pass
 * a recipient. The caller must already have checked that the user owns the mailbox.
 */
export async function sendToSelf(
  mailbox: Tables<"mailboxes">,
  mail: { subject: string; text: string },
): Promise<{ ok?: string; error?: string }> {
  const admin = createAdminClient();
  const { data: secret } = await admin
    .from("mailbox_secrets")
    .select("encrypted_password")
    .eq("mailbox_id", mailbox.id)
    .maybeSingle();
  if (!secret) return { error: "Enter the mailbox password on the Mailbox page first." };

  let password: string;
  try {
    password = decryptPassword(secret.encrypted_password, mailbox.id);
  } catch {
    return { error: "The saved password can't be read. Enter it again on the Mailbox page." };
  }

  const transport = openTransport(mailbox.email, password);
  try {
    await transport.sendMail({
      from: { name: mailbox.from_name, address: mailbox.email },
      to: mailbox.email,
      ...mail,
    });
    return { ok: `Test sent to ${mailbox.email}. Check that inbox.` };
  } catch (error) {
    const message = describeSmtpError(error);
    if (isLoginFailure(error)) {
      await admin.from("mailboxes").update({ paused: true, last_error: message }).eq("id", mailbox.id);
      revalidatePath("/mailbox");
    }
    return { error: message };
  } finally {
    transport.close();
  }
}
