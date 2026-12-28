import "server-only";
import { describeSmtpError, isLoginFailure, type Mail, type MailTransport } from "@/lib/smtp";

export type Delivery = {
  outcome: "sent" | "failed" | "unknown" | "not_sent" | "auth_failed";
  error: string | null;
};

type SmtpError = { code?: string; command?: string; responseCode?: number } | null;

/**
 * Send one email and decide what really happened.
 *
 * Logging in is a separate first step. nodemailer reports a timeout halfway through a message
 * exactly like a failure to connect (both ETIMEDOUT, command CONN), so its errors alone can't
 * tell "never sent" from "maybe sent". Anything unclear after the login is "unknown", which is
 * never retried.
 */
export async function deliver(transport: MailTransport, mail: Mail): Promise<Delivery> {
  try {
    await transport.verify();
  } catch (error) {
    return { outcome: isLoginFailure(error) ? "auth_failed" : "not_sent", error: describeSmtpError(error) };
  }

  try {
    await transport.sendMail({ signal: AbortSignal.timeout(60_000), ...mail });
    return { outcome: "sent", error: null };
  } catch (error) {
    const { code, command, responseCode } = (error as SmtpError) ?? {};
    if (isLoginFailure(error)) return { outcome: "auth_failed", error: describeSmtpError(error) };

    // Only an actual "no" from the server proves the message wasn't accepted.
    const refused = (code === "EENVELOPE" || code === "EMESSAGE") && (responseCode ?? 0) >= 400;
    if (refused && command === "MAIL FROM")
      // It's refusing us, not this lead, so the lead keeps their place.
      return { outcome: "not_sent", error: `GoDaddy wouldn't accept mail from this address (${responseCode}).` };
    if (refused && command === "RCPT TO")
      return { outcome: "failed", error: `The mail server refused this address (${responseCode}).` };
    if (refused) return { outcome: "failed", error: `The mail server refused the message (${responseCode}).` };

    return {
      outcome: "unknown",
      error: "The connection dropped while sending. It may have been sent, so check by hand.",
    };
  }
}
