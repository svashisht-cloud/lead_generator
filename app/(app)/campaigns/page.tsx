import type { Metadata } from "next";
import Link from "next/link";
import { CampaignStatus } from "@/components/campaign-status";
import { Card } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { Unfinished } from "./unfinished";

export const metadata: Metadata = { title: "Campaigns" };

export default async function CampaignsPage() {
  const { supabase, userId } = await requireUser();
  const { data: campaigns, error } = await supabase
    .from("campaigns")
    .select("id, name, status, leads(count)")
    .order("created_at", { ascending: false });
  if (error) throw new Error("Could not load campaigns");

  return (
    <>
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight">Campaigns</h1>
        <Link
          href="/campaigns/new"
          className="flex min-h-11 items-center rounded-md bg-accent px-4 text-sm font-medium text-accent-ink hover:opacity-90"
        >
          New campaign
        </Link>
      </div>
      <Unfinished userId={userId} />
      <Card>
        {campaigns.length === 0 ? (
          <p className="text-muted">No campaigns created yet.</p>
        ) : (
          <ul className="-my-3 divide-y divide-line">
            {campaigns.map((c) => (
              <li key={c.id}>
                <Link href={`/campaigns/${c.id}`} className="group flex items-center justify-between gap-4 py-4">
                  <span className="min-w-0">
                    <span className="block truncate font-medium group-hover:underline">{c.name}</span>
                    <span className="text-sm text-muted">
                      {c.leads[0]?.count ?? 0} {c.leads[0]?.count === 1 ? "lead" : "leads"}
                    </span>
                  </span>
                  <CampaignStatus status={c.status} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
