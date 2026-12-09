"use client";
import { createBrowserClient } from "@supabase/ssr";
import type { Database } from "@pos-suite/shared";

let client: ReturnType<typeof createBrowserClient<Database>> | null = null;

/** Browser client: anon key + the user's session cookie. RLS applies. */
export function supabaseBrowser() {
  if (!client) {
    client = createBrowserClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
  }
  return client;
}
