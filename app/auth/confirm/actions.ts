"use server";

import { redirect } from "next/navigation";
import type { FormState } from "@/components/action-form";
import { createClient } from "@/lib/supabase/server";

export async function acceptLink(_: FormState, data: FormData): Promise<FormState> {
  const token_hash = String(data.get("token_hash") ?? "");
  const type = data.get("type") === "recovery" ? "recovery" : "invite";
  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({ type, token_hash });
  if (error) return { error: "This link has expired or was already used. Ask for a new one." };
  redirect("/set-password");
}
