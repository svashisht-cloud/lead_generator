import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import type { Database } from "@/lib/database.types";
import { requireEnv } from "@/lib/env";

/** Acts as the signed-in user, so row level security applies. */
export async function createClient() {
  const store = await cookies();
  return createServerClient<Database>(
    requireEnv("NEXT_PUBLIC_SUPABASE_URL"),
    requireEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"),
    {
      cookies: {
        getAll: () => store.getAll(),
        setAll(toSet) {
          try {
            for (const { name, value, options } of toSet) store.set(name, value, options);
          } catch {
            // Server Components can't write cookies; proxy.ts refreshes the session instead.
          }
        },
      },
    },
  );
}
