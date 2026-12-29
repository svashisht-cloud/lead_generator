"use client";

import { useState, useTransition } from "react";
import { sendPreview } from "@/app/(app)/campaigns/actions";
import { renderEmail, type Lead, type Template } from "@/lib/campaign";
import { Button, Notice } from "./ui";

/** Steps through every email exactly as it will be sent. */
export function EmailPreview({
  leads,
  template,
  mailbox,
}: {
  leads: Lead[];
  template: Template;
  mailbox: { id: string; email: string; postalAddress: string; unsubscribeText: string };
}) {
  const [index, setIndex] = useState(0);
  const [result, setResult] = useState<{ ok?: string; error?: string }>({});
  const [pending, startTransition] = useTransition();
  const at = Math.min(index, leads.length - 1);
  const lead = leads[at];
  if (!lead) return null;

  let mail: ReturnType<typeof renderEmail>;
  try {
    mail = renderEmail(template, lead, {
      postalAddress: mailbox.postalAddress,
      unsubscribeText: mailbox.unsubscribeText,
      unsubscribeUrl: "(each lead gets their own link)",
    });
  } catch {
    return <Notice kind="error">This email has a blank in it.</Notice>;
  }
  const go = (to: number) => {
    setIndex(to);
    setResult({});
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <Button type="button" look="secondary" disabled={at === 0} onClick={() => go(at - 1)}>
          Previous
        </Button>
        <span className="flex-1 text-center text-sm tabular-nums" aria-live="polite">
          {at + 1} of {leads.length}
        </span>
        <Button type="button" look="secondary" disabled={at === leads.length - 1} onClick={() => go(at + 1)}>
          Next
        </Button>
      </div>
      <article aria-label="Email preview" className="rounded-md border border-line p-4">
        <p className="break-all text-sm text-muted">To: {lead.email}</p>
        <p className="mt-1 break-words font-semibold">{mail.subject}</p>
        <p className="mt-4 whitespace-pre-wrap break-words">{mail.text}</p>
      </article>
      {result.error && <Notice kind="error">{result.error}</Notice>}
      {result.ok && <Notice kind="ok">{result.ok}</Notice>}
      <Button
        type="button"
        look="secondary"
        disabled={pending}
        onClick={() => startTransition(async () => setResult(await sendPreview(mailbox.id, template, lead)))}
      >
        {pending ? "Sending…" : "Send this one to myself"}
      </Button>
      <p className="text-sm text-muted">
        Goes to {mailbox.email}, not to the lead. The unsubscribe link in it is only a sample.
      </p>
    </div>
  );
}
