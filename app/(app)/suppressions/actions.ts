"use server";

import { revalidatePath } from "next/cache";
import type { FormState } from "@/components/action-form";
import { requireUser } from "@/lib/auth";
import { isEmail, normaliseEmail } from "@/lib/campaign";

const MAX = 2000;

export async function addSuppressions(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser();
  const typed = String(data.get("emails") ?? "");
  const values = { emails: typed };
  const emails = [...new Set(typed.split(/[\s,;<>"]+/).map(normaliseEmail).filter((e) => e.includes("@")))];
  if (!emails.length) return { error: "Enter at least one email address.", values };
  if (emails.length > MAX) return { error: `Add up to ${MAX} at a time.`, values };
  const bad = emails.find((e) => !isEmail(e));
  if (bad) return { error: `“${bad.slice(0, 100)}” isn't a valid email address. Nothing was added.`, values };

  const { data: added, error } = await supabase
    .from("suppressions")
    .upsert(emails.map((email) => ({ email, reason: "manual" })), { ignoreDuplicates: true })
    .select("email");
  if (error) return { error: "Couldn't add them. Try again.", values };
  revalidatePath("/", "layout");
  const already = emails.length - added.length;
  return { ok: `${added.length} added.${already ? ` ${already} already on the list.` : ""}` };
}
