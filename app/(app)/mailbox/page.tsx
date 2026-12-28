import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Card, Notice } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { ConnectForm, DisconnectForm, PasswordForm, PauseForm, SettingsForm, TestForm } from "./forms";

export const metadata: Metadata = { title: "Mailbox" };

// Covers the server actions on this page, which wait on the mail server.
export const maxDuration = 60;

const More = ({ title, open, children }: { title: string; open?: boolean; children: ReactNode }) => (
  <details open={open} className="border-t border-line">
    <summary className="cursor-pointer py-3 text-sm font-medium">{title}</summary>
    <div className="pb-5 pt-1">{children}</div>
  </details>
);

export default async function MailboxPage() {
  const { supabase, userId } = await requireUser();
  const { data: mailboxes, error } = await supabase
    .from("mailboxes")
    .select("*")
    .eq("user_id", userId)
    .order("created_at");
  if (error) throw new Error("Could not load mailboxes");

  // Only whether a password exists, never the value.
  const { data: secrets } = await createAdminClient()
    .from("mailbox_secrets")
    .select("mailbox_id")
    .in("mailbox_id", mailboxes.map((m) => m.id));
  const connected = new Set(secrets?.map((s) => s.mailbox_id));
  const timezones = Intl.supportedValuesOf("timeZone");

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Mailbox</h1>
      {mailboxes.map((m) => {
        const ready = connected.has(m.id);
        return (
          <Card key={m.id}>
            <h2 className="break-all text-lg font-semibold">{m.email}</h2>
            <p className="mb-4 mt-1 text-sm text-muted">
              {!ready ? "Disconnected" : m.paused ? "Paused" : "Connected"} · up to {m.daily_cap} emails a day ·{" "}
              {m.timezone}
            </p>
            <div className="mb-5 space-y-4">
              {m.last_error && <Notice kind="error">{m.last_error}</Notice>}
              {ready && (
                <div className="flex flex-wrap gap-3">
                  <TestForm id={m.id} />
                  <PauseForm id={m.id} paused={m.paused} />
                </div>
              )}
            </div>
            <More title="Settings">
              <SettingsForm id={m.id} saved={m} timezones={timezones} />
            </More>
            <More title={ready ? "Change password" : "Enter password to reconnect"} open={!ready}>
              <PasswordForm id={m.id} />
            </More>
            {ready && (
              <More title="Disconnect">
                <p className="mb-2 text-sm text-muted">
                  Sending stops until you enter the password again. Your history and settings stay.
                </p>
                <DisconnectForm id={m.id} />
              </More>
            )}
          </Card>
        );
      })}
      <Card>
        {mailboxes.length === 0 ? (
          <>
            <h2 className="text-lg font-semibold">Connect your mailbox</h2>
            <p className="mb-5 mt-1 text-sm text-muted">
              Works with GoDaddy Professional Email. The login is checked before anything is saved.
            </p>
            <ConnectForm timezones={timezones} />
          </>
        ) : (
          <details>
            <summary className="cursor-pointer text-sm font-medium">Connect another mailbox</summary>
            <div className="pt-5">
              <ConnectForm timezones={timezones} />
            </div>
          </details>
        )}
      </Card>
    </>
  );
}
