// End to end below the browser: the real route, database functions and nodemailer, talking
// to a mail server that runs inside this test.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import nodemailer from "nodemailer";
import pg from "pg";
import { SMTPServer } from "smtp-server";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { OpenTransport } from "@/lib/smtp";

const db = new pg.Pool({ connectionString: "postgresql://postgres:postgres@127.0.0.1:54322/postgres", max: 3 });
const SECRET = randomBytes(32).toString("base64");
const received: { to: string; from: string; raw: string }[] = [];
let mode: "ok" | "refuse-login" | "refuse-sender" | "refuse-recipient" | "refuse-message" | "drop-mid-message" | "drop-after-accept" = "ok";
let port = 0;
let logins: string[] = [];

const reply = (code: number) => Object.assign(new Error("no"), { responseCode: code });
const smtp = new SMTPServer({
  secure: true,
  logger: false,
  onAuth(auth, _, done) {
    logins.push(`${auth.username}:${auth.password}`);
    if (mode === "refuse-login") done(reply(535)); else done(null, { user: auth.username });
  },
  onMailFrom: (_, __, done) => done(mode === "refuse-sender" ? reply(550) : null),
  onRcptTo: (_, __, done) => done(mode === "refuse-recipient" ? reply(550) : null),
  onData(stream, session, done) {
    if (mode === "drop-mid-message") {
      stream.resume();
      return smtp.connections.forEach((c) => (c as unknown as { _socket: { destroy(): void } })._socket.destroy());
    }
    const chunks: Buffer[] = [];
    stream.on("data", (c) => chunks.push(c));
    stream.on("end", () => {
      if (mode === "refuse-message") return done(reply(554));
      received.push({
        to: session.envelope.rcptTo[0].address,
        from: session.envelope.mailFrom ? session.envelope.mailFrom.address : "",
        raw: Buffer.concat(chunks).toString(),
      });
      // Accepted, but the "250 OK" never arrives: the case that causes double sends.
      if (mode === "drop-after-accept")
        return smtp.connections.forEach((c) => (c as unknown as { _socket: { destroy(): void } })._socket.destroy());
      done();
    });
  },
});
smtp.on("error", () => {});

const toTestServer: OpenTransport = (user, pass) =>
  nodemailer.createTransport({ host: "127.0.0.1", port, secure: true, auth: { user, pass }, tls: { rejectUnauthorized: false } });

vi.mock("@/lib/smtp", async (original) => ({
  ...(await original<typeof import("@/lib/smtp")>()),
  openTransport: ((user, pass) => toTestServer(user, pass)) satisfies OpenTransport,
}));

let cron: typeof import("@/app/api/cron/send/route");
let oneClick: typeof import("@/app/api/unsubscribe/[token]/route");
let encryptPassword: typeof import("@/lib/crypto").encryptPassword;

