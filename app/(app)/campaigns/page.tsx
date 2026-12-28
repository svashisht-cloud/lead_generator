import type { Metadata } from "next";
import Link from "next/link";
import { Card } from "@/components/ui";
import { requireUser } from "@/lib/auth";

export const metadata: Metadata = { title: "Campaigns" };

export default async function CampaignsPage() {
  const { supabase } = await requireUser();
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
      <Card>
        {campaigns.length === 0 ? (
          <p className="text-muted">No campaigns yet. Start one from a spreadsheet of leads.</p>
        ) : (
          <ul className="-my-3 divide-y divide-line">
            {campaigns.map((c) => (
              <li key={c.id}>
                <Link href={`/campaigns/${c.id}`} className="flex items-baseline justify-between gap-4 py-4 hover:underline">
                  <span className="min-w-0 truncate font-medium">{c.name}</span>
                  <span className="whitespace-nowrap text-sm capitalize text-muted">
                    {c.status} · {c.leads[0]?.count ?? 0}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
