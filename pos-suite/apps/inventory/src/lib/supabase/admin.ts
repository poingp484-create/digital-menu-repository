import "server-only";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@pos-suite/shared";

/**
 * SERVICE-ROLE client. Bypasses RLS. Used ONLY for:
 *   - creating, banning and unbanning employee Auth accounts (after the caller's
 *     employees.manage permission has been verified with their own session), and
 *   - recording failed login attempts (no session exists yet).
 * `server-only` makes the build fail if this module is ever imported by client code.
 */
export function supabaseAdmin() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error("SUPABASE_SERVICE_ROLE_KEY is not configured on the server.");
  return createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
