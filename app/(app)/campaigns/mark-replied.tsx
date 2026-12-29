"use client";

import { useActionState, useState } from "react";
import { markReplied } from "./actions";

const link = "min-h-10 text-xs font-medium underline underline-offset-2 disabled:opacity-60";

/** Two taps, because it can't be undone from the app. */
export function MarkReplied({ leadId, email }: { leadId: string; email: string }) {
  const [asking, setAsking] = useState(false);
  const [state, action, pending] = useActionState(markReplied, {});
  if (!asking)
    return (
      <button type="button" className={link} aria-label={`Mark ${email} as replied`} onClick={() => setAsking(true)}>
        Mark as replied
      </button>
    );
  return (
    <form action={action} className="flex flex-wrap gap-x-3">
      <input type="hidden" name="lead" value={leadId} />
      <button className={link} disabled={pending}>{pending ? "Saving…" : "Yes, replied"}</button>
      <button type="button" className={`${link} text-muted`} disabled={pending} onClick={() => setAsking(false)}>
        Cancel
      </button>
      {state.error && <span role="alert" className="text-xs text-danger">{state.error}</span>}
    </form>
  );
}
