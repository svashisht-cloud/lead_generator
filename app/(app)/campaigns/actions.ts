"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { FormState } from "@/components/action-form";
import { requireUser } from "@/lib/auth";
import {
  checkLeads, MAX_LEADS, mailboxFor, normaliseEmail, renderEmail, templateProblems,
  type Lead, type Options, type Taken, type Template,
} from "@/lib/campaign";
import { loadSenders } from "@/lib/campaign-data";
import { fetchSheet } from "@/lib/google-sheet";
import type { Schedule } from "@/lib/schedule";
import { sendToSelf } from "@/lib/send-to-self";
import { createAdminClient } from "@/lib/supabase/admin";

export type CampaignInput = {
  name: string;
  /** Leads are shared evenly between these. */
  mailboxIds: string[];
  template: Template;
  options: Options;
  schedule: Schedule;
  leads: Lead[];
};

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const str = (value: unknown) => (typeof value === "string" ? value : "");

// Server actions can be called with anything, so arguments are rebuilt, never trusted.
function cleanLead(value: unknown): Lead {
  const lead = (value ?? {}) as Partial<Lead>;
  return {
    email: normaliseEmail(str(lead.email)),
    fields: Object.fromEntries(
      Object.entries(lead.fields ?? {}).map(([key, v]) => [str(key).slice(0, 100), str(v).trim()]),
    ),
  };
}
const cleanTemplate = (t?: Partial<Template>): Template => ({ subject: str(t?.subject).trim(), body: str(t?.body) });

export async function importSheet(link: string) {
  await requireUser();
  return fetchSheet(str(link));
}

export async function findTaken(emails: string[], campaignId?: string): Promise<[string, Taken][] | null> {
  const { supabase } = await requireUser();
  if (!Array.isArray(emails) || emails.length > MAX_LEADS) return null;
  const { data, error } = await supabase.rpc("check_addresses", {
    p_emails: emails.map((e) => normaliseEmail(str(e))),
    p_campaign: campaignId && UUID.test(campaignId) ? campaignId : undefined,
  });
  return error ? null : data.map((r) => [r.email, r.reason as Taken]);
}

export async function saveCampaign(input: CampaignInput, campaignId?: string): Promise<{ id?: string; error?: string }> {
  const { supabase } = await requireUser();
  const template = cleanTemplate(input?.template);
  const schedule = input?.schedule;
  const options: Options = {
    personalLine: input?.options?.personalLine === true,
    skipSharedInboxes: input?.options?.skipSharedInboxes === true,
    onePerCompany: input?.options?.onePerCompany === true,
  };
  const limit = schedule?.dailyLimit ?? null;

  if (!str(input?.name).trim()) return { error: "Give the campaign a name." };
  const mailboxIds = Array.isArray(input.mailboxIds) ? [...new Set(input.mailboxIds)] : [];
  if (!mailboxIds.length || !mailboxIds.every((id) => UUID.test(str(id)))) return { error: "Choose a mailbox to send from." };
  if (campaignId !== undefined && !UUID.test(str(campaignId))) return { error: "That campaign wasn't found." };
  if (!Array.isArray(input.leads) || input.leads.length < 1 || input.leads.length > MAX_LEADS)
    return { error: `A campaign needs between 1 and ${MAX_LEADS} leads.` };
  if (Number.isNaN(Date.parse(str(schedule?.startDate)))) return { error: "Choose a start date." };
  if (!Array.isArray(schedule.days) || !schedule.days.length) return { error: "Choose at least one sending day." };
  if (!TIME.test(str(schedule.startTime)) || !TIME.test(str(schedule.endTime)) || schedule.startTime >= schedule.endTime)
    return { error: "The end time must be after the start time." };
  if (limit !== null && (!Number.isInteger(limit) || limit < 1 || limit > 100))
    return { error: "The campaign's daily limit must be between 1 and 100." };

  // The same checks the browser ran, against the database as it is now.
  const leads = input.leads.map(cleanLead);
  const columns = [...new Set(["email", ...leads.flatMap((l) => Object.keys(l.fields))])];
  const [problem] = templateProblems(template, columns, options);
  if (problem) return { error: problem };
  const taken = await findTaken(leads.map((l) => l.email), campaignId);
  if (!taken) return { error: "Couldn't check the addresses. Try again." };
  const bad = checkLeads(leads, template, options, new Map(taken)).filter((l) => l.problem);
  if (bad.length)
    return { error: `${bad.length} of these leads can't be used any more. Go back to Check leads and look again.` };

  const { data, error } = await supabase.rpc("save_draft", {
    p_campaign: {
      name: input.name.trim(),
      mailbox_id: mailboxIds[0],
      subject: template.subject,
      body: template.body,
      start_date: schedule.startDate,
      sending_days: schedule.days,
      start_time: schedule.startTime,
      end_time: schedule.endTime,
      personal_line: options.personalLine,
      skip_shared_inboxes: options.skipSharedInboxes,
      one_per_company: options.onePerCompany,
      daily_limit: limit,
    },
    p_leads: leads.map((lead, i) => ({ ...lead, mailbox_id: mailboxFor(i, mailboxIds) })),
    p_id: campaignId,
  });
  if (error) return { error: "Couldn't save the campaign. Go back to Check leads, then try again." };
  revalidatePath("/campaigns", "layout");
  return { id: data };
}

