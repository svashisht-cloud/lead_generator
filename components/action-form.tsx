"use client";

import { useActionState, type ReactNode } from "react";
import { Button, Notice } from "./ui";

export type FormState = { ok?: string; error?: string; values?: Record<string, string> };

/**
 * A form that shows its action's result. Fields are given as a function of the values
 * the action hands back, because React clears a form after it is submitted.
 */
export function ActionForm({
  action,
  submit,
  busy,
  look,
  children,
}: {
  action: (state: FormState, data: FormData) => Promise<FormState>;
  submit: string;
  busy: string;
  look?: "primary" | "secondary" | "danger";
  children?: ReactNode | ((values: Record<string, string>) => ReactNode);
}) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="space-y-4">
      {typeof children === "function" ? children(state.values ?? {}) : children}
      {state.error && <Notice kind="error">{state.error}</Notice>}
      {state.ok && <Notice kind="ok">{state.ok}</Notice>}
      <Button type="submit" look={look} disabled={pending}>
        {pending ? busy : submit}
      </Button>
    </form>
  );
}
