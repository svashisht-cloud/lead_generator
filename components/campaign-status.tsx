const STATUS: Record<string, { label: string; style: string }> = {
  draft: { label: "Created, not started", style: "border border-line text-muted" },
  active: { label: "Sending", style: "bg-ok-soft text-ok" },
  paused: { label: "Paused", style: "bg-danger-soft text-danger" },
  done: { label: "Finished", style: "border border-line text-muted" },
};

export function CampaignStatus({ status }: { status: string }) {
  const { label, style } = STATUS[status] ?? STATUS.draft;
  return <span className={`inline-block whitespace-nowrap rounded px-2 py-0.5 text-xs font-medium ${style}`}>{label}</span>;
}
