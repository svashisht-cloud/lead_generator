import type { Metadata } from "next";
import { Narrow, Notice } from "@/components/ui";
import { ConfirmForm } from "./form";

export const metadata: Metadata = { title: "Set up your account" };

// Opening the link does nothing by itself. Chat apps and mail scanners open links to
// preview them, and that would use up the one-time token.
export default async function ConfirmPage({ searchParams }: PageProps<"/auth/confirm">) {
  const { token_hash, type } = await searchParams;
  const reset = type === "recovery";
  return (
    <Narrow title={reset ? "Reset your password" : "Set up your account"}>
      {typeof token_hash === "string" && token_hash ? (
        <>
          <p className="mb-6 text-muted">Next, you&apos;ll choose a password.</p>
          <ConfirmForm tokenHash={token_hash} type={reset ? "recovery" : "invite"} />
        </>
      ) : (
        <Notice kind="error">This link is incomplete. Copy the whole link and try again.</Notice>
      )}
    </Narrow>
  );
}
