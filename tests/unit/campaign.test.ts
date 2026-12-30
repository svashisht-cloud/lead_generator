import { expect, test } from "vitest";
import { appendRows, checkLeads, guessColumns, mailboxFor, renderEmail, templateProblems, toLeads, toTable, type Taken } from "@/lib/campaign";

const OFF = { personalLine: false, skipSharedInboxes: false, onePerCompany: false };
const T = { subject: "Quick idea for {company}", body: "Hi {first_name},\n\nBye" };
const sender = { name: "Riya", postalAddress: "1 Test St", unsubscribeText: "Stop these:" };
const LINK = "https://x.test/u/1";
const lead = (email: string, fields = {}) => ({ email, fields: { first_name: "Sam", company: "Acme", ...fields } });
const problems = (leads: ReturnType<typeof lead>[], options = {}, taken = new Map<string, Taken>()) =>
  checkLeads(leads, T, { ...OFF, ...options }, taken).map((l) => l.problem);

test("reads columns by common names", () => {
  const table = toTable([["E-mail", "First Name", "Company Name", "Notes!", ""], [" Sam@Acme.COM ", "Sam", "Acme", "x"], ["", "", ""]]);
  const columns = guessColumns(table);
  expect(columns).toEqual(["email", "first_name", "company", "notes", "column_5"]);
  expect(toLeads(table, columns)).toEqual([
    { email: "sam@acme.com", fields: { first_name: "Sam", company: "Acme", notes: "x", column_5: "" } },
  ]);
});

test("copes with no header row and an oddly named email column", () => {
  const noHeader = toTable([["Sam", "sam@acme.com"], ["Al", "al@beta.com"]]);
  expect(noHeader.rows).toHaveLength(2);
  expect(guessColumns(noHeader)).toEqual(["column_1", "email"]);
  expect(guessColumns(toTable([["Who", "Reach at"], ["Sam", "sam@acme.com"]]))).toEqual(["who", "email"]);
});

test("fills placeholders and always adds the address and unsubscribe link", () => {
  const { subject, text } = renderEmail(T, lead("a@b.co", { company: "Acme\nBcc: x@y.z", first_name: "{company} $& $1" }), sender, LINK);
  expect(subject).toBe("Quick idea for Acme Bcc: x@y.z"); // one line, so no extra headers
  expect(text).toContain("Hi {company} $& $1,"); // values are used as they are, never expanded again
  expect(text).toContain("1 Test St");
  expect(text).toContain("https://x.test/u/1");
});

test("signs with the sending mailbox's name, whatever the lead's columns say", () => {
  const signed = { ...T, body: "Hi {first_name},\n\n{sender_name}" };
  expect(renderEmail(signed, lead("a@b.co", { sender_name: "Someone else" }), sender, LINK).text).toContain("Hi Sam,\n\nRiya\n");
  expect(templateProblems(signed, ["email", "first_name", "company"], OFF)).toEqual([]);
  expect(checkLeads([lead("a@b.co")], signed, OFF, new Map())[0].problem).toBeNull();
});

test("shares leads out evenly", () => {
  expect([0, 1, 2, 3, 4, 5, 6].map((i) => mailboxFor(i, ["a", "b", "c"]))).toEqual(["a", "b", "c", "a", "b", "c", "a"]);
});

test("never renders a blank", () => {
  expect(() => renderEmail(T, lead("a@b.co", { first_name: "  " }), sender, LINK)).toThrow(/first_name/);
  expect(() => renderEmail({ ...T, body: "{constructor}" }, lead("a@b.co"), sender, LINK)).toThrow(/constructor/);
});

test("finds problems in the email", () => {
  const cols = ["email", "first_name", "company"];
  const on = { ...OFF, personalLine: true };
  expect(templateProblems(T, cols, OFF)).toEqual([]);
  expect(templateProblems(T, cols, on)[0]).toMatch(/Add \{personal_line\}/);
  expect(templateProblems({ ...T, body: "{personal_line}" }, cols, on)).toEqual([]); // may be typed in later
  expect(templateProblems({ ...T, body: "{personal_line}" }, cols, OFF)[0]).toMatch(/Remove/);
  expect(templateProblems({ ...T, body: "{city}" }, cols, OFF)[0]).toMatch(/doesn't match/);
  for (const body of ["Hi {first name}", "Hi {first_name", "Hi first_name}"])
    expect(templateProblems({ ...T, body }, cols, OFF)[0], body).toMatch(/no spaces/);
});

test("explains why each lead is left out", () => {
  const taken = new Map<string, Taken>([["s@x.co", "suppressed"], ["c@x.co", "contacted"], ["i@x.co", "in_campaign"]]);
  expect(problems([lead("ok@x.co"), lead("ok@x.co"), lead("nope"), lead(""), lead("s@x.co"), lead("c@x.co"), lead("i@x.co"), lead("b@x.co", { company: " " })], {}, taken))
    .toEqual([null, "Duplicate in this list", "Invalid email address", "No email address", "On your suppression list", "Already emailed", "Already in another campaign", "Missing company"]);
});

test("shared inbox and one-per-company options", () => {
  const leads = [lead("info@acme.com"), lead("sam@acme.com"), lead("al@acme.com"), lead("a@gmail.com"), lead("b@gmail.com")];
  expect(problems(leads)).toEqual([null, null, null, null, null]);
  expect(problems(leads, { skipSharedInboxes: true, onePerCompany: true }))
    .toEqual(["Shared inbox", null, "Already have someone at acme.com", null, null]);
  // Someone left out for a blank doesn't use up the company's place.
  expect(problems([lead("a@acme.com", { company: "" }), lead("b@acme.com")], { onePerCompany: true })).toEqual(["Missing company", null]);
});

test("adding rows lines columns up by meaning and keeps new ones", () => {
  const { table, columns } = appendRows(
    { table: { headers: ["Company", "Mail", "Junk"], rows: [["Acme", "a@acme.com", "x"]] }, columns: ["company", "email", ""] },
    { table: { headers: ["Email", "First name", "Skip"], rows: [["b@beta.com", "Bo", "y"]] }, columns: ["email", "first_name", ""] },
  );
  expect(toLeads(table, columns)).toEqual([
    { email: "a@acme.com", fields: { company: "Acme", first_name: "" } },
    { email: "b@beta.com", fields: { company: "", first_name: "Bo" } },
  ]);
});
