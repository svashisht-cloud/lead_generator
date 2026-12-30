import pg from "pg";
import { afterAll, beforeEach, describe, expect, test } from "vitest";

// Hard-coded to the local stack because these tests empty every table.
const url = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const admin = new pg.Pool({ connectionString: url, max: 5 });
// Same database role the send route will use.
const server = new pg.Pool({ connectionString: url, max: 25, options: "-c role=service_role" });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
const q = async (text: string, values: unknown[] = []): Promise<Row[]> => (await admin.query(text, values)).rows;
const one = async (text: string, values: unknown[] = []) => (await q(text, values))[0];
const claim = async (now: string): Promise<Row[]> =>
  (await server.query("select * from claim_due_leads($1)", [now])).rows;
const record = async (claimId: string, outcome: string, now: string, error: string | null = null) =>
  (await server.query("select record_send_result($1, $2, null, $3, $4) as ok", [claimId, outcome, error, now])).rows[0].ok;
const plus = (iso: string, minutes: number) => new Date(Date.parse(iso) + minutes * 60_000).toISOString();
const minutesBetween = (a: string, b: Date) => (b.getTime() - Date.parse(a)) / 60_000;

let n = 0;
async function user() {
  return (await one("insert into auth.users (id, email) values (gen_random_uuid(), $1) returning id", [`u${++n}@test.invalid`])).id as string;
}
async function mailbox(userId: string, opts: { tz?: string; cap?: number } = {}) {
  const { id } = await one(
    `insert into mailboxes (user_id, email, from_name, postal_address, timezone, daily_cap)
     values ($1, $2, 'Test', '1 Test St', $3, $4) returning id`,
    [userId, `m${++n}@mail.invalid`, opts.tz ?? "UTC", opts.cap ?? 10]);
  await q("insert into mailbox_secrets values ($1, 'ciphertext')", [id]);
  return id as string;
}
async function campaign(userId: string, mailboxId: string, leads: number | string[], opts: Row = {}) {
  const { id } = await one(
    `insert into campaigns (user_id, mailbox_id, name, subject, body, start_date, sending_days, start_time, end_time)
     values ($1, $2, 'C', 's', 'b', $3, $4, $5, $6) returning id`,
    [userId, mailboxId, opts.startDate ?? "2026-01-01", opts.days ?? [1, 2, 3, 4, 5, 6, 7], opts.from ?? "09:00", opts.to ?? "17:00"]);
  const emails = typeof leads === "number" ? Array.from({ length: leads }, () => `l${++n}@lead.invalid`) : leads;
  for (const email of emails) await q("insert into leads (user_id, campaign_id, email) values ($1, $2, $3)", [userId, id, email]);
  if (opts.start !== false) await q("update campaigns set status = 'active' where id = $1", [id]);
  await due(mailboxId); // starting plans from the real clock; tests use their own
  return id as string;
}
const due = (mailboxId: string) => q("update mailboxes set next_send_at = null where id = $1", [mailboxId]);
const box = (id: string) => one("select * from mailboxes where id = $1", [id]);
const lead = (id: string) => one("select * from leads where id = $1", [id]);

const MON = "2027-01-04T10:00:00Z"; // a Monday

beforeEach(async () => {
  await q("truncate send_history, leads, campaigns, suppressions, mailbox_secrets, mailboxes");
  await q("delete from auth.users where email like '%@test.invalid'");
});
afterAll(async () => { await admin.end(); await server.end(); });

