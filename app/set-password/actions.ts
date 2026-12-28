"use server";

import { redirect } from "next/navigation";
import type { FormState } from "@/components/action-form";
import { requireUser } from "@/lib/auth";

export async function setPassword(_: FormState, data: FormData): Promise<FormState> {
  const { supabase } = await requireUser();
  const password = String(data.get("password") ?? "");
  if (password.length < 12) return { error: "Use at least 12 characters." };
  if (password !== data.get("again")) return { error: "The two passwords don't match." };
  const { error } = await supabase.auth.updateUser({ password });
  if (error) {
    return {
      error:
        error.code === "same_password"
          ? "That's already your password. Choose a different one."
          : error.code === "weak_password"
            ? "That password is too easy to guess. Choose a stronger one."
            : "Couldn't save your password. Ask for a new link and try again.",
    };
  }
  // Someone resetting a password may have lost control of the old one.
  await supabase.auth.signOut({ scope: "others" });
  redirect("/mailbox");
}
