"use client";

import { ActionForm } from "@/components/action-form";
import { acceptLink } from "./actions";

export function ConfirmForm({ tokenHash, type }: { tokenHash: string; type: string }) {
  return (
    <ActionForm action={acceptLink} submit="Continue" busy="Checking…">
      <input type="hidden" name="token_hash" value={tokenHash} />
      <input type="hidden" name="type" value={type} />
    </ActionForm>
  );
}
