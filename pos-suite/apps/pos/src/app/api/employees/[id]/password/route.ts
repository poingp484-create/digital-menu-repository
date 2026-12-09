import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { badRequest, errorResponse } from "@/lib/api";
import { temporaryPassword } from "@/lib/passwords";
import { rateLimit } from "@/lib/rate-limit";

/** Sets a new temporary password. Authorised and audited by the database first. */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const s = await getSession();
  if (!s) return NextResponse.json({ error: { code: "NOT_AUTHENTICATED", message: "Sign in again." } }, { status: 401 });
  if (!/^[0-9a-f-]{36}$/i.test(id)) return badRequest("Invalid id");
  if (!rateLimit(`pwreset:${s.user.id}`, 10, 60_000).ok) return NextResponse.json({ error: { code: "RATE_LIMITED", message: "Too many requests." } }, { status: 429 });
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc("admin_authorize_password_reset", { p_user_id: id });
  if (error) return errorResponse(error);
  const password = temporaryPassword();
  const { error: e2 } = await supabaseAdmin().auth.admin.updateUserById(id, { password });
  if (e2) return NextResponse.json({ error: { code: "UNKNOWN", message: "Could not set the password." } }, { status: 500 });
  return NextResponse.json({ temporary_password: password });
}
