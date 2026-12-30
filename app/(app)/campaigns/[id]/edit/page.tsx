import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { loadLeads, loadMailboxes } from "@/lib/campaign-data";
import { EditorLoader } from "../../editor-loader";

export const metadata: Metadata = { title: "Edit campaign" };
export const maxDuration = 60;

export default async function EditCampaignPage({ params }: PageProps<"/campaigns/[id]/edit">) {
  const { id } = await params;
  const { supabase, userId } = await requireUser();
  const { data: c } = await supabase.from("campaigns").select("*").eq("id", id).maybeSingle();
  if (!c) notFound();
  if (c.status !== "draft") redirect(`/campaigns/${id}`);
  const [mailboxes, leads] = await Promise.all([loadMailboxes(supabase), loadLeads(supabase, id)]);
  const names = [...new Set(leads.flatMap((l) => Object.keys(l.fields)))];

  return (
    <EditorLoader
      userId={userId}
      mailboxes={mailboxes}
      campaignId={id}
      saved={{
        name: c.name,
        mailboxIds: [...new Set(leads.map((l) => l.mailbox_id))],
        source: "this draft",
        table: { headers: ["email", ...names], rows: leads.map((l) => [l.email, ...names.map((n) => l.fields[n] ?? "")]) },
        columns: ["email", ...names],
        template: { subject: c.subject, body: c.body },
        options: {
          personalLine: c.personal_line,
          skipSharedInboxes: c.skip_shared_inboxes,
          onePerCompany: c.one_per_company,
        },
        schedule: {
          startDate: c.start_date,
          days: c.sending_days,
          startTime: c.start_time.slice(0, 5),
          endTime: c.end_time.slice(0, 5),
          dailyLimit: c.daily_limit,
        },
      }}
    />
  );
}
