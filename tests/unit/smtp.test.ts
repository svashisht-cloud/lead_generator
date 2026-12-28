import { afterEach, expect, test } from "vitest";
import { describeSmtpError, isLoginFailure, openTransport } from "@/lib/smtp";

afterEach(() => { delete process.env.SMTP_FAKE; delete process.env.VERCEL; });

test("uses GoDaddy over SSL with certificate checks and timeouts", () => {
  const { options } = openTransport("a@b.co", "pw") as unknown as { options: Record<string, unknown> };
  expect(options).toMatchObject({ host: "smtpout.secureserver.net", port: 465, secure: true, socketTimeout: 30_000 });
  expect(options.tls).toBeUndefined(); // certificate checks are on unless turned off here
});

test("the fake transport can't be switched on in production", () => {
  process.env.SMTP_FAKE = "1";
  expect("options" in openTransport("a@b.co", "pw")).toBe(false);
  process.env.VERCEL = "1";
  expect("options" in openTransport("a@b.co", "pw")).toBe(true);
});

test("errors never repeat what the server said", () => {
  const error = Object.assign(new Error("535 a@b.co hunter2 rejected"), { code: "EAUTH" });
  expect(isLoginFailure(error)).toBe(true);
  for (const e of [error, new Error("hunter2"), null]) expect(describeSmtpError(e)).not.toMatch(/hunter2|a@b\.co/);
});
