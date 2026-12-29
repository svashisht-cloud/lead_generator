import Link from "next/link";
import { logOut } from "@/app/login/actions";
import { requireUser } from "@/lib/auth";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const { email } = await requireUser();
  return (
    // A page can ask for more room by putting data-wide on its outer element.
    <div className="group/page">
      <header className="border-b border-line bg-card">
        <div className="mx-auto flex max-w-2xl group-has-data-wide/page:max-w-6xl items-center gap-4 px-4 py-2">
          <nav className="flex gap-3 text-sm font-semibold sm:gap-4">
            <Link href="/campaigns" className="py-3 hover:underline">Campaigns</Link>
            <Link href="/mailbox" className="py-3 hover:underline">Mailbox</Link>
            <Link href="/suppressions" className="py-3 hover:underline">Suppressed</Link>
          </nav>
          <span className="ml-auto hidden truncate text-sm text-muted sm:block">{email}</span>
          <form action={logOut} className="ml-auto sm:ml-0">
            <button className="min-h-11 whitespace-nowrap text-sm font-medium hover:underline">Log out</button>
          </form>
        </div>
      </header>
      <main className="mx-auto max-w-2xl space-y-6 group-has-data-wide/page:max-w-6xl px-4 py-8">{children}</main>
    </div>
  );
}
