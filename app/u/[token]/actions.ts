"use server";

import type { FormState } from "@/components/action-form";
import { unsubscribe } from "@/lib/unsubscribe";

export async function confirmUnsubscribe(_: FormState, data: FormData): Promise<FormState> {
  try {
    return (await unsubscribe(String(data.get("token") ?? ""))) === "done"
      ? { ok: "You're unsubscribed. You won't get any more emails from this sender." }
      : { error: "This link isn't valid. Reply to the email and ask to be removed." };
  } catch {
    return { error: "Something went wrong. Try again in a minute." };
  }
}
