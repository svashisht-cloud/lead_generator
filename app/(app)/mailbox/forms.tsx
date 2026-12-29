"use client";

import { useSyncExternalStore } from "react";
import { ActionForm } from "@/components/action-form";
import { Field, Input, Select, Textarea } from "@/components/ui";
import { DEFAULT_UNSUBSCRIBE_TEXT } from "@/lib/campaign";
import * as actions from "./actions";

type Settings = { from_name: string; postal_address: string; unsubscribe_text: string; timezone: string; daily_cap: number };

const noChanges = () => () => {};
const browserTimezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

function SettingsFields({
  values,
  saved,
  timezones,
}: {
  values: Record<string, string>;
  saved?: Settings;
  timezones: string[];
}) {
  const detected = useSyncExternalStore(noChanges, browserTimezone, () => "UTC");
  const timezone = values.timezone ?? saved?.timezone ?? detected;
  return (
    <>
      <Field label="Your name" hint="Shown as the sender">
        <Input name="from_name" autoComplete="name" required defaultValue={values.from_name ?? saved?.from_name} />
      </Field>
      <Field label="Postal address" hint="Shown at the bottom of every email. A PO box or private mailbox is fine.">
        <Textarea
          name="postal_address"
          rows={2}
          required
          defaultValue={values.postal_address ?? saved?.postal_address}
        />
      </Field>
      <Field label="Unsubscribe wording" hint="Say clearly how to stop your emails. Each person's own link is added after it.">
        <Input
          name="unsubscribe_text"
          maxLength={200}
          required
          defaultValue={values.unsubscribe_text ?? saved?.unsubscribe_text ?? DEFAULT_UNSUBSCRIBE_TEXT}
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Timezone" hint="Sending hours use this">
          <Select key={timezone} name="timezone" defaultValue={timezone}>
            {(timezones.includes(timezone) ? timezones : [timezone, ...timezones]).map((t) => (
              <option key={t}>{t}</option>
            ))}
          </Select>
        </Field>
        <Field label="Emails per day" hint="Across all campaigns">
          <Input
            name="daily_cap"
            type="number"
            inputMode="numeric"
            min={1}
            max={100}
            required
            defaultValue={values.daily_cap ?? saved?.daily_cap ?? 10}
          />
        </Field>
      </div>
    </>
  );
}

const PasswordField = () => (
  <Field label="Mailbox password" hint="Encrypted before it's saved, and never shown again">
    <Input name="password" type="password" autoComplete="off" required />
  </Field>
);

export function ConnectForm({ timezones }: { timezones: string[] }) {
  return (
    <ActionForm action={actions.connectMailbox} submit="Connect mailbox" busy="Checking the login…">
      {(v) => (
        <>
          <Field label="GoDaddy email address">
            <Input name="email" type="email" autoComplete="off" required defaultValue={v.email} />
          </Field>
          <PasswordField />
          <SettingsFields values={v} timezones={timezones} />
        </>
      )}
    </ActionForm>
  );
}

const Id = ({ id }: { id: string }) => <input type="hidden" name="id" value={id} />;

export const SettingsForm = ({ id, saved, timezones }: { id: string; saved: Settings; timezones: string[] }) => (
  <ActionForm action={actions.updateSettings} submit="Save settings" busy="Saving…" look="secondary">
    {(v) => (
      <>
        <Id id={id} />
        <SettingsFields values={v} saved={saved} timezones={timezones} />
      </>
    )}
  </ActionForm>
);

export const PasswordForm = ({ id }: { id: string }) => (
  <ActionForm action={actions.updatePassword} submit="Save password" busy="Checking the login…" look="secondary">
    <Id id={id} />
    <PasswordField />
  </ActionForm>
);

export const TestForm = ({ id }: { id: string }) => (
  <ActionForm action={actions.sendTest} submit="Send a test to myself" busy="Sending…">
    <Id id={id} />
  </ActionForm>
);

export const PauseForm = ({ id, paused }: { id: string; paused: boolean }) => (
  <ActionForm
    action={actions.setPaused}
    submit={paused ? "Resume sending" : "Pause sending"}
    busy="Saving…"
    look="secondary"
  >
    <Id id={id} />
    <input type="hidden" name="paused" value={String(!paused)} />
  </ActionForm>
);

export const DisconnectForm = ({ id }: { id: string }) => (
  <ActionForm action={actions.disconnect} submit="Disconnect and delete the password" busy="Disconnecting…" look="danger">
    <Id id={id} />
  </ActionForm>
);
