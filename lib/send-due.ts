import "server-only";
import { renderEmail, type Fields } from "@/lib/campaign";
import { decryptPassword } from "@/lib/crypto";
import type { Database } from "@/lib/database.types";
import { deliver, type Delivery } from "@/lib/deliver";
import { requireEnv } from "@/lib/env";
import { openTransport as realTransport, type Mail, type OpenTransport } from "@/lib/smtp";
import { createAdminClient } from "@/lib/supabase/admin";

type Claim = Database["public"]["Functions"]["claim_due_leads"]["Returns"][number];
type Outcome = Delivery["outcome"] | "skipped";

/** One run of the scheduler: send at most one email from each mailbox that is due. */
export async function sendDue(openTransport: OpenTransport = realTransport) {
  // Checked first: once a lead is claimed, a missing setting would waste them.
  const appUrl = new URL(requireEnv("APP_URL")).origin;
  requireEnv("MAILBOX_ENCRYPTION_KEY");
  const admin = createAdminClient();

  const { data: claims, error } = await admin.rpc("claim_due_leads");
  if (error) throw new Error(`Claiming leads failed: ${error.code}`);

  const outcomes = await Promise.all(claims.map((claim) => sendClaim(claim)));
  return { claimed: claims.length, outcomes };

  async function sendClaim(claim: Claim): Promise<Outcome> {
    const result = await attempt(claim);
    // If this can't be saved, the lead stays "sending" and becomes "unknown" after
    // 10 minutes. It is never sent again.
    for (let i = 0; i < 3; i++) {
      const { error } = await admin.rpc("record_send_result", {
        p_claim_id: claim.claim_id,
        p_outcome: result.outcome,
        p_message_id: result.messageId,
        p_error: result.error ?? undefined,
      });
      if (!error) break;
      console.error("record_send_result failed", claim.claim_id, result.outcome, error.code);
    }
    console.log("send", claim.claim_id, result.outcome);
    return result.outcome;
  }

  async function attempt(claim: Claim): Promise<{ outcome: Outcome; error: string | null; messageId?: string }> {
    const token = claim.unsubscribe_token;
    const { data: mailbox, error: loadError } = await admin
      .from("mailboxes")
      .select("unsubscribe_text, mailbox_secrets(encrypted_password)")
      .eq("id", claim.mailbox_id)
      .single();
    if (loadError) return { outcome: "not_sent", error: "The mailbox settings couldn't be loaded." };

    let mail: Mail;
    try {
      mail = {
        from: { name: claim.from_name, address: claim.mailbox_email },
        to: claim.lead_email,
        ...renderEmail(
          { subject: claim.subject, body: claim.body },
          { email: claim.lead_email, fields: claim.fields as Fields },
          {
            postalAddress: claim.postal_address,
            unsubscribeText: mailbox.unsubscribe_text,
            unsubscribeUrl: `${appUrl}/u/${token}`,
          },
        ),
        messageId: `<${claim.claim_id}@${claim.mailbox_email.split("@")[1]}>`,
        headers: {
          "List-Unsubscribe": `<${appUrl}/api/unsubscribe/${token}>`,
          "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        },
      };
    } catch {
      return { outcome: "skipped", error: "The email had a blank in it, so it wasn't sent." };
    }

    let password: string;
    try {
      password = decryptPassword(mailbox.mailbox_secrets!.encrypted_password, claim.mailbox_id);
    } catch {
      return { outcome: "auth_failed", error: "The saved mailbox password can't be read. Enter it again." };
    }

    const transport = openTransport(claim.mailbox_email, password);
    try {
      return { ...(await deliver(transport, mail)), messageId: mail.messageId };
    } finally {
      transport.close();
    }
  }
}
