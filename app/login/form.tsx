"use client";

import { ActionForm } from "@/components/action-form";
import { Field, Input } from "@/components/ui";
import { logIn } from "./actions";

export function LoginForm() {
  return (
    <ActionForm action={logIn} submit="Log in" busy="Logging in…">
      {(v) => (
        <>
          <Field label="Email">
            <Input name="email" type="email" autoComplete="username" required defaultValue={v.email} />
          </Field>
          <Field label="Password">
            <Input name="password" type="password" autoComplete="current-password" required />
          </Field>
        </>
      )}
    </ActionForm>
  );
}
