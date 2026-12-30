// The rules for turning a spreadsheet into leads and emails. Pure functions, used by the
// browser for instant feedback and again by the server before anything is saved or sent.

export const MAX_LEADS = 2000;
const MAX_VALUE = 2000;
const EMAIL = /^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/;
const PLACEHOLDER = /\{([\p{L}\p{N}_]+)\}/gu;

export type Table = { headers: string[]; rows: string[][] };
export type Fields = Record<string, string>;
export type Lead = { email: string; fields: Fields };
export type Template = { subject: string; body: string };
export type Options = { personalLine: boolean; skipSharedInboxes: boolean; onePerCompany: boolean };
export type Taken = "suppressed" | "contacted" | "in_campaign";

export type Checked = Lead & {
  row: number;
  /** Null means the lead is good to go. */
  problem: string | null;
  /** Fields the email needs that are empty. Can be typed in on the check screen. */
  missing: string[];
};

export const isEmail = (value: string) => value.length <= 254 && EMAIL.test(value);
export const normaliseEmail = (value: string) => value.trim().toLowerCase();

/** "First Name" becomes "first_name", which is what goes between the braces. */
export const fieldName = (header: string) =>
  header.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "_").replace(/^_+|_+$/g, "");

// ---- Columns ----------------------------------------------------------------

const ALIASES: Record<string, string> = {
  e_mail: "email", email_address: "email", mail: "email", work_email: "email", contact_email: "email",
  firstname: "first_name", first: "first_name", given_name: "first_name",
  lastname: "last_name", last: "last_name", surname: "last_name", family_name: "last_name",
  company_name: "company", business: "company", business_name: "company", organisation: "company", organization: "company",
  personal_message: "personal_line", personalised_line: "personal_line", personalized_line: "personal_line", icebreaker: "personal_line",
};

/** Tidy raw cells into headers and rows. Copes with a sheet that has no header row. */
export function toTable(cells: unknown[][]): Table {
  const text = cells
    .map((row) => row.map((c) => (c instanceof Date ? c.toISOString().slice(0, 10) : String(c ?? "").trim())))
    .filter((row) => row.some(Boolean));
  if (text.length === 0) return { headers: [], rows: [] };
  const width = Math.max(...text.map((row) => row.length));
  const padded = text.map((row) => Array.from({ length: width }, (_, i) => row[i] ?? ""));
  const noHeader = padded[0].some((cell) => isEmail(normaliseEmail(cell)));
  const headers = padded[0].map((cell, i) => (noHeader || !cell ? `Column ${i + 1}` : cell));
  return { headers, rows: noHeader ? padded : padded.slice(1) };
}

/** First guess at what each column is: "email", a field name, or "" to ignore it. */
export function guessColumns({ headers, rows }: Table): string[] {
  const used = new Set<string>();
  const columns = headers.map((header) => {
    const name = ALIASES[fieldName(header)] ?? fieldName(header);
    if (!name || used.has(name)) return "";
    used.add(name);
    return name;
  });
  if (!used.has("email")) {
    const sample = rows.slice(0, 20);
    const i = headers.findIndex(
      (_, c) => sample.length > 0 && sample.filter((r) => isEmail(normaliseEmail(r[c]))).length > sample.length / 2,
    );
    if (i >= 0) columns[i] = "email";
  }
  return columns;
}

type Mapped = { table: Table; columns: string[] };

/** Add rows to the end of a list, lining columns up by what they mean, not their position. */
export function appendRows(base: Mapped, extra: Mapped): Mapped {
  const headers = [...base.table.headers];
  const columns = [...base.columns];
  const target = extra.columns.map((name, i) => {
    if (!name) return -1;
    if (!columns.includes(name)) {
      headers.push(extra.table.headers[i]);
      columns.push(name);
    }
    return columns.indexOf(name);
  });
  const widen = (row: string[]) => headers.map((_, i) => row[i] ?? "");
  const added = extra.table.rows.map((row) => {
    const next = widen([]);
    target.forEach((to, from) => { if (to >= 0) next[to] = row[from] ?? ""; });
    return next;
  });
  return { table: { headers, rows: [...base.table.rows.map(widen), ...added] }, columns };
}

export function toLeads(table: Table, columns: string[]): Lead[] {
  const emailColumn = columns.indexOf("email");
  return table.rows.map((row) => ({
    email: normaliseEmail(row[emailColumn] ?? ""),
    fields: Object.fromEntries(
      columns.flatMap((name, i) => (name && name !== "email" ? [[name, (row[i] ?? "").trim()]] : [])),
    ),
  }));
}

// ---- Email ------------------------------------------------------------------

export function placeholders({ subject, body }: Template): string[] {
  return [...new Set([...`${subject}\n${body}`.matchAll(PLACEHOLDER)].map((m) => m[1].toLowerCase()))];
}

/** Filled in from the mailbox that sends the email, not from the lead. */
export const SENDER_NAME = "sender_name";

/** Share leads out evenly, in turn: the mailbox for the lead at this place in the list. */
export const mailboxFor = <T>(index: number, mailboxes: T[]): T => mailboxes[index % mailboxes.length];

