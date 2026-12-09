import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { badRequest, errorResponse } from "@/lib/api";

const schema = z.object({ status: z.enum(["active", "suspended", "deactivated"]), reason: z.string().trim().min(3).max(500) });

/**
 * Suspend / deactivate / reactivate. The database decides whether the caller may
 * (admin_set_employee_status, audited). Only then is the Auth account banned or
 * unbanned so the person cannot sign in or refresh a session. Every database action
 * by an inactive user is refused immediately anyway (require_permission checks status).
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const s = await getSession();
  if (!s) return NextResponse.json({ error: { code: "NOT_AUTHENTICATED", message: "Sign in again." } }, { status: 401 });
  if (!/^[0-9a-f-]{36}$/i.test(id)) return badRequest("Invalid id");
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest("Choose a status and give a reason (at least 3 characters).");

  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc("admin_set_employee_status", { p_user_id: id, p_status: parsed.data.status, p_reason: parsed.data.reason });
  if (error) return errorResponse(error);
  const { error: banErr } = await supabaseAdmin().auth.admin.updateUserById(id, { ban_duration: parsed.data.status === "active" ? "none" : "876000h" });
  if (banErr) {
    return NextResponse.json({ employee: data, warning: "Status saved, but the sign-in account could not be updated. The person is still blocked from every action; try again to block sign-in too." }, { status: 200 });
  }
  return NextResponse.json({ employee: data });
}
