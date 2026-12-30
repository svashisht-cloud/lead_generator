"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { EmailPreview } from "@/components/email-preview";
import { Button, Card, Field, Input, Notice, Select, Textarea, Toggle } from "@/components/ui";
import {
  appendRows, checkLeads, fieldName, guessColumns, isEmail, mailboxFor, MAX_LEADS, normaliseEmail, placeholders, SENDER_NAME, templateProblems, toLeads, toTable,
  type Options, type Table, type Taken, type Template,
} from "@/lib/campaign";
import type { MailboxOption } from "@/lib/campaign-data";
import { estimateShared, localNow, type Schedule } from "@/lib/schedule";
import { findTaken, importSheet, saveCampaign } from "./actions";

export type Draft = {
  name: string;
  mailboxIds: string[];
  source: string;
  table: Table;
  /** What each column is: "email", a field name, or "" to ignore it. */
  columns: string[];
  template: Template;
  options: Options;
  schedule: Schedule;
};

const STEPS = ["Leads", "Email", "Check leads", "Schedule", "Review"];
const LAST = STEPS.length - 1;
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const TYPED = "typed in";
const KNOWN = ["first_name", "last_name", "company", "personal_line"];
const count = (n: number, one: string) => `${n.toLocaleString("en")} ${one}${n === 1 ? "" : "s"}`;
const longDate = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString("en", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

function emptyDraft(mailbox: MailboxOption): Draft {
  return {
    name: "",
    mailboxIds: [mailbox.id],
    source: "",
    table: { headers: [], rows: [] },
    columns: [],
    template: { subject: "", body: "" },
    options: { personalLine: true, skipSharedInboxes: false, onePerCompany: true },
    schedule: {
      startDate: localNow(mailbox.timezone).date,
      days: [1, 2, 3, 4, 5],
      startTime: "09:00",
      endTime: "17:00",
      dailyLimit: null,
    },
  };
}

function restore(key: string, mailboxes: MailboxOption[]): Draft | null {
  try {
    // Work saved before a campaign could use several mailboxes has a single mailboxId.
    const draft: (Draft & { mailboxId?: string }) | null = JSON.parse(localStorage.getItem(key) ?? "null");
    if (!draft || (!draft.name.trim() && !draft.table.rows.length)) return null;
    const { mailboxId, ...rest } = draft;
    const ids = (draft.mailboxIds ?? [mailboxId]).filter((id) => mailboxes.some((m) => m.id === id));
    return { ...rest, mailboxIds: ids.length ? ids : [mailboxes[0].id] };
  } catch {
    return null;
  }
}

const dailyTotal = (senders: MailboxOption[]) => senders.reduce((sum, m) => sum + m.dailyCap, 0);

type StepProps = { draft: Draft; change: (part: Partial<Draft>) => void };

export default function Editor({
  userId,
  mailboxes,
  campaignId,
  saved,
}: {
  userId: string;
  mailboxes: MailboxOption[];
  campaignId?: string;
  saved?: Draft;
}) {
  // Typing personal lines takes a while, so unsaved work survives a closed tab.
  const key = `draft:${userId}:${campaignId ?? "new"}`;
  const [restored] = useState(() => restore(key, mailboxes));
  const [draft, setDraft] = useState<Draft>(() => restored ?? saved ?? emptyDraft(mailboxes[0]));
  const [step, setStep] = useState(0);
  const [taken, setTaken] = useState<Map<string, Taken>>(new Map());
  const [error, setError] = useState<string>();
  const [showProblems, setShowProblems] = useState(false);
  const [pending, startTransition] = useTransition();
  const finished = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const router = useRouter();

  useEffect(() => {
    if (finished.current) return;
    try {
      localStorage.setItem(key, JSON.stringify(draft));
    } catch {
      // Storage is full or blocked. Only the safety copy is lost.
    }
  }, [key, draft]);

  const senders = mailboxes.filter((m) => draft.mailboxIds.includes(m.id));
  const change = (part: Partial<Draft>) => setDraft((d) => ({ ...d, ...part }));
  const leads = useMemo(() => toLeads(draft.table, draft.columns), [draft.table, draft.columns]);
  const checked = useMemo(
    () => checkLeads(leads, draft.template, draft.options, taken),
    [leads, draft.template, draft.options, taken],
  );
  const ready = useMemo(() => checked.filter((l) => !l.problem), [checked]);

  const problems = [
    () => [
      ...(draft.name.trim() ? [] : ["Give the campaign a name."]),
      ...(senders.length ? [] : ["Choose at least one mailbox to send from."]),
      ...(draft.table.rows.length === 0
        ? ["Add your leads."]
        : draft.columns.includes("email")
          ? []
          : ["Choose which column has the email addresses."]),
      ...(draft.table.rows.length > MAX_LEADS
        ? [`That's ${count(draft.table.rows.length, "row")}. The most in one campaign is ${MAX_LEADS}.`]
        : []),
    ],
    () => templateProblems(draft.template, draft.columns, draft.options),
    () => (ready.length ? [] : ["No leads are ready yet."]),
    () => [
      ...(draft.schedule.startDate ? [] : ["Choose a start date."]),
      ...(draft.schedule.days.length ? [] : ["Choose at least one sending day."]),
      ...(draft.schedule.startTime && draft.schedule.startTime < draft.schedule.endTime
        ? []
        : ["The end time must be after the start time."]),
      ...(draft.schedule.dailyLimit === 0 ? ["Set this campaign's daily limit to at least 1."] : []),
    ],
    () => [],
  ][step]();

  function open(to: number) {
    setStep(to);
    setShowProblems(false);
    setError(undefined);
    window.scrollTo(0, 0);
    requestAnimationFrame(() => heading.current?.focus());
  }

  function next() {
    if (problems.length) return setShowProblems(true);
    setError(undefined);
    if (step === 0 || step === 1) {
      startTransition(async () => {
        const found = await findTaken([...new Set(leads.map((l) => l.email))], campaignId).catch(() => null);
        if (!found) return setError("Couldn't check the addresses. Try again.");
        setTaken(new Map(found));
        open(step + 1);
      });
    } else if (step < LAST) {
      open(step + 1);
    } else {
      startTransition(async () => {
        const result = await saveCampaign(
          {
            name: draft.name,
            mailboxIds: senders.map((m) => m.id),
            template: draft.template,
            options: draft.options,
            schedule: draft.schedule,
            leads: ready.map(({ email, fields }) => ({ email, fields })),
          },
          campaignId,
        ).catch(() => ({ id: undefined, error: undefined }));
        if (!result.id)
          return setError(result.error ?? "Couldn't reach the server, so nothing was saved. Check your connection and try again.");
        finished.current = true;
        localStorage.removeItem(key);
        router.push(`/campaigns/${result.id}?${campaignId ? "saved" : "created"}`);
      });
    }
  }

  function startOver() {
    setDraft(saved ?? emptyDraft(mailboxes[0]));
    open(0);
  }

  return (
    <>
      <div>
        <p className="text-sm text-muted">
          {campaignId
            ? "Editing. Changes aren't saved until the last step."
            : "New campaign. It isn't created until the last step."}
        </p>
        <ol className="mt-3 flex gap-1.5" aria-label="Steps">
          {STEPS.map((label, i) => (
            <li key={label} className="min-w-0 flex-1">
              {/* Earlier steps can be reopened. Later ones need the checks that Continue runs. */}
              <button
                type="button"
                disabled={i >= step || pending}
                aria-current={i === step ? "step" : undefined}
                onClick={() => open(i)}
                className={`w-full border-t-4 pt-2 text-left text-xs sm:text-sm ${
                  i <= step ? "border-accent" : "border-line text-muted"
                } ${i === step ? "font-semibold" : ""} ${i < step ? "hover:underline" : ""}`}
              >
                {label}
              </button>
            </li>
          ))}
        </ol>
        <h1 ref={heading} tabIndex={-1} className="mt-6 text-2xl font-semibold tracking-tight outline-none">
          {step === LAST ? (campaignId ? "Review your changes" : "Review and create") : STEPS[step]}
        </h1>
      </div>
      {step === 0 && restored && (
        <p className="text-sm text-muted">
          Picked up where you left off.{" "}
          <button type="button" onClick={startOver} className="font-medium text-ink underline">
            Start over
          </button>
        </p>
      )}

      {step === 0 && <LeadsStep draft={draft} change={change} mailboxes={mailboxes} />}
      {step === 1 && <EmailStep draft={draft} change={change} senders={senders} />}
      {step === 2 && <CheckStep draft={draft} change={change} checked={checked} ready={ready.length} />}
      {step === 3 && <ScheduleStep draft={draft} change={change} senders={senders} ready={ready.length} />}
      {step === LAST && (
        <>
          <Summary draft={draft} senders={senders} ready={ready.length} leftOut={checked.length - ready.length} />
          <Card>
            <h2 className="mb-4 text-lg font-semibold">Read the emails</h2>
            <EmailPreview
              leads={ready.map((l, i) => ({ email: l.email, fields: l.fields, mailboxId: mailboxFor(i, senders).id }))}
              template={draft.template}
              mailboxes={senders}
            />
          </Card>
          <p className="text-sm text-muted">
            {campaignId
              ? "Your changes aren't saved yet."
              : "This campaign isn't created yet. Creating it saves it to your campaigns list. It doesn't email anyone."}
          </p>
        </>
      )}

      {showProblems && problems.length > 0 && (
        <Notice kind="error">
          {problems.map((p) => (
            <span key={p} className="block">
              {p}
            </span>
          ))}
        </Notice>
      )}
      {error && <Notice kind="error">{error}</Notice>}
      <div className="flex gap-3">
        {step > 0 && (
          <Button type="button" look="secondary" disabled={pending} onClick={() => open(step - 1)}>
            Back
          </Button>
        )}
        <Button type="button" disabled={pending} onClick={next}>
          {step < LAST
            ? pending ? "Checking…" : `Continue to ${STEPS[step + 1].toLowerCase()}`
            : campaignId
              ? pending ? "Saving…" : "Save changes"
              : pending ? "Creating…" : "Create campaign"}
        </Button>
      </div>
    </>
  );
}

// ---- 5. Review --------------------------------------------------------------

function Summary({
  draft,
  senders,
  ready,
  leftOut,
}: {
  draft: Draft;
  senders: MailboxOption[];
  ready: number;
  leftOut: number;
}) {
  const { schedule } = draft;
  const finish = estimateShared({ ...schedule, leads: ready }, senders);
  const each = senders.length > 1 ? " from each mailbox" : "";
  const facts = [
    ["Name", draft.name],
    ["Leads", leftOut ? `${ready} (${leftOut} left out)` : String(ready)],
    [
      "From",
      senders.length > 1
        ? senders.map((m, i) => `${m.email}: ${count(Math.max(0, Math.ceil((ready - i) / senders.length)), "lead")}`).join("\n")
        : senders[0].email,
    ],
    ["Starts", longDate(schedule.startDate)],
    ["Sends", `${schedule.days.map((d) => DAYS[d - 1]).join(", ")}, ${schedule.startTime} to ${schedule.endTime}`],
    ["Per day", schedule.dailyLimit ? `Up to ${schedule.dailyLimit}${each}` : `Up to ${dailyTotal(senders)}, shared with other campaigns`],
    ["Finishes", finish ? `Around ${longDate(finish)}` : "Not within two years"],
  ];
  return (
    <Card>
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
        {facts.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted">{label}</dt>
            <dd className="min-w-0 whitespace-pre-line break-words">{value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

// ---- 1. Leads ---------------------------------------------------------------

function LeadsStep({ draft, change, mailboxes }: StepProps & { mailboxes: MailboxOption[] }) {
  const [way, setWay] = useState<"file" | "paste" | "sheet" | "manual">(draft.source === TYPED ? "manual" : "file");
  const [text, setText] = useState("");
  const [link, setLink] = useState("");
  const [error, setError] = useState<string>();
  const [incoming, setIncoming] = useState<Pick<Draft, "table" | "columns" | "source">>();
  const [pending, startTransition] = useTransition();
  const { table, columns } = draft;

  function accept(cells: unknown[][], source: string) {
    const next = toTable(cells);
    if (!next.rows.length) return setError("No rows found. The first row should be column names.");
    setError(undefined);
    const list = { table: next, columns: guessColumns(next), source };
    // Never throw away leads that are already here without asking.
    if (table.rows.length) setIncoming(list);
    else change(list);
  }

  function addIncoming() {
    if (!incoming) return;
    const source = draft.source.includes(incoming.source) ? draft.source : `${draft.source} and ${incoming.source}`;
    change({ ...appendRows({ table, columns }, incoming), source });
    setIncoming(undefined);
  }

  async function parseCsv(csv: string, source: string) {
    const { default: Papa } = await import("papaparse");
    accept(Papa.parse<string[]>(csv.replace(/^\uFEFF/, ""), { skipEmptyLines: "greedy" }).data, source);
  }

  const run = (job: () => Promise<void>) =>
    startTransition(async () => {
      try {
        await job();
      } catch {
        setError("Couldn't read that. Save it as .xlsx or .csv and try again.");
      }
    });

  const readFile = (file: File) =>
    run(async () => {
      if (file.size > 10_000_000) return setError("That file is over 10 MB. Split it into smaller lists.");
      if (/\.xlsx$/i.test(file.name)) {
        const { readSheet } = await import("read-excel-file/browser");
        accept(await readSheet(file), file.name);
      } else if (/\.(csv|tsv|txt)$/i.test(file.name)) {
        await parseCsv(await file.text(), file.name);
      } else {
        setError("Use an .xlsx or .csv file. Older .xls files need saving as .xlsx first.");
      }
    });

  return (
    <>
      <Card>
        <div className="space-y-4">
          <Field label="Campaign name" hint="Only you see this">
            <Input value={draft.name} onChange={(e) => change({ name: e.target.value })} />
          </Field>
          {mailboxes.length > 1 && (
            <fieldset>
              <legend className="mb-1.5 text-sm font-medium">Send from</legend>
              <div className="divide-y divide-line rounded-md border border-line px-3">
                {mailboxes.map((m) => (
                  <label key={m.id} className="flex min-h-11 cursor-pointer items-center gap-3 py-2">
                    <input
                      type="checkbox"
                      checked={draft.mailboxIds.includes(m.id)}
                      onChange={(e) =>
                        change({
                          mailboxIds: e.target.checked
                            ? [...draft.mailboxIds, m.id]
                            : draft.mailboxIds.filter((id) => id !== m.id),
                        })
                      }
                      className="size-5 shrink-0 accent-accent"
                    />
                    <span className="min-w-0 text-sm">
                      <span className="block break-all">{m.email}</span>
                      <span className="block break-words text-muted">{m.name}</span>
                    </span>
                  </label>
                ))}
              </div>
              <p className="mt-1.5 text-sm text-muted">
                Choose more than one to share the leads evenly. Each lead only hears from one mailbox.
              </p>
            </fieldset>
          )}
        </div>
        <div className="mt-4 border-t border-line pt-1">
          <Toggle
            label="Personal line for each lead"
            hint="A sentence written just for them. Add it with your leads, or fill it in later on Check leads."
            checked={draft.options.personalLine}
            onChange={(personalLine) => change({ options: { ...draft.options, personalLine } })}
          />
        </div>
      </Card>

      <Card>
        <h2 className="mb-3 text-lg font-semibold">Where are your leads?</h2>
        <div role="group" aria-label="Lead source" className="mb-4 flex rounded-md border border-line p-1">
          {([["file", "Upload"], ["paste", "Paste"], ["sheet", "Google Sheet"], ["manual", "Manual"]] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={way === id}
              onClick={() => { setWay(id); setError(undefined); }}
              className="min-h-10 flex-auto rounded px-1 text-sm font-medium aria-pressed:bg-accent aria-pressed:text-accent-ink"
            >
              {label}
            </button>
          ))}
        </div>
        <div className="space-y-4">
          {way === "file" && (
            <Field label="Excel or CSV file" hint="If a workbook has several sheets, the first one is used.">
              <input
                type="file"
                accept=".xlsx,.csv,.tsv,.txt"
                disabled={pending}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) readFile(file);
                  e.target.value = "";
                }}
                className="block w-full text-sm file:mr-3 file:min-h-11 file:rounded-md file:border file:border-solid file:border-line file:bg-card file:px-4 file:font-medium file:text-ink"
              />
            </Field>
          )}
          {way === "paste" && (
            <>
              <Field label="Rows" hint="Copy the cells from any spreadsheet, including the column names.">
                <Textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} />
              </Field>
              <Button type="button" look="secondary" disabled={pending || !text.trim()} onClick={() => run(() => parseCsv(text, "pasted rows"))}>
                Use these rows
              </Button>
            </>
          )}
          {way === "sheet" && (
            <>
              <Field
                label="Google Sheets link"
                hint="The sheet must be shared as “Anyone with the link”, so anyone who gets that link can read it. To keep it private, use Paste. Rows are copied once, so later edits to the sheet aren't picked up."
              >
                <Input type="url" inputMode="url" value={link} onChange={(e) => setLink(e.target.value)} />
              </Field>
              <Button
                type="button"
                look="secondary"
                disabled={pending || !link.trim()}
                onClick={() =>
                  run(async () => {
                    const result = await importSheet(link);
                    if ("error" in result) return setError(result.error);
                    await parseCsv(result.csv, "Google Sheet");
                  })
                }
              >
                {pending ? "Getting rows…" : "Get rows"}
              </Button>
            </>
          )}
          {way === "manual" && <ManualLeads draft={draft} change={change} />}
          {error && <Notice kind="error">{error}</Notice>}
          {incoming && (
            <div role="status" className="space-y-3 rounded-md border border-line p-4">
              <p className="text-sm">
                Found {count(incoming.table.rows.length, "row")} in {incoming.source}. You already have{" "}
                {count(table.rows.length, "row")} from {draft.source}.
              </p>
              <div className="flex flex-wrap gap-3">
                <Button type="button" onClick={addIncoming}>Add to the list</Button>
                <Button
                  type="button"
                  look="secondary"
                  onClick={() => { change(incoming); setIncoming(undefined); }}
                >
                  Replace the list
                </Button>
              </div>
            </div>
          )}
        </div>
      </Card>

      {table.rows.length > 0 && draft.source !== TYPED && (
        <Card>
          <h2 className="text-lg font-semibold">Match your columns</h2>
          <p className="mb-2 mt-1 text-sm text-muted">
            {count(table.rows.length, "row")} from {draft.source}
          </p>
          <ul className="divide-y divide-line">
            {table.headers.map((header, i) => (
              <li key={i} className="grid gap-2 py-3 sm:grid-cols-2 sm:items-center">
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{header}</span>
                  <span className="block truncate text-sm text-muted">
                    {table.rows.find((r) => r[i])?.[i] ?? "Empty column"}
                  </span>
                </span>
                <Select
                  aria-label={`Use ${header} as`}
                  value={columns[i]}
                  onChange={(e) =>
                    // Each field comes from one column, so picking it here clears it elsewhere.
                    change({ columns: columns.map((c, j) => (j === i ? e.target.value : c === e.target.value ? "" : c)) })
                  }
                >
                  <option value="email">Email address</option>
                  {[...new Set([...KNOWN, fieldName(header), columns[i]])]
                    .filter((name) => name && name !== "email")
                    .map((name) => (
                      <option key={name} value={name}>{`{${name}}`}</option>
                    ))}
                  <option value="">Don&apos;t import</option>
                </Select>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}

function ManualLeads({ draft, change }: StepProps) {
  const [error, setError] = useState<string>();
  const first = useRef<HTMLInputElement>(null);
  const { table, columns } = draft;
  const { personalLine } = draft.options;
  const leads = toLeads(table, columns);

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const [name, company, email] = ["first_name", "company", "email"].map((k) => String(data.get(k) ?? "").trim());
    const address = normaliseEmail(email);
    if (!isEmail(address)) return setError("Enter a valid email address.");
    if (leads.some((l) => l.email === address)) return setError(`${address} is already in the list.`);
    setError(undefined);
    const line = String(data.get("personal_line") ?? "").trim();
    const row = {
      table: {
        headers: ["Email", "First name", "Company", ...(personalLine ? ["Personal line"] : [])],
        rows: [[address, name, company, ...(personalLine ? [line] : [])]],
      },
      columns: ["email", "first_name", "company", ...(personalLine ? ["personal_line"] : [])],
    };
    change(
      table.rows.length
        ? {
            ...appendRows({ table, columns }, row),
            source: draft.source.includes(TYPED) ? draft.source : `${draft.source} and ${TYPED}`,
          }
        : { ...row, source: TYPED },
    );
    form.reset();
    first.current?.focus();
  }

  return (
    <>
      <form onSubmit={add} noValidate className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="First name">
            <Input ref={first} name="first_name" autoComplete="off" />
          </Field>
          <Field label="Company name">
            <Input name="company" autoComplete="off" />
          </Field>
        </div>
        <Field label="Email address">
          <Input name="email" type="email" autoComplete="off" />
        </Field>
        {personalLine && (
          <Field label="Personal line" hint="Optional for now. Leads without one aren't emailed.">
            <Textarea name="personal_line" rows={2} />
          </Field>
        )}
        {error && <Notice kind="error">{error}</Notice>}
        <Button type="submit" look="secondary">Add lead</Button>
      </form>
      {leads.length > 0 && (
        <div>
          <p className="border-t border-line pt-4 text-sm font-medium" aria-live="polite">
            {count(leads.length, "lead")} in the list
          </p>
          <ul className="mt-1 max-h-80 divide-y divide-line overflow-y-auto">
            {leads.map((lead, i) => (
              <li key={`${i}-${lead.email}`} className="flex items-center gap-3 py-1.5 text-sm">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{lead.email || `Row ${i + 1}`}</span>
                  <span className="block truncate text-muted">
                    {[lead.fields.first_name, lead.fields.company].filter(Boolean).join(" · ") || "No name or company"}
                  </span>
                  {personalLine && (
                    <span className="line-clamp-2 break-words text-muted">
                      {lead.fields.personal_line || "No personal line yet"}
                    </span>
                  )}
                </span>
                <button
                  type="button"
                  aria-label={`Remove ${lead.email || `row ${i + 1}`}`}
                  onClick={() => change({ table: { ...table, rows: table.rows.filter((_, j) => j !== i) } })}
                  className="min-h-11 px-2 text-danger hover:underline"
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

// ---- 2. Email ---------------------------------------------------------------

function EmailStep({ draft, change, senders }: StepProps & { senders: MailboxOption[] }) {
  const { template, options, columns } = draft;
  const subject = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLTextAreaElement>(null);
  // The box used last is where the placeholder buttons insert.
  const [target, setTarget] = useState<"subject" | "body">("body");
  const available = [
    ...new Set([
      ...columns.filter((c) => c && c !== "email" && c !== "personal_line"),
      ...(options.personalLine ? ["personal_line"] : []),
      SENDER_NAME,
    ]),
  ];

  function insert(name: string) {
    const el = target === "subject" ? subject.current : body.current;
    const text = template[target];
    const at = el?.selectionStart ?? text.length;
    const end = el?.selectionEnd ?? at;
    const token = `{${name}}`;
    // Update the box right away, so the cursor can go straight back to where it was.
    flushSync(() => change({ template: { ...template, [target]: text.slice(0, at) + token + text.slice(end) } }));
    el?.focus();
    el?.setSelectionRange(at + token.length, at + token.length);
  }

  return (
    <Card>
      <div className="space-y-4">
        <Field label="Subject">
          <Input
            ref={subject}
            onFocus={() => setTarget("subject")}
            value={template.subject}
            placeholder="Quick idea for {company}"
            onChange={(e) => change({ template: { ...template, subject: e.target.value } })}
          />
        </Field>
        <Field label="Email">
          <Textarea
            ref={body}
            onFocus={() => setTarget("body")}
            rows={12}
            value={template.body}
            placeholder={"Hi {first_name},\n\n…"}
            onChange={(e) => change({ template: { ...template, body: e.target.value } })}
          />
        </Field>
        <div>
          <p className="mb-2 text-sm text-muted">Tap to insert into the {target === "subject" ? "subject" : "email"}:</p>
          <div className="flex flex-wrap gap-2">
            {available.map((name) => (
              <button
                key={name}
                type="button"
                onClick={() => insert(name)}
                className="min-h-10 rounded-md border border-line px-3 text-sm hover:border-muted"
              >{`{${name}}`}</button>
            ))}
          </div>
        </div>
        {senders.length > 1 && !placeholders(template).includes(SENDER_NAME) && (
          <p className="rounded-md bg-ok-soft px-3 py-2.5 text-sm text-ok">
            This goes out from {senders.length} mailboxes. Sign off with {"{sender_name}"} so each email has the right name:{" "}
            {new Intl.ListFormat("en").format(senders.map((m) => m.name))}.
          </p>
        )}
        <p className="text-sm text-muted">Your postal address and an unsubscribe link are added at the end.</p>
      </div>
    </Card>
  );
}

// ---- 3. Check leads ---------------------------------------------------------

function CheckStep({
  draft,
  change,
  checked,
  ready,
}: StepProps & { checked: ReturnType<typeof checkLeads>; ready: number }) {
  const [shown, setShown] = useState(25);
  const { table, columns, options } = draft;
  // Rows filled in here stay listed, so the page doesn't jump and typos can be corrected.
  const [edited, setEdited] = useState<Record<number, string[]>>({});
  const fixable = checked
    .map((l) => ({ ...l, show: [...new Set([...(edited[l.row] ?? []), ...l.missing])].sort() }))
    .filter((l) => l.show.length);
  const stillMissing = checked.filter((l) => l.missing.length).length;
  const leftOut = checked.filter((l) => l.problem && !l.missing.length);

  function fix(row: number, field: string, value: string) {
    const current = checked[row].fields[field] ?? "";
    if (value.trim() === current) return;
    setEdited((e) => ({ ...e, [row]: [...new Set([...(e[row] ?? []), field])] }));
    const has = columns.indexOf(field);
    const at = has >= 0 ? has : columns.length;
    change({
      columns: has >= 0 ? columns : [...columns, field],
      table: {
        headers: has >= 0 ? table.headers : [...table.headers, field],
        rows: table.rows.map((cells, i) => {
          const next = has >= 0 ? [...cells] : [...cells, ""];
          if (i === row) next[at] = value.trim();
          return next;
        }),
      },
    });
  }

  return (
    <>
      <Card>
        <p className="text-lg font-semibold" aria-live="polite">
          {count(ready, "lead")} ready
          <span className="font-normal text-muted"> · {checked.length - ready} left out</span>
        </p>
        <div className="mt-2 divide-y divide-line">
          <Toggle
            label="One person per company"
            hint="Keeps the first lead at each company's domain. Gmail and similar aren't grouped."
            checked={options.onePerCompany}
            onChange={(onePerCompany) => change({ options: { ...options, onePerCompany } })}
          />
          <Toggle
            label="Skip shared inboxes"
            hint="Leaves out addresses like info@ and support@."
            checked={options.skipSharedInboxes}
            onChange={(skipSharedInboxes) => change({ options: { ...options, skipSharedInboxes } })}
          />
        </div>
      </Card>

      {fixable.length > 0 && (
        <Card>
          <h2 className="text-lg font-semibold">Fill in what&apos;s missing</h2>
          <p className="mb-2 mt-1 text-sm text-muted">
            {stillMissing === 0
              ? "All filled in."
              : `${count(stillMissing, "lead")} still missing something the email uses. Any you leave blank won't be emailed.`}
          </p>
          <ul className="divide-y divide-line">
            {fixable.slice(0, shown).map((lead) => (
              <li key={lead.row} className="space-y-3 py-4">
                <div>
                  <p className="break-all text-sm font-medium">{lead.email}</p>
                  <p className="line-clamp-2 break-words text-sm text-muted">
                    {Object.entries(lead.fields).filter(([, v]) => v).map(([, v]) => v).join(" · ")}
                  </p>
                </div>
                {lead.show.map((field) => {
                  const props = {
                    "aria-label": `${field} for ${lead.email}`,
                    defaultValue: lead.fields[field] ?? "",
                    onBlur: (e: { target: { value: string } }) => fix(lead.row, field, e.target.value),
                  };
                  return (
                    <Field key={field} label={`{${field}}`}>
                      {field === "personal_line" ? <Textarea rows={2} {...props} /> : <Input {...props} />}
                    </Field>
                  );
                })}
              </li>
            ))}
          </ul>
          {fixable.length > shown && (
            <Button type="button" look="secondary" onClick={() => setShown(shown + 25)}>
              Show more
            </Button>
          )}
        </Card>
      )}

      {leftOut.length > 0 && (
        <Card>
          <h2 className="mb-2 text-lg font-semibold">Left out</h2>
          <ul className="max-h-96 divide-y divide-line overflow-y-auto">
            {leftOut.map((lead) => (
              <li key={lead.row} className="py-2.5 text-sm">
                <span className="block break-all font-medium">{lead.email || `Row ${lead.row + 1}`}</span>
                <span className="text-muted">{lead.problem}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}

// ---- 4. Schedule ------------------------------------------------------------

function ScheduleStep({ draft, change, senders, ready }: StepProps & { senders: MailboxOption[]; ready: number }) {
  const { schedule } = draft;
  const several = senders.length > 1;
  const most = Math.max(...senders.map((m) => m.dailyCap));
  const zones = [...new Set(senders.map((m) => m.timezone))];
  const set = (part: Partial<Schedule>) => change({ schedule: { ...schedule, ...part } });
  const finish = estimateShared({ ...schedule, leads: ready }, senders);

  return (
    <Card>
      <div className="space-y-4">
        <Field label="Start date">
          <Input type="date" value={schedule.startDate} onChange={(e) => set({ startDate: e.target.value })} />
        </Field>
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">Sending days</legend>
          <div className="grid grid-cols-7 gap-1">
            {DAYS.map((label, i) => {
              const day = i + 1;
              const on = schedule.days.includes(day);
              return (
                <button
                  key={label}
                  type="button"
                  aria-pressed={on}
                  onClick={() =>
                    set({ days: on ? schedule.days.filter((d) => d !== day) : [...schedule.days, day].sort() })
                  }
                  className="min-h-11 rounded-md border border-line text-sm aria-pressed:border-accent aria-pressed:bg-accent aria-pressed:text-accent-ink"
                >
                  {label}
                </button>
              );
            })}
          </div>
        </fieldset>
        <div className="grid grid-cols-2 gap-4">
          <Field label="From">
            <Input type="time" value={schedule.startTime} onChange={(e) => set({ startTime: e.target.value })} />
          </Field>
          <Field label="Until">
            <Input type="time" value={schedule.endTime} onChange={(e) => set({ endTime: e.target.value })} />
          </Field>
        </div>
        <p className="text-sm text-muted">{zones.length > 1
            ? `Each mailbox uses its own timezone: ${senders.map((m) => `${m.email} is in ${m.timezone}`).join(", ")}.`
            : `Times are in ${zones[0]}, your ${several ? "mailboxes'" : "mailbox's"} timezone.`}</p>
        <div className="border-t border-line pt-1">
          <Toggle
            label="Lower daily limit for this campaign"
            hint={`Your ${several ? "mailboxes send" : "mailbox sends"} up to ${dailyTotal(senders)} a day${several ? " in total" : ""}. Set fewer here to leave room for other campaigns.`}
            checked={schedule.dailyLimit !== null}
            onChange={(on) => set({ dailyLimit: on ? Math.max(1, Math.floor(most / 2)) : null })}
          />
          {schedule.dailyLimit !== null && (
            <Field label={several ? "Emails per day from each mailbox" : "Emails per day from this campaign"}>
              <Input
                type="number"
                inputMode="numeric"
                min={1}
                max={most}
                value={schedule.dailyLimit || ""}
                onChange={(e) =>
                  set({ dailyLimit: Math.min(100, Math.max(0, Math.floor(Number(e.target.value)))) })
                }
              />
            </Field>
          )}
        </div>
        <p className="rounded-md bg-ok-soft px-3 py-2.5 text-sm text-ok">
          {finish
            ? `${count(ready, "email")}, finishing around ${longDate(finish)} if you start now.`
            : "With this schedule it wouldn't finish within two years."}
          {senders.some((m) => m.ahead.some((q) => q.leads > 0)) && " Campaigns already running go first."}
        </p>
      </div>
    </Card>
  );
}
