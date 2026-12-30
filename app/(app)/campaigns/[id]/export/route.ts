import Papa from "papaparse";
import { requireUser } from "@/lib/auth";
import { loadLeads, loadSenders } from "@/lib/campaign-data";
import { LEAD_LABELS } from "@/lib/lead-status";

export async function GET(_: Request, { params }: RouteContext<"/campaigns/[id]/export">) {
  const { id } = await params;
  const { supabase } = await requireUser();
  const { data: campaign } = await supabase
    .from("campaigns").select("name, mailboxes(timezone)").eq("id", id).maybeSingle();
  if (!campaign?.mailboxes) return new Response("Campaign not found", { status: 404 });

  const { timezone } = campaign.mailboxes;
  // Swedish dates are written 2026-12-29 09:30, which spreadsheets sort correctly.
  const clock = new Intl.DateTimeFormat("sv", { timeZone: timezone, dateStyle: "short", timeStyle: "short" });
  const [leads, senders] = await Promise.all([loadLeads(supabase, id), loadSenders(supabase, id)]);
  const from = new Map(senders.map((m) => [m.id, m.email]));
  const fields = [...new Set(leads.flatMap((l) => Object.keys(l.fields)))];
  const csv = Papa.unparse(
    {
      fields: ["email", ...fields, "Status", `Time (${timezone})`, "Note", "From"],
      data: leads.map((l) => {
        const at = l.sent_at ?? l.claimed_at;
        return [
          l.email, ...fields.map((f) => l.fields[f] ?? ""),
          LEAD_LABELS[l.shown], at ? clock.format(new Date(at)) : "", l.error ?? "",
          from.get(l.mailbox_id) ?? "",
        ];
      }),
    },
    // Lead data comes from strangers: stop a cell like =HYPERLINK(...) running as a formula.
    { escapeFormulae: true },
  );
  const file = campaign.name.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase() || "campaign";
  // The mark at the start tells Excel the file is UTF-8.
  return new Response(`\uFEFF${csv}`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${file}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
}
