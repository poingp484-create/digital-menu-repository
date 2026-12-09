import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { getSession } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { badRequest } from "@/lib/api";
import { passwordProblem } from "@/lib/passwords";
import { rateLimit } from "@/lib/rate-limit";

const schema = z.object({ current: z.string().min(1).max(200), next: z.string().min(1).max(200) });

/**
 * Changes the signed-in user's own password. The current password is checked first with a
 * separate, cookie-less client, so an unattended signed-in till cannot be used to take over
 * the account. Clears the temporary-password flag and writes an audit entry.
 */
export async function POST(req: Request) {
  const s = await getSession();
  if (!s) return NextResponse.json({ error: { code: "NOT_AUTHENTICATED", message: "Sign in again." } }, { status: 401 });
  if (!rateLimit(`pwchange:${s.user.id}`, 5, 15 * 60_000).ok) {
    return NextResponse.json({ error: { code: "RATE_LIMITED", message: "Too many attempts. Wait 15 minutes and try again." } }, { status: 429 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest("Enter your current and new password.");
  const { current, next } = parsed.data;
  const problem = passwordProblem(next);
  if (problem) return badRequest(problem);
  if (next === current) return badRequest("The new password must be different from the current one.");

  const check = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error: wrong } = await check.auth.signInWithPassword({ email: s.user.email, password: current });
  if (wrong) return NextResponse.json({ error: { code: "WRONG_PASSWORD", message: "Your current password is not correct." } }, { status: 400 });
  await check.auth.signOut({ scope: "local" }).catch(() => undefined); // drop the check session

  const supabase = await supabaseServer();
  const { error } = await supabase.auth.updateUser({ password: next });
  if (error) return NextResponse.json({ error: { code: "UNKNOWN", message: "The password could not be changed. Try again." } }, { status: 500 });
  const { error: e2 } = await supabase.rpc("record_own_password_change");
  if (e2) return NextResponse.json({ error: { code: "UNKNOWN", message: "Password changed, but the record could not be updated. Reload the page." } }, { status: 500 });
  return NextResponse.json({ ok: true });
}
