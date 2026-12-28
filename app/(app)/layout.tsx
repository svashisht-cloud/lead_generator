import Link from "next/link";
import { logOut } from "@/app/login/actions";
import { requireUser } from "@/lib/auth";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const { email } = await requireUser();
  return (
    <>
      <header className="border-b border-line bg-card">
        <div className="mx-auto flex max-w-2xl items-center gap-4 px-4 py-2">
          <Link href="/mailbox" className="py-2 font-semibold">
            Mailbox
          </Link>
          <span className="ml-auto truncate text-sm text-muted">{email}</span>
          <form action={logOut}>
            <button className="min-h-11 whitespace-nowrap text-sm font-medium hover:underline">Log out</button>
          </form>
        </div>
      </header>
      <main className="mx-auto max-w-2xl space-y-6 px-4 py-8">{children}</main>
    </>
  );
}
