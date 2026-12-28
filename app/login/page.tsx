import type { Metadata } from "next";
import { Narrow } from "@/components/ui";
import { LoginForm } from "./form";

export const metadata: Metadata = { title: "Log in" };

export default function LoginPage() {
  return (
    <Narrow title="Log in">
      <LoginForm />
      <p className="mt-6 text-sm text-muted">
        Accounts are by invitation. If you forgot your password, ask the person who invited you for a new link.
      </p>
    </Narrow>
  );
}
