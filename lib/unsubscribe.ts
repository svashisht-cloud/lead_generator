import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** "invalid" means the link is wrong. Anything else that goes wrong throws. */
export async function unsubscribe(token: string): Promise<"done" | "invalid"> {
  if (!UUID.test(token)) return "invalid";
  const { data, error } = await createAdminClient().rpc("unsubscribe", { p_token: token });
  if (error) throw new Error(`Unsubscribe failed: ${error.code}`);
  return data ? "done" : "invalid";
}

/** Who sent the email this token came from, or null for a bad token. */
export async function findSender(token: string) {
  if (!UUID.test(token)) return null;
  const { data, error } = await createAdminClient()
    .from("send_history").select("mailboxes(from_name, email)").eq("unsubscribe_token", token).maybeSingle();
  if (error) throw new Error(`Unsubscribe lookup failed: ${error.code}`);
  return data?.mailboxes ?? null;
}
