import type { Metadata } from "next";
import Link from "next/link";
import { Button, Card, Input } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { AddForm } from "./add-form";

export const metadata: Metadata = { title: "Suppression list" };

const PAGE = 50;
const REASONS: Record<string, string> = { unsubscribed: "Unsubscribed", replied: "Replied", manual: "Added by you" };
const one = (value: string | string[] | undefined) => (typeof value === "string" ? value : "");

export default async function SuppressionsPage({ searchParams }: PageProps<"/suppressions">) {
  const params = await searchParams;
  const search = one(params.q).trim().toLowerCase();
  const page = Math.max(1, Math.min(100_000, Math.trunc(Number(one(params.page))) || 1));
  const { supabase } = await requireUser();

  let query = supabase.from("suppressions").select("email, reason, created_at", { count: "exact" });
  if (search) query = query.ilike("email", `%${search.replace(/[\\%_]/g, "\\$&")}%`);
  const from = (page - 1) * PAGE;
  const { data, count, error } = await query
    .order("created_at", { ascending: false }).order("email").range(from, from + PAGE - 1);
  // Asking for a page past the end is an error to the API, but not to a person.
  if (error && error.code !== "PGRST103") throw new Error("Could not load the suppression list");
  const rows = data ?? [];
  const total = count ?? 0;
  const date = new Intl.DateTimeFormat("en", { dateStyle: "medium" });
  const href = (to: number) => `/suppressions?${new URLSearchParams({ ...(search && { q: search }), page: String(to) })}`;
  const turn = "flex min-h-11 items-center rounded-md border border-line px-4 text-sm font-medium hover:border-muted";

  return (
    <>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Suppression list</h1>
        <p className="mt-1 text-muted">
          You never email these people. Anyone who unsubscribes, or who you mark as replied, is added for you.
        </p>
      </div>
      <Card>
        <AddForm />
      </Card>
      <Card>
        <form className="mb-4 flex gap-2">
          <Input type="search" name="q" defaultValue={search} placeholder="Search emails" aria-label="Search emails" />
          <Button type="submit" look="secondary">Search</Button>
        </form>
        {rows.length === 0 ? (
          <p className="text-muted">
            {page > 1 ? <Link href={href(1)} className="underline">Back to the first page</Link>
              : search ? "No matches." : "Nobody is on the list yet."}
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((r) => (
              <li key={r.email} className="flex items-baseline justify-between gap-4 py-3 text-sm">
                <span className="min-w-0 break-words font-medium">{r.email}</span>
                <span className="shrink-0 text-right text-muted">
                  <span className="block">{REASONS[r.reason] ?? r.reason}</span>
                  <span className="block text-xs">{date.format(new Date(r.created_at))}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
        {rows.length > 0 && total > PAGE && (
          <nav aria-label="List pages" className="mt-4 flex items-center gap-2">
            {page > 1 && <Link href={href(page - 1)} className={turn}>Previous</Link>}
            <span className="flex-1 text-center text-sm tabular-nums">
              {from + 1}–{from + rows.length} of {total}
            </span>
            {from + rows.length < total && <Link href={href(page + 1)} className={turn}>Next</Link>}
          </nav>
        )}
      </Card>
    </>
  );
}
