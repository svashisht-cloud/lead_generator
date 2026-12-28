"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import type { Draft } from "./editor";

const subscribe = (onChange: () => void) => {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
};

/** A new campaign that was begun in this browser but never created. */
export function Unfinished({ userId }: { userId: string }) {
  const key = `draft:${userId}:new`;
  const stored = useSyncExternalStore(subscribe, () => localStorage.getItem(key), () => null);
  let draft: Draft | null = null;
  try {
    draft = JSON.parse(stored ?? "null");
  } catch {
    // Unreadable, so there is nothing to continue.
  }
  if (!draft || (!draft.name.trim() && !draft.table.rows.length)) return null;

  return (
    <section className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-dashed border-muted p-5 sm:px-6">
      <div className="min-w-0 flex-1 basis-56">
        <p className="truncate font-medium">{draft.name.trim() || "Untitled campaign"}</p>
        <p className="text-sm text-muted">Not created yet. Only saved in this browser.</p>
      </div>
      <Link
        href="/campaigns/new"
        className="flex min-h-11 items-center rounded-md border border-line bg-card px-4 text-sm font-medium hover:border-muted"
      >
        Continue
      </Link>
      <button
        type="button"
        onClick={() => {
          localStorage.removeItem(key);
          window.dispatchEvent(new StorageEvent("storage", { key }));
        }}
        className="min-h-11 text-sm font-medium text-danger hover:underline"
      >
        Discard
      </button>
    </section>
  );
}
