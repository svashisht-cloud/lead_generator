import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import pg from "pg";

const db = new pg.Pool({ connectionString: "postgresql://postgres:postgres@127.0.0.1:54322/postgres", max: 2 });
const run = Date.now();
const user = `cam-${run}@test.invalid`;
const box = `cambox-${run}@mail.invalid`;
const PASSWORD = "correct horse battery";
let userId: string;

test.beforeAll(async () => {
  execFileSync("node", ["scripts/invite.mjs", user, "--local"]);
  ({ rows: [{ id: userId }] } = await db.query("select id from auth.users where email = $1", [user]));
});
test.afterAll(async () => {
  await db.query("delete from auth.users where id = $1", [userId]);
  await db.end();
});

const go = (page: Page, name: RegExp) => page.getByRole("button", { name }).click();

test("import, fix, preview, save, edit and delete a campaign", async ({ page }) => {
  const link = execFileSync("node", ["scripts/invite.mjs", user, "--local"], {
    encoding: "utf8", env: { ...process.env, APP_URL: "http://localhost:3100" },
  }).match(/http\S+/)![0];
  await page.goto(link);
  await go(page, /Continue/);
  await page.getByLabel("New password").fill(PASSWORD);
  await page.getByLabel("Repeat password").fill(PASSWORD);
  await go(page, /Save password/);
  await expect(page).toHaveURL(/\/mailbox$/);

  await page.goto("/campaigns/new");
  await expect(page.getByText("Connect a mailbox first")).toBeVisible();
  await page.goto("/mailbox");
  await page.getByLabel("GoDaddy email address").fill(box);
  await page.getByLabel("Mailbox password").fill("anything");
  await page.getByLabel("Your name").fill("Cam");
  await page.getByLabel("Postal address").fill("1 Test St");
  await go(page, /Connect mailbox/);
  await expect(page.getByRole("heading", { name: box })).toBeVisible();
  await db.query("insert into suppressions (user_id, email) values ($1, 'stop@gone.test')", [userId]);

  await page.goto("/campaigns/new");
  await test.step("leads", async () => {
    await go(page, /Continue to email/);
    await expect(page.getByText("Add your leads.")).toBeVisible();
    await page.getByLabel("Campaign name").fill("Cafes");
    await page.locator("input[type=file]").setInputFiles({
      name: "leads.csv", mimeType: "text/csv",
      buffer: Buffer.from(
        "\uFEFFE-mail,First Name,Company,Personal line\n" +
        "Sam@Acme.test,Sam,\"Acme, Inc\",Loved the menu.\n" +
        "al@acme.test,Al,Acme,Second person\n" +
        "bo@beta.test,Bo,Beta,\n" +
        "stop@gone.test,Stop,Gone,x\n" +
        "broken,No,No,x\n" +
        "info@cafe.test,Team,Cafe,Nice sign.\n"),
    });
    await expect(page.getByText("6 rows from leads.csv")).toBeVisible();
    await expect(page.getByLabel("Use E-mail as")).toHaveValue("email");
    await expect(page.getByLabel("Use First Name as")).toHaveValue("first_name");
    await go(page, /Continue to email/);
  });

  await test.step("email", async () => {
    // The buttons insert into whichever box was used last, at the cursor.
    await page.getByLabel("Subject").fill("Idea for ");
    await expect(page.getByText("Tap to insert into the subject:")).toBeVisible();
    await page.getByRole("button", { name: "{company}" }).click();
    await expect(page.getByLabel("Subject")).toHaveValue("Idea for {company}");
    await expect(page.locator("textarea")).not.toHaveValue(/company/);
    await page.locator("textarea").fill("Hi ");
    await expect(page.getByText("Tap to insert into the email:")).toBeVisible();
    await page.getByRole("button", { name: "{first_name}" }).click();
    await expect(page.locator("textarea")).toHaveValue("Hi {first_name}");
    await expect(page.getByLabel("Subject")).toHaveValue("Idea for {company}");
    await page.locator("textarea").fill("Hi {first name},\n\n");
    await go(page, /Continue to check/);
    await expect(page.getByText("Add {personal_line}")).toBeVisible();
    await expect(page.getByText("with no spaces")).toBeVisible();
    await page.locator("textarea").fill("Hi {first_name},\n\n");
    await page.getByRole("button", { name: "{personal_line}" }).click();
    await go(page, /Continue to check/);
  });

  await test.step("check", async () => {
    await expect(page.getByText("2 leads ready")).toBeVisible();
    await expect(page.getByText("Already have someone at acme.test")).toBeVisible();
    await expect(page.getByText("On your suppression list")).toBeVisible();
    await expect(page.getByText("Invalid email address")).toBeVisible();
    await page.getByLabel("personal_line for bo@beta.test").fill("Great coffee.");
    await page.getByRole("switch", { name: "Skip shared inboxes" }).check({ force: true });
    await expect(page.getByText("2 leads ready")).toBeVisible(); // Bo in, info@ out
    await page.screenshot({ path: "test-results/check-phone.png", fullPage: true });
  });

  await test.step("unsaved work survives a reload", async () => {
    await page.reload();
    await expect(page.getByText("Picked up where you left off")).toBeVisible();
    await go(page, /Continue to email/);
    await go(page, /Continue to check/);
    await expect(page.getByText("2 leads ready")).toBeVisible();
    await go(page, /Continue to schedule/);
  });

  await test.step("an uncreated campaign is listed as unfinished", async () => {
    const list = await page.context().newPage();
    await list.goto("/campaigns");
    await expect(list.getByText("Not created yet")).toBeVisible();
    await expect(list.getByText("No campaigns created yet.")).toBeVisible();
    await list.close();
  });

  await test.step("schedule and preview", async () => {
    await expect(page.getByText("2 emails, finishing around")).toBeVisible();
    await page.getByRole("switch", { name: "Lower daily limit" }).check({ force: true });
    await page.getByLabel("Emails per day from this campaign").fill("3");
    await go(page, /Continue to review/);
    await expect(page.getByText("This campaign isn't created yet.")).toBeVisible();
    await expect(page.getByText("2 (4 left out)")).toBeVisible();
    const preview = page.getByRole("article", { name: "Email preview" });
    await expect(preview).toContainText("Idea for Acme, Inc");
    await expect(preview).toContainText("Loved the menu.");
    await expect(preview).toContainText("1 Test St");
    await expect(preview).toContainText("Unsubscribe:");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(preview).toContainText("Great coffee.");
    await go(page, /Send this one to myself/);
    await expect(page.getByText(`Test sent to ${box}`)).toBeVisible();
    await page.screenshot({ path: "test-results/review-phone.png", fullPage: true });
    await go(page, /Create campaign/);
    await expect(page.getByText("Campaign created. Nobody has been emailed.")).toBeVisible();
    await expect(page.getByText("Created, not started")).toBeVisible();
  });

  const saved = () => db.query(
    "select c.status, c.daily_limit, c.skip_shared_inboxes, array_agg(l.email order by l.position) as emails from campaigns c join leads l on l.campaign_id = c.id where c.user_id = $1 group by c.id", [userId]);
  expect((await saved()).rows).toEqual([
    { status: "draft", daily_limit: 3, skip_shared_inboxes: true, emails: ["sam@acme.test", "bo@beta.test"] }]);
  expect((await db.query("select 1 from send_history where user_id = $1", [userId])).rowCount).toBe(0);

  await test.step("status table", async () => {
    await expect(page.getByRole("row", { name: /sam@acme\.test/ })).toContainText("Not sent yet");
    await db.query(
      "update leads set status = 'sent', sent_at = '2027-01-04T15:30:00Z' where user_id = $1 and email = 'sam@acme.test'", [userId]);
    await page.reload();
    await expect(page.getByText("1 of 2", { exact: true }).first()).toBeVisible();
    await expect(page.getByRole("row", { name: /sam@acme\.test/ })).toContainText("Sent");
    await expect(page.getByRole("row", { name: /sam@acme\.test/ })).toContainText("Jan 4");
    await go(page, /^Not sent yet 1$/);
    await expect(page.getByRole("row", { name: /sam@acme\.test/ })).toHaveCount(0);
    await expect(page.getByRole("row", { name: /bo@beta\.test/ })).toBeVisible();
    await db.query("update leads set status = 'pending', sent_at = null where user_id = $1", [userId]);
  });

  await test.step("edit", async () => {
    await page.getByRole("link", { name: "Edit campaign" }).click();
    await page.getByLabel("Campaign name").fill("Cafes 2");
    await go(page, /Continue to email/);
    await go(page, /Continue to check/);
    await expect(page.getByText("2 leads ready")).toBeVisible();
    await go(page, /Continue to schedule/);
    await go(page, /Continue to review/);
    await go(page, /Save changes/);
    await expect(page.getByText("Changes saved.")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Cafes 2" })).toBeVisible();
    expect((await saved()).rows).toHaveLength(1);
  });

  await test.step("pasted rows show addresses already in a campaign", async () => {
    await page.goto("/campaigns/new");
    await page.getByLabel("Campaign name").fill("Second");
    await page.getByRole("switch", { name: "Personal line" }).uncheck({ force: true });
    await go(page, /^Paste$/);
    await page.getByLabel("Rows").fill("email\tcompany\nsam@acme.test\tAcme\nnew@delta.test\tDelta");
    await go(page, /Use these rows/);
    await expect(page.getByText("2 rows from pasted rows")).toBeVisible();
    await go(page, /Continue to email/);
    await page.getByLabel("Subject").fill("Hello {company}");
    await page.locator("textarea").fill("Hi");
    await go(page, /Continue to check/);
    await expect(page.getByText("1 lead ready")).toBeVisible();
    await expect(page.getByText("Already in another campaign")).toBeVisible();
  });

  await test.step("typing leads in, then adding a file to them", async () => {
    await page.goto("/campaigns/new");
    await go(page, /Start over/);
    await page.getByLabel("Campaign name").fill("Third");
    await go(page, /^Manual$/);
    await expect(page.getByLabel("Personal line", { exact: false }).last()).toBeVisible();
    const add = async (first: string, company: string, email: string) => {
      await page.getByLabel("First name").fill(first);
      await page.getByLabel("Company name").fill(company);
      await page.getByLabel("Email address").fill(email);
      await page.getByLabel("Email address").press("Enter");
    };
    await add("Di", "Delta", "nope");
    await expect(page.getByText("Enter a valid email address.")).toBeVisible();
    await add("Di", "Delta", "Di@Delta.test");
    await expect(page.getByText("1 lead in the list")).toBeVisible();
    await expect(page.getByLabel("First name")).toBeFocused();
    await add("Di", "Delta", "di@delta.test");
    await expect(page.getByText("already in the list")).toBeVisible();
    await page.locator("textarea[name=personal_line]").fill("Loved the echo.");
    await add("Ed", "Echo", "ed@echo.test");
    await expect(page.getByText("No personal line yet")).toHaveCount(1);
    await expect(page.getByText("Loved the echo.")).toBeVisible();
    await add("Oops", "Oops", "oops@oops.test");
    await page.getByRole("button", { name: "Remove oops@oops.test" }).click();
    await expect(page.getByText("2 leads in the list")).toBeVisible();
    await page.screenshot({ path: "test-results/manual-phone.png", fullPage: true });

    await page.getByRole("switch", { name: "Personal line" }).uncheck({ force: true });
    await expect(page.locator("textarea[name=personal_line]")).toHaveCount(0);

    await go(page, /^Upload$/);
    await page.locator("input[type=file]").setInputFiles({
      name: "more.csv", mimeType: "text/csv", buffer: Buffer.from("Company,Email,First name\nFox,flo@fox.test,Flo\n") });
    await go(page, /Add to the list/);
    await expect(page.getByText("3 rows from typed in and more.csv")).toBeVisible();
    await go(page, /Continue to email/);
    await page.getByLabel("Subject").fill("Hello {company}");
    await page.locator("textarea").fill("Hi {first_name}");
    await go(page, /Continue to check/);
    await expect(page.getByText("3 leads ready")).toBeVisible();
    await go(page, /Continue to schedule/);
    await go(page, /Continue to review/);
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.getByRole("article")).toContainText("Hello Fox");
    await expect(page.getByRole("article")).toContainText("Hi Flo");
  });

  await test.step("delete", async () => {
    await page.goto("/campaigns");
    await page.getByRole("link", { name: /Cafes 2/ }).click();
    await page.getByText("Delete campaign", { exact: true }).click();
    await go(page, /Delete this campaign/);
    await expect(page.getByText("No campaigns created yet")).toBeVisible();
  });
});
