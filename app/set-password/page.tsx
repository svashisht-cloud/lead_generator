import type { Metadata } from "next";
import { Narrow } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { SetPasswordForm } from "./form";

export const metadata: Metadata = { title: "Choose a password" };

export default async function SetPasswordPage() {
  const { email } = await requireUser();
  return (
    <Narrow title="Choose a password">
      <p className="mb-6 text-muted">For {email}</p>
      <SetPasswordForm email={email} />
    </Narrow>
  );
}
