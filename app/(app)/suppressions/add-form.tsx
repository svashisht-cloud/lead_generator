"use client";

import { ActionForm } from "@/components/action-form";
import { Field, Textarea } from "@/components/ui";
import { addSuppressions } from "./actions";

export const AddForm = () => (
  <ActionForm action={addSuppressions} submit="Add to list" busy="Adding…">
    {(values) => (
      <Field label="Add email addresses" hint="One per line, or separated by commas. This can't be undone here.">
        <Textarea name="emails" rows={3} required defaultValue={values.emails} />
      </Field>
    )}
  </ActionForm>
);
