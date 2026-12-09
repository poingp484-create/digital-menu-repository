"use server";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { supabaseServer } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { rateLimit } from "@/lib/rate-limit";

const schema = z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1).max(200) });

export interface LoginState { error?: string }

export async function login(_prev: LoginState, form: FormData): Promise<LoginState> {
  const parsed = schema.safeParse({ email: form.get("email"), password: form.get("password") });
  if (!parsed.success) return { error: "Enter your email and password." };
  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const ua = h.get("user-agent") ?? "";
  const limit = rateLimit(`login:${ip}:${parsed.data.email}`, 8, 10 * 60_000);
  if (!limit.ok) return { error: `Too many attempts. Try again in ${Math.ceil(limit.retryAfterMs / 60_000)} minutes.` };

  const supabase = await supabaseServer();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) {
    try {
      await supabaseAdmin().rpc("log_login_failure", { p_email: parsed.data.email, p_reason: error.message, p_user_agent: ua });
    } catch {
      /* logging must never block the login response */
    }
    return { error: "Email or password is incorrect." };
  }
  const { data: me } = await supabase.from("users").select("status").maybeSingle();
  if (!me || me.status !== "active") {
    await supabase.auth.signOut();
    return { error: "This account is not active. Contact the business owner." };
  }
  await supabase.rpc("log_login_success", { p_user_agent: ua });
  const next = String(form.get("next") ?? "");
  redirect(next.startsWith("/") && !next.startsWith("//") ? next : "/");
}

export async function logout() {
  const supabase = await supabaseServer();
  await supabase.auth.signOut();
  redirect("/login");
}
