"use client";

import dynamic from "next/dynamic";

// Browser only: it starts from unsaved work kept in this browser.
export const EditorLoader = dynamic(() => import("./editor"), {
  ssr: false,
  loading: () => <p className="text-muted">Loading…</p>,
});
