export type SendStatus = "pending" | "sending" | "sent" | "failed" | "unknown" | "skipped";
/** What a lead is shown as. A reply or an opt-out says more than "Sent". */
export type LeadStatus = SendStatus | "replied" | "unsubscribed";

export const LEAD_LABELS: Record<LeadStatus, string> = {
  replied: "Replied",
  sent: "Sent",
  pending: "Not sent yet",
  sending: "Sending",
  failed: "Failed",
  unknown: "Check by hand",
  unsubscribed: "Unsubscribed",
  skipped: "Skipped",
};

/** `reason` is why the address is on the suppression list, if it is. */
export function shownStatus(status: SendStatus, reason: string | undefined): LeadStatus {
  const emailed = status === "sent" || status === "unknown";
  return emailed && (reason === "replied" || reason === "unsubscribed") ? reason : status;
}
