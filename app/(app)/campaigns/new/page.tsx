import type { Metadata } from "next";
import Link from "next/link";
import { Card } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { loadMailboxes } from "@/lib/campaign-data";
import { EditorLoader } from "../editor-loader";

export const metadata: Metadata = { title: "New campaign" };
// Covers importing a sheet and sending a test.
export const maxDuration = 60;

export default async function NewCampaignPage() {
  const { supabase, userId } = await requireUser();
  const mailboxes = await loadMailboxes(supabase);
  if (!mailboxes.length) {
    return (
      <Card>
        <h1 className="text-lg font-semibold">Connect a mailbox first</h1>
        <p className="mt-1 text-muted">
          Campaigns are sent from your own mailbox. <Link href="/mailbox" className="text-ink underline">Connect it</Link>,
          then come back.
        </p>
      </Card>
    );
  }
  return <EditorLoader userId={userId} mailboxes={mailboxes} />;
}
