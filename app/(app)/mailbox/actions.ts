"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import type { FormState } from "@/components/action-form";
import { requireUser } from "@/lib/auth";
import { decryptPassword, encryptPassword } from "@/lib/crypto";
import { describeSmtpError, isLoginFailure, openTransport } from "@/lib/smtp";
import { createAdminClient } from "@/lib/supabase/admin";

const EMAIL_OK = /^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/;
const text = (data: FormData, name: string) => String(data.get(name) ?? "").trim();

function readSettings(data: FormData) {
  const settings = {
    from_name: text(data, "from_name"),
    postal_address: text(data, "postal_address"),
    timezone: text(data, "timezone"),
    daily_cap: Number(text(data, "daily_cap")),
  };
  let error: string | undefined;
  if (!settings.from_name) error = "Enter the name people will see.";
  else if (/[\r\n]/.test(settings.from_name)) error = "The name must be on one line.";
  else if (!settings.postal_address) error = "Enter a postal address. It's required in every email.";
  else if (!Number.isInteger(settings.daily_cap) || settings.daily_cap < 1 || settings.daily_cap > 100)
    error = "The daily limit must be between 1 and 100.";
  return { settings, error };
}

/** The signed-in user's own mailbox, or null. Row level security does the check. */
async function ownMailbox(data: FormData) {
  const { supabase, userId } = await requireUser();
  const { data: mailbox } = await supabase.from("mailboxes").select("*").eq("id", text(data, "id")).maybeSingle();
  return { supabase, userId, mailbox };
}

const GONE = { error: "That mailbox wasn't found. Reload the page." };
const FAILED = { error: "Something went wrong and nothing was saved. Try again." };

async function loginError(email: string, password: string) {
  const transport = openTransport(email, password);
  try {
    await transport.verify();
    return null;
  } catch (error) {
    return describeSmtpError(error);
  } finally {
    transport.close();
  }
}

export async function connectMailbox(_: FormState, data: FormData): Promise<FormState> {
  const { userId } = await requireUser();
  const email = text(data, "email").toLowerCase();
  const password = String(data.get("password") ?? "");
  const { settings, error: invalid } = readSettings(data);
  // Handed back so the form keeps what was typed. The password never is.
  const values = { email, ...settings, daily_cap: text(data, "daily_cap") };
  const fail = (error: string): FormState => ({ error, values });

  if (!EMAIL_OK.test(email)) return fail("Enter a valid email address.");
  if (!password) return fail("Enter the mailbox password.");
  if (invalid) return fail(invalid);

  // Prove they own the mailbox before saving anything about it.
  const refused = await loginError(email, password);
  if (refused) return fail(refused);

  const id = randomUUID();
  const admin = createAdminClient();
  const { error } = await admin.from("mailboxes").insert({ id, user_id: userId, email, ...settings });
  if (error?.code === "23505") return fail("That mailbox is already connected to an account.");
  if (error?.code === "23514") return fail("Check the timezone and other details, then try again.");
  if (error) return fail(FAILED.error);
  const { error: secretError } = await admin
    .from("mailbox_secrets")
    .insert({ mailbox_id: id, encrypted_password: encryptPassword(password, id) });
  revalidatePath("/mailbox");
  return secretError ? fail("The password couldn't be saved. Reload the page and enter it again.") : {};
}

export async function updatePassword(_: FormState, data: FormData): Promise<FormState> {
  const { mailbox } = await ownMailbox(data);
  if (!mailbox) return GONE;
  const password = String(data.get("password") ?? "");
  if (!password) return { error: "Enter the mailbox password." };
  const refused = await loginError(mailbox.email, password);
  if (refused) return { error: refused };
  const { error } = await createAdminClient().from("mailbox_secrets").upsert({
    mailbox_id: mailbox.id,
    encrypted_password: encryptPassword(password, mailbox.id),
    updated_at: new Date().toISOString(),
  });
  if (error) return FAILED;
  revalidatePath("/mailbox");
  return { ok: mailbox.paused ? "Password saved. Resume the mailbox when you're ready." : "Password saved." };
}

export async function updateSettings(_: FormState, data: FormData): Promise<FormState> {
  const { supabase, mailbox } = await ownMailbox(data);
  if (!mailbox) return GONE;
  const { settings, error: invalid } = readSettings(data);
  const values = { ...settings, daily_cap: text(data, "daily_cap") };
  if (invalid) return { error: invalid, values };
  const { error } = await supabase.from("mailboxes").update(settings).eq("id", mailbox.id);
  if (error) return { ...FAILED, values };
  revalidatePath("/mailbox");
  return { ok: "Settings saved.", values };
}

/** Sends one email to the mailbox itself. It can't be pointed at anyone else. */
export async function sendTest(_: FormState, data: FormData): Promise<FormState> {
  const { mailbox } = await ownMailbox(data);
  if (!mailbox) return GONE;
  const admin = createAdminClient();
  const { data: secret } = await admin
    .from("mailbox_secrets")
    .select("encrypted_password")
    .eq("mailbox_id", mailbox.id)
    .maybeSingle();
  if (!secret) return { error: "Enter the mailbox password first." };

  let password: string;
  try {
    password = decryptPassword(secret.encrypted_password, mailbox.id);
  } catch {
    return { error: "The saved password can't be read. Enter it again below." };
  }

  const transport = openTransport(mailbox.email, password);
  try {
    await transport.sendMail({
      from: { name: mailbox.from_name, address: mailbox.email },
      to: mailbox.email,
      subject: "Test from Outreach mailer",
      text: `Your mailbox is connected and can send.\n\n${mailbox.from_name}\n${mailbox.postal_address}\n`,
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

export async function setPaused(_: FormState, data: FormData): Promise<FormState> {
  const { supabase, mailbox } = await ownMailbox(data);
  if (!mailbox) return GONE;
  const paused = data.get("paused") === "true";
  const { error } = await supabase.from("mailboxes").update({ paused }).eq("id", mailbox.id);
  if (error) return FAILED;
  revalidatePath("/mailbox");
  return {};
}

export async function disconnect(_: FormState, data: FormData): Promise<FormState> {
  const { mailbox } = await ownMailbox(data);
  if (!mailbox) return GONE;
  const { error } = await createAdminClient().from("mailbox_secrets").delete().eq("mailbox_id", mailbox.id);
  if (error) return FAILED;
  revalidatePath("/mailbox");
  return {};
}
