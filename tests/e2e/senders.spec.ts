import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";
import pg from "pg";

const db = new pg.Pool({ connectionString: "postgresql://postgres:postgres@127.0.0.1:54322/postgres", max: 2 });
const run = Date.now();
const user = `many-${run}@test.invalid`;
const boxes = ["Shubh", "Saarth", "Riya"].map((name) => ({ name, email: `${name.toLowerCase()}-${run}@mail.invalid` }));
let userId: string;

test.afterAll(async () => {
  await db.query("delete from auth.users where id = $1", [userId]);
  await db.end();
});

test("one campaign sent from three mailboxes", async ({ page, request }) => {
  const go = (name: RegExp) => page.getByRole("button", { name }).click();
  const link = execFileSync("node", ["scripts/invite.mjs", user, "--local"], {
    encoding: "utf8", env: { ...process.env, APP_URL: "http://localhost:3100" },
  }).match(/http\S+/)![0];
  ({ rows: [{ id: userId }] } = await db.query("select id from auth.users where email = $1", [user]));
  await page.goto(link);
  await go(/Continue/);
  await page.getByLabel("New password").fill("correct horse battery");
  await page.getByLabel("Repeat password").fill("correct horse battery");
  await go(/Save password/);
  await expect(page).toHaveURL(/\/mailbox$/);

  for (const [i, box] of boxes.entries()) {
    await page.goto("/mailbox");
    if (i) await page.getByText("Connect another mailbox").click();
    const form = page.locator("form").filter({ has: page.getByLabel("GoDaddy email address") });
    await form.getByLabel("GoDaddy email address").fill(box.email);
    await form.getByLabel("Mailbox password").fill("anything");
    await form.getByLabel("Your name").fill(box.name);
    await form.getByLabel("Postal address").fill("1 Test St");
    await form.getByRole("button", { name: "Connect mailbox" }).click();
    await expect(page.getByRole("heading", { name: box.email })).toBeVisible();
  }

  await page.goto("/campaigns/new");
  await expect(page.getByLabel("Campaign name")).toBeVisible();
  // Unfinished work from before several mailboxes were possible.
  await page.evaluate(([key, id]) => {
    const draft = JSON.parse(localStorage.getItem(key)!);
    delete draft.mailboxIds;
    localStorage.setItem(key, JSON.stringify({ ...draft, name: "Older work", mailboxId: id }));
  }, [`draft:${userId}:new`, (await db.query("select id from mailboxes where email = $1", [boxes[1].email])).rows[0].id]);
  await page.reload();
  await expect(page.getByRole("checkbox", { name: boxes[1].email })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: boxes[0].email })).not.toBeChecked();
  await go(/Start over/);

  await page.getByLabel("Campaign name").fill("Team");
  await page.getByRole("switch", { name: "Personal line" }).uncheck({ force: true });
  await page.getByRole("checkbox", { name: boxes[0].email }).uncheck();
  await go(/^Paste$/);
  await page.getByLabel("Rows").fill("email\tfirst_name\n" + [1, 2, 3, 4, 5].map((i) => `p${i}@c${i}.test\tP${i}`).join("\n"));
  await go(/Use these rows/);
  await expect(page.getByText("5 rows from pasted rows")).toBeVisible();
  await go(/Continue to email/);
  await expect(page.getByText("Choose at least one mailbox")).toBeVisible();
  for (const box of boxes) await page.getByRole("checkbox", { name: box.email }).check();
  await page.screenshot({ path: "test-results/senders-1.png", fullPage: true });
  await go(/Continue to email/);

  await page.getByLabel("Subject").fill("Hello");
  await page.locator("textarea").fill("Hi {first_name},\n\n");
  await expect(page.getByText("This goes out from 3 mailboxes.")).toBeVisible();
  await page.screenshot({ path: "test-results/senders-2.png", fullPage: true });
  await page.getByRole("button", { name: "{sender_name}" }).click();
  await expect(page.getByText("This goes out from 3 mailboxes.")).toHaveCount(0);
  await go(/Continue to check/);
  await expect(page.getByText("5 leads ready")).toBeVisible();
  await go(/Continue to schedule/);
  await expect(page.getByText("up to 30 a day in total")).toBeVisible();
  await page.getByRole("switch", { name: "Lower daily limit" }).check({ force: true });
  await expect(page.getByLabel("Emails per day from each mailbox")).toHaveValue("5");
  await page.screenshot({ path: "test-results/senders-4.png", fullPage: true });
  await go(/Continue to review/);

  await expect(page.getByText(`${boxes[0].email}: 2 leads`)).toBeVisible();
  await expect(page.getByText(`${boxes[2].email}: 1 lead`)).toBeVisible();
  const preview = page.getByRole("article", { name: "Email preview" });
  for (const [i, box] of [...boxes, boxes[0]].entries()) {
    await expect(preview).toContainText(`From: ${box.name}, ${box.email}`);
    await expect(preview).toContainText(`Hi P${i + 1},`);
    await expect(preview).toContainText(new RegExp(`${box.name}\\s+--`));
    if (i === 2) {
      await go(/Send this one to myself/);
      await expect(page.getByText(`Test sent to ${box.email}`)).toBeVisible();
    }
    await page.getByRole("button", { name: "Next", exact: true }).click();
  }
  await page.screenshot({ path: "test-results/senders-5.png", fullPage: true });
  await go(/Create campaign/);
  await expect(page.getByText("Campaign created.")).toBeVisible();

  // Editing brings back all three.
  await page.getByRole("link", { name: "Edit campaign" }).click();
  for (const box of boxes) await expect(page.getByRole("checkbox", { name: box.email })).toBeChecked();
  await page.goBack();

  const { rows: saved } = await db.query(
    "select l.email, m.from_name from leads l join mailboxes m on m.id = l.mailbox_id where l.user_id = $1 order by l.position", [userId]);
  expect(saved.map((r) => r.from_name)).toEqual(["Shubh", "Saarth", "Riya", "Shubh", "Saarth"]);

  // Every mailbox has to be able to send before anything starts.
  await db.query("update mailboxes set paused = true where email = $1", [boxes[2].email]);
  await page.getByText("Start sending").click();
  await expect(page.getByText(`from ${boxes[0].email}, ${boxes[1].email}, and ${boxes[2].email}`)).toBeVisible();
  await go(/Yes, email 5 leads/);
  await expect(page.getByText(`${boxes[2].email} is paused`)).toBeVisible();
  await db.query("update mailboxes set paused = false where email = $1", [boxes[2].email]);
  await db.query("update campaigns set start_time = '00:00', end_time = '24:00', sending_days = '{1,2,3,4,5,6,7}', start_date = '2026-01-01' where user_id = $1", [userId]);
  await go(/Yes, email 5 leads/);
  await expect(page.getByRole("button", { name: "Pause campaign" })).toBeVisible();

  await db.query("update mailboxes set next_send_at = null where user_id = $1", [userId]);
  await request.post("/api/cron/send", { headers: { authorization: "Bearer e2e-only-secret-that-is-long-enough" } });
  await page.reload();
  for (const [i, box] of boxes.entries()) {
    const row = page.getByRole("row", { name: new RegExp(`p${i + 1}@c${i + 1}`) });
    await expect(row).toContainText(`From ${box.email}`);
    await expect(row).toContainText("Sent");
  }
  await expect(page.getByText(`${boxes[0].email}: 1 of 2 sent`)).toBeVisible();

  await db.query("update mailboxes set paused = true, last_error = 'Login refused.' where email = $1", [boxes[1].email]);
  await page.reload();
  await expect(page.getByText(`Sending from ${boxes[1].email} has stopped`)).toContainText("the other mailboxes carry on");
  await page.screenshot({ path: "test-results/senders-page.png", fullPage: true });

  const csv = await (await page.request.get(page.url().replace(/\?.*/, "") + "/export")).text();
  expect(csv).toContain(",Note,From");
  expect(csv).toMatch(new RegExp(`p2@c2\\.test,P2,Sent,.*,${boxes[1].email}`));
});
