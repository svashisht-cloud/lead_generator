import { redirect } from "next/navigation";
import { unsubscribe } from "@/lib/unsubscribe";

type Context = RouteContext<"/api/unsubscribe/[token]">;

/** The one-click button in Gmail and others (RFC 8058). It must answer without redirecting. */
export async function POST(_: Request, { params }: Context) {
  try {
    const result = await unsubscribe((await params).token);
    return result === "done"
      ? new Response("Unsubscribed")
      : new Response("This unsubscribe link isn't valid", { status: 404 });
  } catch {
    // An error tells the mail provider to try again.
    return new Response("Try again later", { status: 503 });
  }
}

/** Opening the link changes nothing: link scanners do that. It shows the page with a button. */
export async function GET(_: Request, { params }: Context) {
  redirect(`/u/${encodeURIComponent((await params).token)}`);
}