describe("double claims", () => {
  test("20 parallel runs claim one lead from one mailbox", async () => {
    for (let round = 0; round < 10; round++) {
      const u = await user();
      const m = await mailbox(u);
      await campaign(u, m, 5);
      const results = await Promise.all(Array.from({ length: 20 }, () => claim(MON)));
      expect(results.flat()).toHaveLength(1);
      expect((await one("select count(*)::int as c from send_history where mailbox_id = $1", [m])).c).toBe(1);
      await q("update campaigns set status = 'paused' where mailbox_id = $1", [m]);
    }
  });

  test("20 parallel runs claim one lead from each of 15 mailboxes", async () => {
    for (let i = 0; i < 15; i++) {
      const u = await user();
      await campaign(u, await mailbox(u), 3);
    }
    const rows = (await Promise.all(Array.from({ length: 20 }, () => claim(MON)))).flat();
    expect(rows).toHaveLength(15);
    expect(new Set(rows.map((r) => r.mailbox_id)).size).toBe(15);
    expect(new Set(rows.map((r) => r.lead_id)).size).toBe(15);
  });

  test("no second claim while one is still sending, even if next_send_at has passed", async () => {
    const u = await user(); const m = await mailbox(u);
    await campaign(u, m, 3);
    expect(await claim(MON)).toHaveLength(1);
    await due(m);
    expect(await claim(plus(MON, 5))).toHaveLength(0);
  });

  test("parallel results for one claim are accepted once", async () => {
    const u = await user(); const m = await mailbox(u);
    await campaign(u, m, 2);
    const [c] = await claim(MON);
    const oks = await Promise.all(Array.from({ length: 10 }, () => record(c.claim_id, "failed", MON, "refused")));
    expect(oks.filter(Boolean)).toHaveLength(1);
    expect((await box(m)).consecutive_failures).toBe(1);
  });
});

describe("no repeats", () => {
  test("an address stays blocked after its campaign is deleted", async () => {
    const u = await user(); const m = await mailbox(u);
    const c1 = await campaign(u, m, ["a@lead.invalid"]);
    const [c] = await claim(MON);
    await record(c.claim_id, "sent", MON);
    await q("delete from campaigns where id = $1", [c1]);
    await expect(campaign(u, m, ["A@Lead.invalid"])).rejects.toThrow(/Already contacted/);
  });

  test("deleting a draft frees addresses that were never attempted", async () => {
    const u = await user(); const m = await mailbox(u);
    const c1 = await campaign(u, m, ["a@lead.invalid"], { start: false });
    await expect(campaign(u, m, ["a@lead.invalid"])).rejects.toThrow(/duplicate key/);
    await q("delete from campaigns where id = $1", [c1]);
    await campaign(u, m, ["a@lead.invalid"]);
  });

  test("history wins even if a contacted address somehow becomes pending again", async () => {
    const u = await user(); const m = await mailbox(u);
    const c1 = await campaign(u, m, ["a@lead.invalid", "b@lead.invalid"]);
    await q("insert into send_history (user_id, email, mailbox_id, claim_id, attempted_at, outcome) values ($1, 'a@lead.invalid', $2, gen_random_uuid(), '2026-01-01', 'sent')", [u, m]);
    const [c] = await claim(MON);
    expect(c.lead_email).toBe("b@lead.invalid");
    expect((await one("select status from leads where campaign_id = $1 and email = 'a@lead.invalid'", [c1])).status).toBe("skipped");
  });

  test("two users can each email the same address", async () => {
    for (let i = 0; i < 2; i++) { const u = await user(); await campaign(u, await mailbox(u), ["same@lead.invalid"]); }
    expect(await claim(MON)).toHaveLength(2);
  });
});

describe("daily cap", () => {
  test("is shared across campaigns; failed and unknown count, login failures don't", async () => {
    const u = await user(); const m = await mailbox(u, { cap: 3 });
    await campaign(u, m, 2); await campaign(u, m, 5);
    const outcomes = ["auth_failed", "failed", "unknown", "sent"];
    for (const [i, outcome] of outcomes.entries()) {
      const now = plus(MON, i * 5);
      const [c] = await claim(now);
      expect(c, outcome).toBeDefined();
      await record(c.claim_id, outcome, now, "x");
      await q("update mailboxes set paused = false where id = $1", [m]);
      await due(m);
    }
    expect(await claim(plus(MON, 30))).toHaveLength(0);
    // Hitting the cap plans the next send for tomorrow's window.
    const next = (await box(m)).next_send_at as Date;
    expect(next.toISOString() >= "2027-01-05T09:00").toBe(true);
    expect(next.toISOString() <= "2027-01-05T09:30:01").toBe(true);
  });

  test("resets at midnight in the mailbox's timezone, not UTC", async () => {
    const u = await user(); const m = await mailbox(u, { cap: 1, tz: "America/New_York" });
    await campaign(u, m, 5, { from: "00:00", to: "23:59" });
    const evening = "2027-01-05T03:00:00Z"; // Mon 22:00 in New York
    const [c] = await claim(evening);
    await record(c.claim_id, "sent", evening);
    await due(m);
    expect(await claim("2027-01-05T04:55:00Z")).toHaveLength(0); // new UTC day already, still Monday locally
    await due(m);
    expect(await claim("2027-01-05T05:05:00Z")).toHaveLength(1); // Tue 00:05
  });
});