/** Sends a previewed email to the user's own mailbox, never to the lead. */
export async function sendPreview(mailboxId: string, template: Template, lead: Lead) {
  const { supabase } = await requireUser();
  const { data: mailbox } = await supabase.from("mailboxes").select("*").eq("id", str(mailboxId)).maybeSingle();
  if (!mailbox) return { error: "That mailbox wasn't found. Reload the page." };
  const host = (await headers()).get("host");
  let mail;
  try {
    mail = renderEmail(
      cleanTemplate(template),
      cleanLead(lead),
      { name: mailbox.from_name, postalAddress: mailbox.postal_address, unsubscribeText: mailbox.unsubscribe_text },
      `https://${host}/u/sample`,
    );
  } catch {
    return { error: "This email has a blank in it. Fix it first." };
  }
  return sendToSelf(mailbox, mail);
}

/** `leads` is the count shown on the button. If it has changed, nothing starts. */
export async function startCampaign(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser();
  const id = str(data.get("id"));
  const senders = UUID.test(id) ? await loadSenders(supabase, id) : [];
  if (!senders.length) return { error: "That campaign wasn't found. Reload the page." };
  const { data: secrets } = await createAdminClient()
    .from("mailbox_secrets").select("mailbox_id").in("mailbox_id", senders.map((m) => m.id));
  for (const m of senders) {
    if (!secrets?.some((s) => s.mailbox_id === m.id))
      return { error: `${m.email} is disconnected. Enter its password on the Mailbox page first.` };
    if (m.paused) return { error: `${m.email} is paused. Resume it on the Mailbox page first.` };
    if (/to be added/i.test(m.postal_address))
      return { error: `Add your real postal address for ${m.email} on the Mailbox page first. It's in every email.` };
  }

  const { error } = await supabase.rpc("start_campaign", {
    p_campaign: id,
    p_expected: Number(data.get("leads")) || 0,
  });
  if (error) return { error: "It wasn't started, because something changed. Reload the page and check the lead count." };
  revalidatePath("/campaigns", "layout");
  redirect(`/campaigns/${id}`);
}

export async function setCampaignPaused(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser();
  const pause = data.get("pause") === "true";
  const { data: changed, error } = await supabase
    .from("campaigns")
    .update({ status: pause ? "paused" : "active" })
    .eq("id", str(data.get("id")))
    .eq("status", pause ? "active" : "paused")
    .select("id");
  if (error || !changed.length) return { error: "That didn't work. Reload the page and try again." };
  revalidatePath("/campaigns", "layout");
  return {};
}

/** Puts the lead on the suppression list, which is also what marks them as replied. */
export async function markReplied(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser();
  const { data: lead } = await supabase
    .from("leads").select("email").eq("id", str(data.get("lead"))).in("status", ["sent", "unknown"]).maybeSingle();
  if (!lead) return { error: "Reload the page and try again." };
  const { error } = await supabase
    .from("suppressions").upsert({ email: lead.email, reason: "replied" }, { ignoreDuplicates: true });
  if (error) return { error: "Couldn't save. Try again." };
  revalidatePath("/", "layout");
  return {};
}

export async function deleteDraft(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser();
  const { data: gone, error } = await supabase
    .from("campaigns").delete().eq("id", str(data.get("id"))).eq("status", "draft").select("id");
  if (error || !gone.length) return { error: "Couldn't delete it. Reload the page and try again." };
  revalidatePath("/campaigns");
  redirect("/campaigns");
}
