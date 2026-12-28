"use server";

import { redirect } from "next/navigation";
import type { FormState } from "@/components/action-form";
import { createClient } from "@/lib/supabase/server";

export async function logIn(_: FormState, data: FormData): Promise<FormState> {
  const email = String(data.get("email") ?? "").trim();
  const password = String(data.get("password") ?? "");
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) {
    return {
      error:
        error.status === 429
          ? "Too many attempts. Wait a few minutes and try again."
          : error.code === "invalid_credentials"
            ? "That email and password don't match."
            : "Couldn't log in. Try again in a moment.",
      values: { email },
    };
  }
  redirect("/mailbox");
}

export async function logOut() {
  const supabase = await createClient();
  await supabase.auth.signOut({ scope: "local" });
  redirect("/login");
}