/** Replace {field} with the lead's value. Like mailer.py, a blank is an error, never a gap. */
function fill(text: string, lead: Lead, senderName: string, oneLine = false): string {
  return text.replace(PLACEHOLDER, (_, name: string) => {
    const key = name.toLowerCase();
    const value = (
      key === "email" ? lead.email
      : key === SENDER_NAME ? senderName
      : Object.hasOwn(lead.fields, key) ? lead.fields[key] : ""
    ).trim();
    if (!value) throw new Error(`"${key}" is empty`);
    return oneLine ? value.replace(/\s+/g, " ") : value;
  });
}

/** The same as the database's default. */
export const DEFAULT_UNSUBSCRIBE_TEXT = "Don't want emails from me? Unsubscribe:";

export type Sender = { name: string; postalAddress: string; unsubscribeText: string };

export function renderEmail(template: Template, lead: Lead, sender: Sender, unsubscribeUrl: string) {
  return {
    subject: fill(template.subject.trim(), lead, sender.name, true),
    text:
      `${fill(template.body.replace(/\r\n/g, "\n").trim(), lead, sender.name)}\n\n--\n${sender.postalAddress.trim()}\n` +
      `${sender.unsubscribeText.trim()} ${unsubscribeUrl}\n`,
  };
}

/** Problems with the email itself, before looking at any lead. */
export function templateProblems(template: Template, columns: string[], options: Options): string[] {
  const problems: string[] = [];
  if (!template.subject.trim()) problems.push("Write a subject.");
  if (/[\r\n]/.test(template.subject.trim())) problems.push("The subject must be one line.");
  if (!template.body.trim()) problems.push("Write the email.");

  const used = placeholders(template);
  if (options.personalLine && !used.includes("personal_line"))
    problems.push("Add {personal_line} where each lead's own line should go, or turn that option off in step 1.");
  for (const name of used) {
    if (name === "personal_line") {
      if (!options.personalLine) problems.push("Remove {personal_line}, or turn on “Personal line for each lead” in step 1.");
    } else if (name === "postal_address" || name.startsWith("unsubscribe")) {
      problems.push(`Remove {${name}}. Your address and an unsubscribe link are added to every email.`);
    } else if (name !== SENDER_NAME && !columns.includes(name)) {
      problems.push(`{${name}} doesn't match any of your columns.`);
    }
  }
  const leftover = `${template.subject}\n${template.body}`.replace(PLACEHOLDER, "").match(/\{[^{}\n]{0,40}\}?|\}/);
  if (leftover) problems.push(`Check “${leftover[0]}”. Placeholders look like {first_name}, with no spaces.`);
  return problems;
}

// ---- Checking leads ---------------------------------------------------------

const SHARED = new Set(
  ("info contact hello hi hey support help sales admin office team enquiries enquiry inquiries inquiry mail email " +
    "billing accounts accounting finance hr jobs careers recruitment marketing press media pr feedback service " +
    "customerservice customercare reception booking bookings reservations orders shop store web webmaster postmaster " +
    "abuse privacy legal noreply no-reply donotreply general studio").split(" "),
);

const PERSONAL_DOMAINS = new Set(
  ("gmail.com googlemail.com outlook.com hotmail.com hotmail.co.uk live.com msn.com yahoo.com yahoo.co.uk yahoo.co.in " +
    "yahoo.in ymail.com rocketmail.com rediffmail.com icloud.com me.com mac.com aol.com proton.me protonmail.com pm.me " +
    "gmx.com gmx.de gmx.net mail.com zoho.com yandex.com yandex.ru qq.com 163.com fastmail.com hey.com comcast.net " +
    "verizon.net att.net sbcglobal.net cox.net btinternet.com").split(" "),
);

const TAKEN: Record<Taken, string> = {
  suppressed: "On your suppression list",
  contacted: "Already emailed",
  in_campaign: "Already in another campaign",
};

export function checkLeads(
  leads: Lead[],
  template: Template,
  options: Options,
  taken: ReadonlyMap<string, Taken>,
): Checked[] {
  const needed = placeholders(template).filter((name) => name !== "email" && name !== SENDER_NAME);
  const seen = new Set<string>();
  const companies = new Set<string>();

  return leads.map((lead, i) => {
    const result = (problem: string | null, missing: string[] = []) => ({ ...lead, row: i, problem, missing });
    const { email, fields } = lead;
    if (!email) return result("No email address");
    if (!isEmail(email)) return result("Invalid email address");
    if (seen.has(email)) return result("Duplicate in this list");
    seen.add(email);
    const reason = taken.get(email);
    if (reason) return result(TAKEN[reason]);
    const [name, domain] = email.split("@");
    if (options.skipSharedInboxes && SHARED.has(name.split("+")[0])) return result("Shared inbox");

    const company = options.onePerCompany && !PERSONAL_DOMAINS.has(domain) ? domain : null;
    if (company && companies.has(company)) return result(`Already have someone at ${company}`);

    const missing = needed.filter((key) => !Object.hasOwn(fields, key) || !fields[key].trim());
    if (missing.length) return result(`Missing ${missing.join(", ")}`, missing);
    const long = Object.keys(fields).find((key) => fields[key].length > MAX_VALUE);
    if (long) return result(`${long} is over ${MAX_VALUE} characters`);
    if (company) companies.add(company);
    return result(null);
  });
}
