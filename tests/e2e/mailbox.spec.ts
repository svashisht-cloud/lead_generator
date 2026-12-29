import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import pg from "pg";

const db = new pg.Pool({ connectionString: "postgresql://postgres:postgres@127.0.0.1:54322/postgres", max: 2 });
const run = Date.now();
const ann = `ann-${run}@test.invalid`;
const bob = `bob-${run}@test.invalid`;
const box = `box-${run}@mail.invalid`;
const PASSWORD = "correct horse battery";
const MAILBOX_PASSWORD = "mailbox-secret-123";

function inviteLink(email: string) {
  const out = execFileSync("node", ["scripts/invite.mjs", email, "--local"], {
    encoding: "utf8",
    env: { ...process.env, APP_URL: "http://localhost:3100" },
  });
  return out.match(/http\S+/)![0];
}

async function join(page: Page, email: string) {
  await page.goto(inviteLink(email));
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("New password").fill(PASSWORD);
  await page.getByLabel("Repeat password").fill(PASSWORD);
  await page.getByRole("button", { name: "Save password" }).click();
  await expect(page).toHaveURL(/\/mailbox$/);
}

async function connect(page: Page, password: string) {
  await page.getByLabel("GoDaddy email address").fill(box);
  await page.getByLabel("Mailbox password").fill(password);
  await page.getByLabel("Your name").fill("Ann Test");
  await page.getByLabel("Postal address").fill("1 Test St");
  await page.getByRole("button", { name: "Connect mailbox" }).click();
}

test.afterAll(async () => {
  await db.query("delete from auth.users where email in ($1, $2)", [ann, bob]);
  await db.end();
});

test("signed-out visitors are sent to login", async ({ page }) => {
  for (const path of ["/", "/mailbox", "/set-password"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/login$/);
  }
});

test("invite, connect a mailbox, test it, and keep it private", async ({ page, browser }) => {
  await test.step("previewing the link doesn't use it up", async () => {
    const link = inviteLink(ann);
    for (let i = 0; i < 3; i++) expect((await page.request.get(link)).ok()).toBe(true);
    await page.goto(link);
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page).toHaveURL(/\/set-password$/);
    await page.getByLabel("New password").fill(PASSWORD);
    await page.getByLabel("Repeat password").fill(PASSWORD + "x");
    await page.getByRole("button", { name: "Save password" }).click();
    await expect(page.getByText("don't match")).toBeVisible();
    await page.getByLabel("New password").fill(PASSWORD);
    await page.getByLabel("Repeat password").fill(PASSWORD);
    await page.getByRole("button", { name: "Save password" }).click();
    await expect(page).toHaveURL(/\/mailbox$/);

    // ...but a used link is dead.
    const other = await (await browser.newContext()).newPage();
    await other.goto(link);
    await other.getByRole("button", { name: "Continue" }).click();
    await expect(other.getByText("expired or was already used")).toBeVisible();
  });

  await test.step("log out and in", async () => {
    await page.getByRole("button", { name: "Log out" }).click();
    await expect(page).toHaveURL(/\/login$/);
    await page.getByLabel("Email").fill(ann);
    await page.getByLabel("Password").fill("not the password");
    await page.getByRole("button", { name: "Log in" }).click();
    await expect(page.getByText("don't match")).toBeVisible();
    await expect(page.getByLabel("Email")).toHaveValue(ann);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Log in" }).click();
    await expect(page).toHaveURL(/\/mailbox$/);
  });

  await test.step("a refused login saves nothing and keeps the form", async () => {
    await connect(page, "wrong");
    await expect(page.getByText("GoDaddy refused the login")).toBeVisible();
    await expect(page.getByLabel("Postal address")).toHaveValue("1 Test St");
    await expect(page.getByLabel("Mailbox password")).toHaveValue("");
    expect((await db.query("select 1 from mailboxes where email = $1", [box])).rowCount).toBe(0);
  });

  await test.step("connect", async () => {
    await connect(page, MAILBOX_PASSWORD);
    await expect(page.getByRole("heading", { name: box })).toBeVisible();
    const { rows } = await db.query(
      "select s.encrypted_password from mailbox_secrets s join mailboxes m on m.id = s.mailbox_id where m.email = $1", [box]);
    expect(rows[0].encrypted_password).toMatch(/^v1\./);
    expect(rows[0].encrypted_password).not.toContain(MAILBOX_PASSWORD);
    const html = await (await page.request.get("/mailbox")).text();
    expect(html).not.toContain(MAILBOX_PASSWORD);
    expect(html).not.toContain(rows[0].encrypted_password);
  });

  await test.step("change the unsubscribe wording", async () => {
    await page.getByText("Settings", { exact: true }).click();
    const wording = page.getByLabel("Unsubscribe wording").first();
    await expect(wording).toHaveValue("Don't want emails from me? Unsubscribe:");
    await wording.fill("Hi {first_name}, stop:");
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByText("without placeholders")).toBeVisible();
    await wording.fill("Not interested? Unsubscribe here:");
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByText("Settings saved.")).toBeVisible();
    await page.reload();
    await page.getByText("Settings", { exact: true }).click();
    await expect(wording).toHaveValue("Not interested? Unsubscribe here:");
    await page.getByText("Settings", { exact: true }).click(); // closed again for the next step
  });

  await test.step("test email goes only to the mailbox itself", async () => {
    await page.getByRole("button", { name: "Send a test to myself" }).click();
    await expect(page.getByText(`Test sent to ${box}`)).toBeVisible();
  });

  await test.step("change the cap, pause and resume", async () => {
    await page.getByText("Settings", { exact: true }).click();
    await page.getByLabel("Emails per day").first().fill("25");
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByText("up to 25 emails a day")).toBeVisible();
    await page.getByRole("button", { name: "Pause sending" }).click();
    await page.getByRole("button", { name: "Resume sending" }).click();
    await expect(page.getByRole("button", { name: "Pause sending" })).toBeVisible();
  });

  await test.step("another user can't see it or connect it", async () => {
    const other = await (await browser.newContext()).newPage();
    await join(other, bob);
    await expect(other.getByText(box)).toHaveCount(0);
    await connect(other, MAILBOX_PASSWORD);
    await expect(other.getByText("already connected to an account")).toBeVisible();
  });

  await test.step("disconnecting deletes the password; reconnecting works", async () => {
    await page.getByText("Disconnect", { exact: true }).click();
    await page.getByRole("button", { name: "Disconnect and delete the password" }).click();
    await expect(page.getByText("Disconnected")).toBeVisible();
    const secrets = "select 1 from mailbox_secrets s join mailboxes m on m.id = s.mailbox_id where m.email = $1";
    expect((await db.query(secrets, [box])).rowCount).toBe(0);
    await page.getByLabel("Mailbox password").first().fill(MAILBOX_PASSWORD);
    await page.getByRole("button", { name: "Save password" }).click();
    await expect(page.getByRole("button", { name: "Send a test to myself" })).toBeVisible();
  });

  await page.screenshot({ path: "test-results/mailbox-phone.png", fullPage: true });
});
