import { NextResponse } from "next/server";
import { z } from "zod";
import { ROLES } from "@pos-suite/shared";
import { getSession } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { badRequest, errorResponse } from "@/lib/api";
import { passwordProblem, temporaryPassword } from "@/lib/passwords";
import { rateLimit } from "@/lib/rate-limit";

const schema = z.object({
  full_name: z.string().trim().min(1).max(120),
  email: z.string().trim().toLowerCase().email().max(200),
  employee_code: z.string().trim().regex(/^[A-Za-z0-9_-]{1,20}$/),
  role: z.enum(ROLES).refine((r) => r !== "owner", "The owner role cannot be assigned."),
  phone: z.string().trim().max(20).optional().default(""),
  password: z.string().optional(),
});

/**
 * Create an employee. Order matters:
 *  1. the caller's own session must hold employees.manage (checked here and again in SQL);
 *  2. the Auth account is created with the service role (the only way to create users, signup is off);
 *  3. the employee row is created by admin_register_employee AS THE CALLER, so the audit log
 *     names the real actor and every role rule is enforced by the database;
 *  4. if step 3 fails, the Auth account from step 2 is deleted again.
 */
export async function POST(req: Request) {
  const s = await getSession();
  if (!s) return NextResponse.json({ error: { code: "NOT_AUTHENTICATED", message: "Sign in again." } }, { status: 401 });
  if (!s.perms.has("employees.manage")) return NextResponse.json({ error: { code: "PERMISSION_DENIED", message: "Not allowed." } }, { status: 403 });
  if (!rateLimit(`emp:${s.user.id}`, 30, 60_000).ok) return NextResponse.json({ error: { code: "RATE_LIMITED", message: "Too many requests." } }, { status: 429 });

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest(parsed.error.issues[0]?.message ?? "Invalid employee details");
  const v = parsed.data;
  if (v.role === "admin" && s.user.role !== "owner") return NextResponse.json({ error: { code: "OWNER_ONLY", message: "Only the owner can create administrators." } }, { status: 403 });
  const generated = !v.password;
  const password = v.password || temporaryPassword();
  const problem = passwordProblem(password);
  if (problem) return badRequest(problem);

  const admin = supabaseAdmin();
  const { data: created, error: authErr } = await admin.auth.admin.createUser({
    email: v.email, password, email_confirm: true, user_metadata: { full_name: v.full_name },
  });
  if (authErr || !created.user) {
    const exists = /already/i.test(authErr?.message ?? "");
    return NextResponse.json({ error: { code: exists ? "EMAIL_TAKEN" : "UNKNOWN", message: exists ? "An account with this email already exists." : "Could not create the sign-in account." } }, { status: exists ? 409 : 500 });
  }
  const supabase = await supabaseServer();
  const { data: row, error } = await supabase.rpc("admin_register_employee", {
    p_user_id: created.user.id, p_full_name: v.full_name, p_email: v.email, p_employee_code: v.employee_code, p_role: v.role, p_phone: v.phone,
  });
  if (error) {
    await admin.auth.admin.deleteUser(created.user.id);
    return errorResponse(error);
  }
  return NextResponse.json({ employee: row, temporary_password: generated ? password : null }, { status: 201 });
}
