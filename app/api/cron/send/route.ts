import { createHash, timingSafeEqual } from "node:crypto";
import { sendDue } from "@/lib/send-due";

export const runtime = "nodejs";
// Well under the 10 minutes after which a lead counts as stuck.
export const maxDuration = 180;

const digest = (value: string) => createHash("sha256").update(value).digest();

function authorised(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 32) return false;
  // Hashing first gives equal lengths, so the comparison leaks nothing.
  return timingSafeEqual(digest(request.headers.get("authorization") ?? ""), digest(`Bearer ${secret}`));
}

export async function POST(request: Request) {
  if (!authorised(request)) return Response.json({ error: "Unauthorised" }, { status: 401 });
  try {
    return Response.json(await sendDue());
  } catch (error) {
    console.error("cron send failed", error instanceof Error ? error.message : "unknown error");
    return Response.json({ error: "Send run failed" }, { status: 500 });
  }
}
