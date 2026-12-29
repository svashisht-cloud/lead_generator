import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import pg from "pg";

const db = new pg.Pool({ connectionString: "postgresql://postgres:postgres@127.0.0.1:54322/postgres", max: 2 });
const run = Date.now();
const user = `send-${run}@test.invalid`;
let userId: string;

test.afterAll(async () => {
  await db.query("delete from auth.users where id = $1", [userId]);
  await db.end();
});

test("start, send, pause and unsubscribe", async ({ page, browser, request }) => {
  const cron = async () => {
    await db.query("update mailboxes set next_send_at = null where user_id = $1", [userId]);
    return request.post("/api/cron/send", { headers: { authorization: "Bearer e2e-only-secret-that-is-long-enough" } });
  };
  expect((await request.post("/api/cron/send")).status()).toBe(401);
  expect((await request.get("/api/cron/send")).status()).toBe(405);

  const link = execFileSync("node", ["scripts/invite.mjs", user, "--local"], {
    encoding: "utf8", env: { ...process.env, APP_URL: "http://localhost:3100" },
  }).match(/http\S+/)![0];
  ({ rows: [{ id: userId }] } = await db.query("select id from auth.users where email = $1", [user]));
  await page.goto(link);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("New password").fill("correct horse battery");
  await page.getByLabel("Repeat password").fill("correct horse battery");
  await page.getByRole("button", { name: "Save password" }).click();
  await page.getByLabel("GoDaddy email address").fill(`sendbox-${run}@mail.invalid`);
  await page.getByLabel("Mailbox password").fill("anything");
  await page.getByLabel("Your name").fill("Sender");
  await page.getByLabel("Postal address").fill("To be added");
  await page.getByRole("button", { name: "Connect mailbox" }).click();
  await expect(page.getByRole("button", { name: "Send a test to myself" })).toBeVisible();

  const { rows: [{ id }] } = await db.query(
    `insert into campaigns (user_id, mailbox_id, name, subject, body, start_date, sending_days, start_time, end_time, personal_line)
     select user_id, id, 'Go', 'Hi', 'Hello {first_name}', '2026-01-01', '{1,2,3,4,5,6,7}', '00:00', '24:00', false from mailboxes where user_id = $1 returning id`, [userId]);
  for (const email of ["one@go.test", "refused@go.test", "timeout@go.test", "last@go.test"])
    await db.query("insert into leads (user_id, campaign_id, email, fields) values ($1, $2, $3, '{\"first_name\":\"Al\"}')", [userId, id, email]);

  await page.goto(`/campaigns/${id}`);
  await page.getByText("Start sending").click();
  await page.getByRole("button", { name: "Yes, email 4 leads" }).click();
  await expect(page.getByText("Add your real postal address")).toBeVisible();
  await db.query("update mailboxes set postal_address = '1 Test St' where user_id = $1", [userId]);

  // The confirmed count must still be true.
  await db.query("insert into leads (user_id, campaign_id, email) values ($1, $2, 'extra@go.test')", [userId, id]);
  await page.getByRole("button", { name: "Yes, email 4 leads" }).click();
  await expect(page.getByText("It wasn't started")).toBeVisible();
  await db.query("delete from leads where email = 'extra@go.test' and user_id = $1", [userId]);
  await page.getByRole("button", { name: "Yes, email 4 leads" }).click();
  await expect(page.getByRole("button", { name: "Pause campaign" })).toBeVisible();
  await expect(page.getByText("Within 5 minutes")).toBeVisible();

  await cron(); await cron(); await cron();
  await page.reload();
  await expect(page.getByRole("row", { name: /one@go/ })).toContainText("Sent");
  await expect(page.getByRole("row", { name: /refused@go/ })).toContainText("Failed");
  await expect(page.getByRole("row", { name: /timeout@go/ })).toContainText("Check by hand");
  await expect(page.getByRole("row", { name: /last@go/ })).toContainText("Not sent yet");

  await page.getByRole("button", { name: "Pause campaign" }).click();
  await expect(page.getByRole("button", { name: "Resume campaign" })).toBeVisible();
  await cron();
  await page.reload();
  await expect(page.getByRole("row", { name: /last@go/ })).toContainText("Not sent yet");

  // Signed-out visitor, as a lead would be
  const { rows: [{ t: token }] } = await db.query("select unsubscribe_token t from send_history where email = 'one@go.test' and user_id = $1", [userId]);
  const visitor = await (await browser.newContext()).newPage();
  const optedOut = async () => (await db.query("select 1 from suppressions where user_id = $1", [userId])).rowCount;
  await visitor.goto(`/api/unsubscribe/${token}`);
  await expect(visitor).toHaveURL(new RegExp(`/u/${token}$`));
  await expect(visitor.getByText("Stop all emails from Sender")).toBeVisible();
  expect(await optedOut()).toBe(0);
  await visitor.getByRole("button", { name: "Unsubscribe" }).click();
  await expect(visitor.getByText("You're unsubscribed")).toBeVisible();
  expect(await optedOut()).toBe(1);
  await visitor.goto("/u/not-a-token");
  await expect(visitor.getByText("This link isn't valid")).toBeVisible();

  // Replies, export and the suppression list
  await page.reload();
  await expect(page.getByRole("row", { name: /one@go/ })).toContainText("Unsubscribed");
  await page.getByRole("button", { name: "Mark timeout@go.test as replied" }).click();
  await page.getByRole("button", { name: "Yes, replied" }).click();
  await expect(page.getByRole("row", { name: /timeout@go/ })).toContainText("Replied");
  await expect(page.getByRole("button", { name: /Mark last@go/ })).toHaveCount(0);

  await db.query("update leads set fields = '{\"first_name\":\"=1+1\"}' where email = 'last@go.test' and user_id = $1", [userId]);
  const downloading = page.waitForEvent("download");
  await page.getByRole("link", { name: "Export CSV" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("go.csv");
  const csv = await readFile(await download.path(), "utf8");
  expect(csv).toContain("email,first_name,Status,");
  expect(csv).toMatch(/timeout@go\.test,Al,Replied,\d{4}-\d\d-\d\d \d\d:\d\d/);
  expect(csv).toContain(`last@go.test,"'=1+1",Not sent yet,,`);
  expect((await visitor.request.get(`/campaigns/${id}/export`, { maxRedirects: 0 })).status()).toBe(307);

  await page.getByRole("link", { name: "Suppressed" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "timeout@go.test" })).toContainText("Replied");
  await page.getByLabel("Add email addresses").fill("not-an@address");
  await page.getByRole("button", { name: "Add to list" }).click();
  await expect(page.getByText("isn't a valid email address")).toBeVisible();
  await page.getByLabel("Add email addresses").fill("LAST@go.test, one@go.test");
  await page.getByRole("button", { name: "Add to list" }).click();
  await expect(page.getByText("1 added. 1 already on the list.")).toBeVisible();
  await page.getByLabel("Search emails").fill("last@");
  await page.getByRole("button", { name: "Search" }).click();
  await expect(page.getByRole("listitem")).toHaveCount(1);
  await page.goto("/suppressions?page=9");
  await expect(page.getByText("Back to the first page")).toBeVisible();
  // Adding someone also stops their waiting email.
  await page.goto(`/campaigns/${id}`);
  await expect(page.getByRole("row", { name: /last@go/ })).toContainText("Skipped");
});
