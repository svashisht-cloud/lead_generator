import "server-only";
import { shownStatus, type SendStatus } from "@/lib/lead-status";
import { localNow, type Queue } from "@/lib/schedule";
import type { createClient } from "@/lib/supabase/server";

type Client = Awaited<ReturnType<typeof createClient>>;

export type MailboxOption = {
  id: string;
  email: string;
  timezone: string;
  dailyCap: number;
  postalAddress: string;
  unsubscribeText: string;
  usedToday: number;
  /** Active campaigns that send before a new one would. */
  ahead: Queue[];
};

export async function loadMailboxes(supabase: Client): Promise<MailboxOption[]> {
  const since = new Date(Date.now() - 48 * 3_600_000).toISOString();
  const [mailboxes, active, recent] = await Promise.all([
    supabase.from("mailboxes").select("*").order("created_at"),
    supabase.from("campaigns").select("*, leads(count)").eq("status", "active").eq("leads.status", "pending").order("started_at"),
    supabase.from("send_history").select("mailbox_id, attempted_at").gte("attempted_at", since),
  ]);
  if (mailboxes.error || active.error || recent.error) throw new Error("Could not load mailboxes");

  return mailboxes.data.map((m) => {
    const today = localNow(m.timezone).date;
    return {
      id: m.id,
      email: m.email,
      timezone: m.timezone,
      dailyCap: m.daily_cap,
      postalAddress: m.postal_address,
      unsubscribeText: m.unsubscribe_text,
      usedToday: recent.data.filter(
        (h) => h.mailbox_id === m.id && localNow(m.timezone, new Date(h.attempted_at)).date === today,
      ).length,
      ahead: active.data
        .filter((c) => c.mailbox_id === m.id)
        .map((c) => ({
          startDate: c.start_date,
          days: c.sending_days,
          startTime: c.start_time,
          endTime: c.end_time,
          dailyLimit: c.daily_limit,
          leads: c.leads[0]?.count ?? 0,
        })),
    };
  });
}

/** Every lead in a campaign. The API returns at most 1,000 rows at a time. */
export async function loadLeads(supabase: Client, campaignId: string) {
  const page = 1000;
  const leads = [];
  const reasons = new Map<string, string>();
  for (let from = 0; ; from += page) {
    const { data, error } = await supabase
      .from("suppressions")
      .select("email, reason")
      .in("reason", ["replied", "unsubscribed"])
      .order("email")
      .range(from, from + page - 1);
    if (error) throw new Error("Could not load replies");
    for (const { email, reason } of data) reasons.set(email, reason);
    if (data.length < page) break;
  }
  for (let from = 0; ; from += page) {
    const { data, error } = await supabase
      .from("leads")
      .select("id, email, fields, status, error, sent_at, claimed_at")
      .eq("campaign_id", campaignId)
      .order("position")
      .range(from, from + page - 1);
    if (error) throw new Error("Could not load leads");
    leads.push(
      ...data.map((l) => {
        const shown = shownStatus(l.status as SendStatus, reasons.get(l.email));
        // A reply settles any doubt about whether the email arrived.
        return { ...l, fields: l.fields as Record<string, string>, shown, error: shown === "replied" ? null : l.error };
      }),
    );
    if (data.length < page) return leads;
  }
}
