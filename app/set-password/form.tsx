"use client";

import { ActionForm } from "@/components/action-form";
import { Field, Input } from "@/components/ui";
import { setPassword } from "./actions";

export function SetPasswordForm({ email }: { email: string }) {
  return (
    <ActionForm action={setPassword} submit="Save password" busy="Saving…">
      {/* Lets password managers save the right username. */}
      <input type="hidden" name="username" autoComplete="username" value={email} readOnly />
      <Field label="New password" hint="At least 12 characters">
        <Input name="password" type="password" autoComplete="new-password" minLength={12} required />
      </Field>
      <Field label="Repeat password">
        <Input name="again" type="password" autoComplete="new-password" minLength={12} required />
      </Field>
    </ActionForm>
  );
}
