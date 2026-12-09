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

/**
 * Gives the realtime connection the signed-in user's token. Without it the socket joins as the
 * anonymous role, row-level security hides every row, and no change is ever delivered.
 * Call before subscribing to a channel.
 */
export async function authorizeRealtime(sb: ReturnType<typeof supabaseBrowser>) {
  const { data } = await sb.auth.getSession();
  if (data.session) await sb.realtime.setAuth(data.session.access_token);
}
