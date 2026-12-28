import type { Metadata } from "next";
import { Narrow, Notice } from "@/components/ui";
import { findSender } from "@/lib/unsubscribe";
import { UnsubscribeForm } from "./form";

export const metadata: Metadata = { title: { absolute: "Unsubscribe" } };

export default async function UnsubscribePage({ params }: PageProps<"/u/[token]">) {
  const { token } = await params;
  const sender = await findSender(token);
  return (
    <Narrow title="Unsubscribe">
      {sender ? (
        <>
          <p className="mb-6 break-words text-muted">
            Stop all emails from {sender.from_name} ({sender.email})?
          </p>
          <UnsubscribeForm token={token} />
        </>
      ) : token === "sample" ? (
        <Notice kind="ok">This is a sample link from a test email. Real emails have a working one.</Notice>
      ) : (
        <Notice kind="error">This link isn&apos;t valid. Reply to the email and ask to be removed.</Notice>
      )}
    </Narrow>
  );
}
