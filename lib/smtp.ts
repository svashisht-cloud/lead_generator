import "server-only";
import nodemailer from "nodemailer";

export type Mail = {
  from: { name: string; address: string };
  to: string;
  subject: string;
  text: string;
  messageId?: string;
  headers?: Record<string, string>;
  /** Give up after this. By then the message may already have gone. */
  signal?: AbortSignal;
};

export interface MailTransport {
  verify(): Promise<unknown>;
  sendMail(mail: Mail): Promise<{ messageId: string }>;
  close(): void;
}

export type OpenTransport = (email: string, password: string) => MailTransport;

export const openTransport: OpenTransport = (email, password) => {
  // Never honoured on Vercel, so production can't silently pretend to send.
  if (process.env.SMTP_FAKE === "1" && !process.env.VERCEL) return fakeTransport(password);
  return nodemailer.createTransport({
    host: "smtpout.secureserver.net",
    port: 465,
    secure: true,
    auth: { user: email, pass: password },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
};

function fakeTransport(password: string): MailTransport {
  const login = async () => {
    if (password === "wrong") throw Object.assign(new Error("535 Authentication failed"), { code: "EAUTH" });
  };
  return {
    verify: login,
    async sendMail(mail) {
      await login();
      // For trying out the other results: refused@... and timeout@...
      if (mail.to.startsWith("refused"))
        throw Object.assign(new Error("550 No such user"), { code: "EENVELOPE", command: "RCPT TO", responseCode: 550 });
      if (mail.to.startsWith("timeout")) throw Object.assign(new Error("Timeout"), { code: "ETIMEDOUT", command: "CONN" });
      console.log(`[fake smtp] to ${mail.to}: ${mail.subject}`);
      return { messageId: mail.messageId ?? `<fake-${Date.now()}@localhost>` };
    },
    close() {},
  };
}

export const isLoginFailure = (error: unknown) => (error as { code?: string } | null)?.code === "EAUTH";

/** A message safe to show and store. Raw server replies can echo account details. */
export function describeSmtpError(error: unknown): string {
  const code = (error as { code?: string } | null)?.code;
  switch (code) {
    case "EAUTH":
      return "GoDaddy refused the login. Check the email address and password.";
    case "ECONNECTION":
    case "ETIMEDOUT":
    case "ESOCKET":
    case "EDNS":
      return "Couldn't connect to GoDaddy's mail server. Try again in a few minutes.";
    case "EENVELOPE":
    case "EMESSAGE":
      return "GoDaddy's mail server refused the message.";
    default:
      return "The mail server returned an unexpected error.";
  }
}