describe("campaign limit", () => {
  test("holds a campaign back while others use the rest of the mailbox cap", async () => {
    const u = await user(); const m = await mailbox(u, { cap: 5 });
    const a = await campaign(u, m, 10); const b = await campaign(u, m, 10);
    await q("update campaigns set daily_limit = 2 where id = $1", [a]);
    const from: string[] = [];
    for (let i = 0; i < 8; i++) {
      await due(m);
      const now = plus(MON, i * 5);
      for (const c of await claim(now)) { from.push(c.campaign_id); await record(c.claim_id, "sent", now); }
    }
    expect(from).toEqual([a, a, b, b, b]);
  });

  test("a campaign at its limit waits for tomorrow, then continues", async () => {
    const u = await user(); const m = await mailbox(u);
    const a = await campaign(u, m, 10);
    await q("update campaigns set daily_limit = 1 where id = $1", [a]);
    const [c] = await claim(MON);
    await record(c.claim_id, "sent", MON);
    const next = ((await box(m)).next_send_at as Date).toISOString();
    expect(next >= "2027-01-05T09:00" && next < "2027-01-05T09:31").toBe(true);
    expect(await claim(plus(next, 5))).toHaveLength(1);
  });
});

describe("several mailboxes in one campaign", () => {
  // Leads are shared out in turn, as the app does.
  async function shared(leads: number, boxes: { tz?: string; cap?: number }[], opts: Row = {}) {
    const u = await user();
    const ms: string[] = [];
    for (const b of boxes) ms.push(await mailbox(u, b));
    const c = await campaign(u, ms[0], leads, { ...opts, start: false });
    const rows = await q("select id from leads where campaign_id = $1 order by position", [c]);
    for (const [i, r] of rows.entries()) await q("update leads set mailbox_id = $1 where id = $2", [ms[i % ms.length], r.id]);
    await q("update campaigns set status = 'active' where id = $1", [c]);
    for (const m of ms) await due(m);
    return { u, ms, c };
  }
  const status = async (c: string) => (await one("select status from campaigns where id = $1", [c])).status;

  test("each mailbox sends only its own leads, once, even in parallel runs", async () => {
    const { ms, c } = await shared(9, [{}, {}, {}]);
    const sent: Row[] = [];
    for (let i = 0; i < 3; i++) {
      const now = plus(MON, i * 5);
      const rows = (await Promise.all(Array.from({ length: 20 }, () => claim(now)))).flat();
      expect(new Set(rows.map((r) => r.mailbox_id))).toEqual(new Set(ms));
      expect(rows).toHaveLength(3);
      for (const r of rows) { sent.push(r); await record(r.claim_id, "sent", now); }
      for (const m of ms) await due(m);
    }
    expect(new Set(sent.map((r) => r.lead_email)).size).toBe(9);
    for (const r of sent) expect((await lead(r.lead_id)).mailbox_id).toBe(r.mailbox_id);
    expect(await status(c)).toBe("done");
  });

  test("each mailbox keeps its own cap, and the campaign limit applies to each", async () => {
    const day = async (ms: string[]) => {
      const n: Row = {};
      for (let i = 0; i < 12; i++) {
        for (const m of ms) await due(m);
        const now = plus(MON, i * 5);
        for (const r of await claim(now)) { n[r.mailbox_id] = (n[r.mailbox_id] ?? 0) + 1; await record(r.claim_id, "sent", now); }
      }
      return ms.map((m) => n[m] ?? 0);
    };
    const a = await shared(20, [{ cap: 2 }, { cap: 5 }]);
    expect(await day(a.ms)).toEqual([2, 5]);
    await q("update campaigns set status = 'paused' where id = $1", [a.c]);
    const b = await shared(20, [{ cap: 2 }, { cap: 5 }]);
    await q("update campaigns set daily_limit = 3 where id = $1", [b.c]);
    expect(await day(b.ms)).toEqual([2, 3]);
  });

  test("a mailbox that pauses keeps its leads; the others carry on and the campaign stays open", async () => {
    const { ms, c } = await shared(4, [{}, {}]);
    for (let i = 0; i < 3; i++) {
      const now = plus(MON, i * 5);
      for (const r of await claim(now)) await record(r.claim_id, r.mailbox_id === ms[1] ? "auth_failed" : "sent", now, "Login failed");
      await due(ms[0]); await due(ms[1]);
    }
    expect((await box(ms[0])).paused).toBe(false);
    expect((await box(ms[1])).paused).toBe(true);
    const left = await q("select mailbox_id from leads where campaign_id = $1 and status = 'pending'", [c]);
    expect(left.map((l) => l.mailbox_id)).toEqual([ms[1], ms[1]]);
    expect(await status(c)).toBe("active");
  });

  test("starting plans every mailbox, each in its own timezone", async () => {
    const { ms, c } = await shared(4, [{ tz: "America/New_York" }, { tz: "Asia/Kolkata" }]);
    const at9 = async (m: string) =>
      (await one("select to_char(next_send_at at time zone timezone, 'HH24') as h from mailboxes where id = $1", [m])).h;
    await q("update campaigns set status = 'paused' where id = $1", [c]);
    await q("update campaigns set start_date = current_date + 30 where id = $1", [c]);
    await q("update campaigns set status = 'active' where id = $1", [c]);
    expect(await Promise.all(ms.map(at9))).toEqual(["09", "09"]);
    await q("update mailboxes set next_send_at = null");
    // Kolkata's window is open at 04:00 UTC, New York's is not.
    await q("update campaigns set status = 'paused' where id = $1", [c]);
    await q("update campaigns set start_date = '2026-01-01' where id = $1", [c]);
    await q("update campaigns set status = 'active' where id = $1", [c]);
    for (const m of ms) await due(m);
    expect((await claim("2027-01-04T04:00:00Z")).map((r) => r.mailbox_id)).toEqual([ms[1]]);
  });

  test("the campaign still closes when both mailboxes finish at the same moment", async () => {
    const { ms, c } = await shared(2, [{}, {}]);
    const rows = await claim(MON);
    expect(rows).toHaveLength(2);
    // Two open transactions, so neither sees the other's result.
    const [x, y] = [await server.connect(), await server.connect()];
    for (const [conn, r] of [[x, rows[0]], [y, rows[1]]] as const) {
      await conn.query("begin");
      await conn.query("select record_send_result($1, 'sent', null, null, $2)", [r.claim_id, MON]);
    }
    await x.query("commit"); await y.query("commit");
    x.release(); y.release();
    expect(await status(c)).toBe("active");
    await claim(plus(MON, 5));
    expect(await status(c)).toBe("done");
    expect(ms).toHaveLength(2);
  });

  test("an opt-out from one mailbox's email stops the others too", async () => {
    const { u, c, ms } = await shared(2, [{}, {}]);
    const other = await one("select email from leads where campaign_id = $1 and mailbox_id = $2", [c, ms[1]]);
    await q("insert into suppressions (user_id, email) values ($1, $2)", [u, other.email]);
    expect((await claim(MON)).map((r) => r.mailbox_id)).toEqual([ms[0]]);
  });
});

