import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { CampaignStatus } from "@/components/campaign-status";
import { EmailPreview } from "@/components/email-preview";
import { LeadTable } from "@/components/lead-table";
import { Card, Notice } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { loadLeads, loadSenders } from "@/lib/campaign-data";
import { deleteDraft, setCampaignPaused, startCampaign } from "../actions";

export const metadata: Metadata = { title: "Campaign" };
export const maxDuration = 60;

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export default async function CampaignPage({ params, searchParams }: PageProps<"/campaigns/[id]">) {
  const { id } = await params;
  const { created, saved } = await searchParams;
  const { supabase } = await requireUser();
  const { data: c } = await supabase.from("campaigns").select("*, mailboxes(*)").eq("id", id).maybeSingle();
  if (!c?.mailboxes) notFound();
  const [leads, senders] = await Promise.all([loadLeads(supabase, id), loadSenders(supabase, id)]);
  const several = senders.length > 1;
  const pending = leads.filter((l) => l.status === "pending");

  const { timezone } = c.mailboxes;
  const clock = new Intl.DateTimeFormat("en", {
    timeZone: timezone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
  });
  const rows = leads.map((l) => {
    const at = l.sent_at ?? l.claimed_at;
    return {
      id: l.id,
      email: l.email,
      name: [l.fields.first_name, l.fields.last_name].filter(Boolean).join(" "),
      company: l.fields.company ?? "",
      status: l.shown,
      when: at ? clock.format(new Date(at)) : "",
      note: l.error ?? "",
      from: several ? senders.find((m) => m.id === l.mailbox_id)?.email : undefined,
    };
  });
  const sent = leads.filter((l) => l.status === "sent").length;
  const count = (shown: string) => leads.filter((l) => l.shown === shown).length;

  const queued = senders.filter((m) => pending.some((l) => l.mailbox_id === m.id));
  const stopped = queued.filter((m) => m.paused);
  const sending = queued.filter((m) => !m.paused);
  const waiting = c.status === "active" && sending.length > 0;
  // The soonest of the mailboxes. No time set means it's due now.
  const nextSend = Math.min(...sending.map((m) => (m.next_send_at ? Date.parse(m.next_send_at) : 0)));
  const sameZone = senders.every((m) => m.timezone === timezone);
  const total = senders.reduce((sum, m) => sum + m.daily_cap, 0);

  const facts = [
    ...(waiting
      ? [["Next email", nextSend <= new Date().getTime() ? "Within 5 minutes" : `Around ${clock.format(new Date(nextSend))}`]]
      : []),
    ["Sent", `${sent} of ${leads.length}`],
    ...(count("replied") ? [["Replied", String(count("replied"))]] : []),
    ...(count("unsubscribed") ? [["Unsubscribed", String(count("unsubscribed"))]] : []),
    [
      "From",
      several
        ? senders.map((m) => {
            const own = leads.filter((l) => l.mailbox_id === m.id);
            return `${m.email}: ${own.filter((l) => l.status === "sent").length} of ${own.length} sent`;
          }).join("\n")
        : (senders[0] ?? c.mailboxes).email,
    ],
    ["Starts", c.start_date],
    ["Sends", `${c.sending_days.map((d) => DAYS[d - 1]).join(", ")}, ${c.start_time.slice(0, 5)} to ${c.end_time.slice(0, 5)}`],
    ["Timezone", sameZone ? timezone : `Each mailbox sends in its own. Times on this page are in ${timezone}`],
    ["Daily limit", several
      ? c.daily_limit
        ? `${c.daily_limit} from each mailbox`
        : `${total} in total, shared with these mailboxes' other campaigns`
      : c.daily_limit ? `${c.daily_limit} from this campaign` : `${total}, shared by the mailbox`],
  ];

  return (
    <div data-wide className="grid gap-6 lg:grid-cols-[22rem_minmax(0,1fr)] lg:grid-rows-[auto_auto_1fr]">
      <div className="space-y-3 lg:col-span-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h1 className="min-w-0 break-words text-2xl font-semibold tracking-tight">{c.name}</h1>
          <CampaignStatus status={c.status} />
        </div>
        {c.status === "draft" && (created !== undefined || saved !== undefined) && (
          <Notice kind="ok">
            {created !== undefined ? "Campaign created." : "Changes saved."} Nobody has been emailed.
          </Notice>
        )}
        {c.status === "active" && stopped.map((m) => (
          <Notice key={m.id} kind="error">
            Sending from {m.email} has stopped because it&apos;s paused.{" "}
            {sending.length > 0 && "Its leads are waiting; the other mailboxes carry on. "}
            {m.last_error} <Link href="/mailbox" className="underline">Open Mailbox</Link>
          </Notice>
        ))}
      </div>
      <Card>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
          {facts.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted">{label}</dt>
              <dd className="min-w-0 whitespace-pre-line break-words">{value}</dd>
            </div>
          ))}
        </dl>
        {(c.status === "active" || c.status === "paused") && (
          <div className="mt-5">
            <ActionForm
              action={setCampaignPaused}
              submit={c.status === "active" ? "Pause campaign" : "Resume campaign"}
              busy="Saving…"
              look={c.status === "active" ? "secondary" : "primary"}
            >
              <input type="hidden" name="id" value={id} />
              <input type="hidden" name="pause" value={String(c.status === "active")} />
            </ActionForm>
          </div>
        )}
        {c.status === "draft" && (
          <>
            <details className="mt-5 rounded-md border border-line p-4">
              <summary className="cursor-pointer text-sm font-medium">Start sending</summary>
              <p className="mb-4 mt-3 text-sm text-muted">
                This emails {pending.length === 1 ? "1 real person" : `${pending.length} real people`} from{" "}
                {new Intl.ListFormat("en").format(senders.map((m) => m.email))}, spread over your sending hours. You can pause at any time, but emails already sent
                can&apos;t be undone.
              </p>
              <ActionForm
                action={startCampaign}
                submit={`Yes, email ${pending.length} ${pending.length === 1 ? "lead" : "leads"}`}
                busy="Starting…"
              >
                <input type="hidden" name="id" value={id} />
                <input type="hidden" name="leads" value={pending.length} />
              </ActionForm>
            </details>
            <Link
              href={`/campaigns/${id}/edit`}
              className="mt-4 inline-flex min-h-11 items-center rounded-md border border-line px-4 text-sm font-medium hover:border-muted"
            >
              Edit campaign
            </Link>
          </>
        )}
      </Card>
      {/* Second on a phone, right-hand column on a wide screen. */}
      <div className="min-w-0 lg:col-start-2 lg:row-span-2 lg:row-start-2">
        <Card>
          <div className="mb-4 flex items-center justify-between gap-4">
            <h2 className="text-lg font-semibold">Leads</h2>
            {/* A plain link: this is a file, not a page. */}
            <a href={`/campaigns/${id}/export`} download className="py-2 text-sm font-medium underline underline-offset-2">
              Export CSV
            </a>
          </div>
          <LeadTable leads={rows} />
        </Card>
      </div>
      <div className="min-w-0 space-y-6">
      {pending.length > 0 && (
        <Card>
          <h2 className="mb-4 text-lg font-semibold">Emails not sent yet</h2>
          <EmailPreview
            leads={pending.map((l) => ({ email: l.email, fields: l.fields, mailboxId: l.mailbox_id }))}
            template={{ subject: c.subject, body: c.body }}
            mailboxes={senders.map((m) => ({
              id: m.id,
              email: m.email,
              name: m.from_name,
              postalAddress: m.postal_address,
              unsubscribeText: m.unsubscribe_text,
            }))}
          />
        </Card>
      )}
      {c.status === "draft" && (
        <Card>
          <details>
            <summary className="cursor-pointer text-sm font-medium">Delete campaign</summary>
            <p className="mb-2 mt-3 text-sm text-muted">
              Deletes the campaign and its leads, including any personal lines you typed.
            </p>
            <ActionForm action={deleteDraft} submit="Delete this campaign" busy="Deleting…" look="danger">
              <input type="hidden" name="id" value={id} />
            </ActionForm>
          </details>
        </Card>
      )}
      </div>
    </div>
  );
}
