"use client";

import { useRef, useState } from "react";
import { MarkReplied } from "@/app/(app)/campaigns/mark-replied";
import { LEAD_LABELS, type LeadStatus } from "@/lib/lead-status";
import { Button } from "./ui";

export type LeadRow = {
  id: string;
  email: string;
  name: string;
  company: string;
  status: LeadStatus;
  /** Already formatted in the mailbox's timezone. */
  when: string;
  note: string;
  /** The sending mailbox. Only set when the campaign uses more than one. */
  from?: string;
};

const STYLE: Record<LeadStatus, string> = {
  replied: "bg-accent text-accent-ink",
  sent: "bg-ok-soft text-ok",
  pending: "border border-line text-muted",
  sending: "border border-accent text-accent",
  failed: "bg-danger-soft text-danger",
  unknown: "bg-danger-soft text-danger",
  unsubscribed: "border border-line text-muted",
  skipped: "border border-line text-muted",
};
const ORDER = Object.keys(LEAD_LABELS) as LeadStatus[];
const PAGE = 25;

export function LeadTable({ leads }: { leads: LeadRow[] }) {
  const [filter, setFilter] = useState<LeadStatus | "all">("all");
  const [page, setPage] = useState(0);
  const top = useRef<HTMLDivElement>(null);
  const counts = new Map<LeadStatus, number>();
  for (const { status } of leads) counts.set(status, (counts.get(status) ?? 0) + 1);
  const rows = filter === "all" ? leads : leads.filter((l) => l.status === filter);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const at = Math.min(page, pages - 1);
  const from = at * PAGE;

  const choose = (to: LeadStatus | "all") => {
    setFilter(to);
    setPage(0);
  };
  const turn = (to: number) => {
    setPage(to);
    top.current?.scrollIntoView({ block: "nearest" });
  };

  return (
    <>
      <div ref={top} role="group" aria-label="Filter by status" className="scroll-mt-4 mb-4 flex flex-wrap gap-2">
        {(["all", ...ORDER.filter((s) => counts.has(s))] as const).map((id) => (
          <button
            key={id}
            type="button"
            aria-pressed={filter === id}
            onClick={() => choose(id)}
            className="min-h-10 rounded-md border border-line px-3 text-sm hover:border-muted aria-pressed:border-accent aria-pressed:bg-accent aria-pressed:text-accent-ink"
          >
            {id === "all" ? "All" : LEAD_LABELS[id]} <span className="tabular-nums">{id === "all" ? leads.length : counts.get(id)}</span>
          </button>
        ))}
      </div>
      <table className="w-full table-fixed text-left text-sm">
        <thead className="border-b border-line text-muted">
          <tr>
            <th scope="col" className="py-2 pr-3 font-medium">Lead</th>
            <th scope="col" className="hidden w-1/4 py-2 pr-3 font-medium sm:table-cell">Company</th>
            <th scope="col" className="w-32 py-2 font-medium sm:w-36">Status</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.slice(from, from + PAGE).map((lead) => (
            <tr key={lead.id} className="align-top">
              <td className="py-3 pr-3">
                <span className="block break-words font-medium">{lead.email}</span>
                <span className="block break-words text-muted">
                  {lead.name}
                  {lead.company && <span className="sm:hidden">{lead.name && " · "}{lead.company}</span>}
                </span>
                {lead.from && <span className="block break-words text-muted">From {lead.from}</span>}
                {lead.note && <span className="mt-1 block break-words text-muted">{lead.note}</span>}
              </td>
              <td className="hidden break-words py-3 pr-3 sm:table-cell">{lead.company}</td>
              <td className="py-3">
                <span className={`inline-block whitespace-nowrap rounded px-2 py-0.5 text-xs font-medium ${STYLE[lead.status]}`}>
                  {LEAD_LABELS[lead.status]}
                </span>
                {lead.when && <span className="mt-1 block text-xs text-muted">{lead.when}</span>}
                {(lead.status === "sent" || lead.status === "unknown") && (
                  <MarkReplied leadId={lead.id} email={lead.email} />
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {pages > 1 && (
        <nav aria-label="Lead pages" className="mt-4 flex items-center gap-2">
          <Button type="button" look="secondary" disabled={at === 0} onClick={() => turn(at - 1)}>
            Previous
          </Button>
          <span className="flex-1 text-center text-sm tabular-nums" aria-live="polite">
            {from + 1}–{Math.min(from + PAGE, rows.length)} of {rows.length}
          </span>
          <Button type="button" look="secondary" disabled={at === pages - 1} onClick={() => turn(at + 1)}>
            Next
          </Button>
        </nav>
      )}
    </>
  );
}