describe("sending window", () => {
  const claims = async (tz: string, now: string, opts: Row = {}) => {
    const u = await user(); const m = await mailbox(u, { tz });
    await campaign(u, m, 1, opts);
    const rows = (await claim(now)).filter((r) => r.mailbox_id === m);
    await q("update mailboxes set paused = true where id = $1", [m]);
    return rows.length;
  };

  test("opens at start time and closes at end time, local time", async () => {
    expect(await claims("America/New_York", "2027-01-04T13:59:59Z")).toBe(0);
    expect(await claims("America/New_York", "2027-01-04T14:00:00Z")).toBe(1);
    expect(await claims("America/New_York", "2027-01-04T21:59:59Z")).toBe(1);
    expect(await claims("America/New_York", "2027-01-04T22:00:00Z")).toBe(0);
    expect(await claims("Asia/Kolkata", "2027-01-04T03:29:59Z")).toBe(0);
    expect(await claims("Asia/Kolkata", "2027-01-04T03:30:00Z")).toBe(1);
  });

  test("follows daylight saving", async () => {
    // New York moves its clocks on 14 March 2027: 09:00 is 14:00 UTC before, 13:00 UTC after.
    expect(await claims("America/New_York", "2027-03-12T13:30:00Z")).toBe(0);
    expect(await claims("America/New_York", "2027-03-15T13:30:00Z")).toBe(1);
  });

  test("uses the local weekday and date", async () => {
    // Sunday 20:00 UTC is Monday 09:00 in Auckland.
    const sunday = "2027-01-03T20:00:00Z";
    expect(await claims("Pacific/Auckland", sunday, { days: [1] })).toBe(1);
    expect(await claims("Pacific/Auckland", sunday, { days: [7] })).toBe(0);
    expect(await claims("Pacific/Auckland", sunday, { startDate: "2027-01-04" })).toBe(1);
    expect(await claims("Pacific/Auckland", sunday, { startDate: "2027-01-05" })).toBe(0);
  });
});