beforeAll(async () => {
  const status = JSON.parse(execFileSync("npx", ["supabase", "status", "-o", "json"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
  Object.assign(process.env, {
    NEXT_PUBLIC_SUPABASE_URL: status.API_URL,
    SUPABASE_SECRET_KEY: status.SECRET_KEY,
    MAILBOX_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    CRON_SECRET: SECRET,
    APP_URL: "https://mail.example.test",
  });
  await new Promise<void>((done) => smtp.listen(0, "127.0.0.1", done));
  port = (smtp.server.address() as AddressInfo).port;
  cron = await import("@/app/api/cron/send/route");
  oneClick = await import("@/app/api/unsubscribe/[token]/route");
  ({ encryptPassword } = await import("@/lib/crypto"));
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterAll(async () => { smtp.close(() => {}); await db.end(); });
beforeEach(async () => {
  mode = "ok"; received.length = 0; logins = [];
  await db.query("truncate send_history, leads, campaigns, suppressions, mailbox_secrets, mailboxes");
  await db.query("delete from auth.users where email like '%@send.invalid'");
});

const run = async (authorization = `Bearer ${SECRET}`) => {
  const response = await cron.POST(new Request("http://x/api/cron/send", { method: "POST", headers: { authorization } }));
  return { status: response.status, body: await response.json() };
};
let n = 0;
async function setUp(leads: { email: string; fields?: object }[]) {
  const id = ++n;
  const user = (await db.query("insert into auth.users (id, email) values (gen_random_uuid(), $1) returning id", [`u${id}@send.invalid`])).rows[0].id;
  const mailbox = (await db.query("insert into mailboxes (user_id, email, from_name, postal_address, timezone) values ($1, $2, 'Zoë Sender', '1 Test St', 'UTC') returning id", [user, `box${id}@mail.invalid`])).rows[0].id;
  await db.query("insert into mailbox_secrets values ($1, $2)", [mailbox, encryptPassword(`pw-${id}`, mailbox)]);
  const campaign = (await db.query("insert into campaigns (user_id, mailbox_id, name, subject, body, start_date, sending_days, start_time, end_time) values ($1, $2, 'C', 'Hi {first_name}', 'Dear {first_name}', '2026-01-01', '{1,2,3,4,5,6,7}', '00:00', '24:00') returning id", [user, mailbox])).rows[0].id;
  for (const l of leads) await db.query("insert into leads (user_id, campaign_id, email, fields) values ($1, $2, $3, $4)", [user, campaign, l.email, l.fields ?? { first_name: "Sam" }]);
  await db.query("update campaigns set status = 'active' where id = $1", [campaign]);
  return { id, user, mailbox, campaign };
}
const due = (mailbox: string) => db.query("update mailboxes set next_send_at = null where id = $1", [mailbox]);
const lead = async (email: string) => (await db.query("select * from leads where email = $1", [email])).rows[0];
const box = async (id: string) => (await db.query("select * from mailboxes where id = $1", [id])).rows[0];
const readable = (raw: string) =>
  raw.replace(/\r\n[ \t]+/g, " ").replace(/=\r\n/g, "").replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));

test("rejects a missing or wrong secret, and refuses to run without one set", async () => {
  await setUp([{ email: "a@lead.invalid" }]);
  for (const bad of ["", "Bearer ", "Bearer wrong", SECRET, `Bearer ${SECRET}x`]) expect((await run(bad)).status, bad).toBe(401);
  process.env.CRON_SECRET = "";
  expect((await run("Bearer ")).status).toBe(401);
  process.env.CRON_SECRET = SECRET;
  expect(received).toHaveLength(0);
  expect((await lead("a@lead.invalid")).status).toBe("pending");
});

test("sends one complete email, then waits", async () => {
  const s = await setUp([{ email: "a@lead.invalid" }, { email: "b@lead.invalid" }]);
  expect(await run()).toEqual({ status: 200, body: { claimed: 1, outcomes: ["sent"] } });
  expect(logins).toContain(`box${s.id}@mail.invalid:pw-${s.id}`); // decrypted correctly
  expect(received).toHaveLength(1);
  const mail = readable(received[0].raw);
  const { unsubscribe_token: token } = (await db.query("select * from send_history")).rows[0];
  expect(received[0].to).toBe("a@lead.invalid");
  expect(mail).toContain("Subject: Hi Sam");
  expect(mail).toContain("Dear Sam");
  expect(mail).toContain("1 Test St");
  expect(mail).toContain(`Don't want emails from me? Unsubscribe: https://mail.example.test/u/${token}`);
  expect(mail).toContain(`List-Unsubscribe: <https://mail.example.test/api/unsubscribe/${token}>`);
  expect(mail).toContain("List-Unsubscribe-Post: List-Unsubscribe=One-Click");
  const row = await lead("a@lead.invalid");
  expect(row.status).toBe("sent");
  expect(mail).toContain(`Message-ID: ${row.message_id}`);
  expect((await run()).body.claimed).toBe(0); // the next one isn't due yet
});

test("uses the mailbox's own unsubscribe wording", async () => {
  const s = await setUp([{ email: "a@lead.invalid" }]);
  await db.query("update mailboxes set unsubscribe_text = 'Not for you? Stop here:' where id = $1", [s.mailbox]);
  await run();
  const mail = readable(received[0].raw);
  expect(mail).toContain("Not for you? Stop here: https://mail.example.test/u/");
  expect(mail).not.toContain("Don't want emails");
});

test("overlapping runs send each lead once", async () => {
  const boxes = [];
  for (let i = 0; i < 4; i++) boxes.push(await setUp([{ email: `x${i}@lead.invalid` }, { email: `y${i}@lead.invalid` }]));
  for (let round = 0; round < 3; round++) {
    await Promise.all(Array.from({ length: 6 }, () => run()));
    for (const b of boxes) await due(b.mailbox);
  }
  expect(received).toHaveLength(8);
  expect(new Set(received.map((r) => r.to)).size).toBe(8);
});

test.each(["drop-mid-message", "drop-after-accept"] as const)("%s is unknown and never retried", async (how) => {
  const s = await setUp([{ email: "a@lead.invalid" }]);
  mode = how;
  expect((await run()).body.outcomes).toEqual(["unknown"]);
  mode = "ok";
  const before = received.length;
  for (let i = 0; i < 3; i++) { await due(s.mailbox); await run(); }
  expect(received).toHaveLength(before);
  expect(await lead("a@lead.invalid")).toMatchObject({ status: "unknown", message_id: expect.stringContaining("@mail.invalid>") });
});

test("a refused login returns the lead and pauses the mailbox", async () => {
  const s = await setUp([{ email: "a@lead.invalid" }]);
  mode = "refuse-login";
  expect((await run()).body.outcomes).toEqual(["auth_failed"]);
  expect((await lead("a@lead.invalid")).status).toBe("pending");
  const m = await box(s.mailbox);
  expect(m).toMatchObject({ paused: true });
  expect(m.last_error).toMatch(/refused the login/);
  expect(m.last_error).not.toContain(`pw-${s.id}`);
});

test("refusals: the lead's address and message are final, the sender's isn't", async () => {
  const s = await setUp([{ email: "a@lead.invalid" }, { email: "b@lead.invalid" }, { email: "c@lead.invalid" }]);
  mode = "refuse-recipient";
  expect((await run()).body.outcomes).toEqual(["failed"]);
  await due(s.mailbox); mode = "refuse-message";
  expect((await run()).body.outcomes).toEqual(["failed"]);
  await due(s.mailbox); mode = "refuse-sender";
  expect((await run()).body.outcomes).toEqual(["not_sent"]);
  expect((await lead("c@lead.invalid")).status).toBe("pending");
  expect((await box(s.mailbox)).paused).toBe(true); // three in a row
});

test("a server that can't be reached uses nothing up", async () => {
  await setUp([{ email: "a@lead.invalid" }]);
  const real = port; port = 1;
  expect((await run()).body.outcomes).toEqual(["not_sent"]);
  port = real;
  expect((await lead("a@lead.invalid")).status).toBe("pending");
  expect((await db.query("select 1 from send_history")).rowCount).toBe(0);
});

test("a blank field or unreadable password never reaches the mail server", async () => {
  await setUp([{ email: "a@lead.invalid", fields: { first_name: " " } }]);
  expect((await run()).body.outcomes).toEqual(["skipped"]);
  const s = await setUp([{ email: "b@lead.invalid" }]);
  await db.query("update mailbox_secrets set encrypted_password = 'v1.a.b.c' where mailbox_id = $1", [s.mailbox]);
  expect((await run()).body.outcomes).toEqual(["auth_failed"]);
  expect(logins).toHaveLength(0);
});

test("a missing setting stops the run before any lead is claimed", async () => {
  await setUp([{ email: "a@lead.invalid" }]);
  vi.spyOn(console, "error").mockImplementationOnce(() => {});
  delete process.env.APP_URL;
  expect((await run()).status).toBe(500);
  process.env.APP_URL = "https://mail.example.test";
  expect((await lead("a@lead.invalid")).status).toBe("pending");
});

test("one-click unsubscribe works by POST only, and survives deleting the campaign", async () => {
  const s = await setUp([{ email: "a@lead.invalid" }]);
  await run();
  const token = (await db.query("select unsubscribe_token t from send_history")).rows[0].t;
  const context = (t: string) => ({ params: Promise.resolve({ token: t }) });
  const suppressed = async () => (await db.query("select email, reason from suppressions where user_id = $1", [s.user])).rows;

  await expect(oneClick.GET(new Request("http://x"), context(token))).rejects.toThrow(/NEXT_REDIRECT/);
  expect(await suppressed()).toEqual([]);

  await db.query("delete from campaigns where id = $1", [s.campaign]);
  for (let i = 0; i < 2; i++) expect((await oneClick.POST(new Request("http://x", { method: "POST" }), context(token))).status).toBe(200);
  expect(await suppressed()).toEqual([{ email: "a@lead.invalid", reason: "unsubscribed" }]);
  for (const bad of ["nope", "00000000-0000-0000-0000-000000000000"])
    expect((await oneClick.POST(new Request("http://x", { method: "POST" }), context(bad))).status).toBe(404);
});