describe("order", () => {
  test("oldest campaign first, falling through when its window is closed", async () => {
    const u = await user(); const m = await mailbox(u);
    const old = await campaign(u, m, 3, { from: "09:00", to: "11:00" });
    const recent = await campaign(u, m, 3);
    const [a] = await claim(MON);
    expect(a.campaign_id).toBe(old);
    await record(a.claim_id, "sent", MON);
    await due(m);
    expect((await claim("2027-01-04T12:00:00Z"))[0].campaign_id).toBe(recent);
  });

  test("draft, paused and disconnected send nothing", async () => {
    const u = await user(); const m = await mailbox(u);
    await campaign(u, m, 1, { start: false });
    expect(await claim(MON)).toHaveLength(0);
    const c = await campaign(u, m, 1);
    await q("update campaigns set status = 'paused' where id = $1", [c]);
    expect(await claim(MON)).toHaveLength(0);
    await q("update campaigns set status = 'active' where id = $1", [c]);
    await q("delete from mailbox_secrets where mailbox_id = $1", [m]);
    await due(m);
    expect(await claim(MON)).toHaveLength(0);
  });
});

describe("spacing", () => {
  test("a full day fits the window, meets the cap and keeps 2 minutes apart", async () => {
    for (let round = 0; round < 5; round++) {
      const u = await user(); const m = await mailbox(u, { cap: 10 });
      const c = await campaign(u, m, 30);
      const times: string[] = [];
      for (let t = 0; t < 24 * 60; t += 5) { // the 5-minute cron, for one day
        const now = plus("2027-01-04T00:00:00Z", t);
        for (const r of await claim(now)) { times.push(now); await record(r.claim_id, "sent", now); }
      }
      expect(times).toHaveLength(10);
      expect(times[0] >= "2027-01-04T09:00").toBe(true);
      expect(times[9] < "2027-01-04T17:00").toBe(true);
      expect(times[9] > "2027-01-04T13:00").toBe(true); // spread out, not bunched at the start
      await q("update campaigns set status = 'paused' where id = $1", [c]);
    }
  });

  test("never plans less than 2 minutes ahead", async () => {
    const u = await user(); const m = await mailbox(u, { cap: 100 });
    await campaign(u, m, 60, { from: "09:00", to: "10:10" });
    await claim(MON); // 10 minutes left, 59 to go
    expect(minutesBetween(MON, (await box(m)).next_send_at)).toBeGreaterThanOrEqual(2);
  });

  test("resuming a campaign cannot be used to send in a burst", async () => {
    const u = await user(); const m = await mailbox(u);
    const c = await campaign(u, m, 5, { from: "00:00", to: "24:00" });
    const now = new Date().toISOString();
    const [a] = await claim(now);
    await record(a.claim_id, "sent", now);
    await q("update campaigns set status = 'paused' where id = $1", [c]);
    await q("update campaigns set status = 'active' where id = $1", [c]);
    expect(minutesBetween(now, (await box(m)).next_send_at)).toBeGreaterThanOrEqual(1.99);
  });
});

describe("results", () => {
  test("stuck over 10 minutes becomes unknown and is never claimed again", async () => {
    const u = await user(); const m = await mailbox(u);
    const camp = await campaign(u, m, 1);
    const [c] = await claim(MON);
    await claim(plus(MON, 10));
    expect((await lead(c.lead_id)).status).toBe("sending");
    await due(m);
    expect(await claim(plus(MON, 11))).toHaveLength(0);
    expect((await lead(c.lead_id)).status).toBe("unknown");
    expect(await record(c.claim_id, "sent", plus(MON, 12))).toBe(false);
    expect((await one("select status from campaigns where id = $1", [camp])).status).toBe("done");
    await due(m);
    expect(await claim("2027-01-05T10:00:00Z")).toHaveLength(0);
  });

  test("a login failure returns the lead, pauses the mailbox and shows the error", async () => {
    const u = await user(); const m = await mailbox(u);
    await campaign(u, m, 1);
    const [c] = await claim(MON);
    await record(c.claim_id, "auth_failed", MON, "Login failed");
    expect((await lead(c.lead_id)).status).toBe("pending");
    expect(await box(m)).toMatchObject({ paused: true, last_error: "Login failed" });
    await due(m);
    expect(await claim(plus(MON, 5))).toHaveLength(0);
    await q("update mailboxes set paused = false where id = $1", [m]);
    expect(await box(m)).toMatchObject({ consecutive_failures: 0, last_error: null });
    await due(m);
    expect((await claim(plus(MON, 10)))[0].lead_id).toBe(c.lead_id);
  });

  test("three failures in a row pause; a success in between resets the count", async () => {
    const u = await user(); const m = await mailbox(u);
    await campaign(u, m, 10);
    const outcomes = ["failed", "not_sent", "sent", "failed", "unknown", "not_sent"];
    for (const [i, outcome] of outcomes.entries()) {
      const now = plus(MON, i * 5);
      expect((await box(m)).paused).toBe(false);
      const [c] = await claim(now);
      await record(c.claim_id, outcome, now, "x");
      await due(m);
    }
    expect(await box(m)).toMatchObject({ paused: true, consecutive_failures: 3 });
  });

  test("a lead suppressed while sending is not returned to pending", async () => {
    const u = await user(); const m = await mailbox(u);
    await campaign(u, m, 1);
    const [c] = await claim(MON);
    await q("insert into suppressions (user_id, email) values ($1, $2)", [u, c.lead_email]);
    await record(c.claim_id, "not_sent", MON, "timeout");
    expect((await lead(c.lead_id)).status).toBe("skipped");
  });

  test("a suppressed lead is never claimed", async () => {
    const u = await user(); const m = await mailbox(u);
    await campaign(u, m, ["a@lead.invalid", "b@lead.invalid"]);
    await q("insert into suppressions (user_id, email) values ($1, 'a@lead.invalid')", [u]);
    expect((await claim(MON))[0].lead_email).toBe("b@lead.invalid");
  });

  test("the last lead finishes the campaign", async () => {
    const u = await user(); const m = await mailbox(u);
    const camp = await campaign(u, m, 1);
    const [c] = await claim(MON);
    await record(c.claim_id, "sent", MON);
    expect((await one("select status from campaigns where id = $1", [camp])).status).toBe("done");
  });

  test("deleting a user removes all their data", async () => {
    const u = await user(); const m = await mailbox(u);
    await campaign(u, m, 2);
    await claim(MON);
    await q("delete from auth.users where id = $1", [u]);
    expect((await one("select count(*)::int as c from send_history")).c).toBe(0);
  });
});
