"use server";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { supabaseServer } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { rateLimit, resetRateLimit } from "@/lib/rate-limit";

const schema = z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1).max(200) });

export interface LoginState { error?: string }

export async function login(_prev: LoginState, form: FormData): Promise<LoginState> {
  const parsed = schema.safeParse({ email: form.get("email"), password: form.get("password") });
  if (!parsed.success) return { error: "Enter your email and password." };
  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const ua = h.get("user-agent") ?? "";
  // Counts attempts; a successful sign-in clears the counters, so only failures accumulate.
  // Two limits: per address + account (normal typing mistakes), and per account from any
  // address, so changing IP addresses does not allow unlimited guessing of one password.
  const email = parsed.data.email.toLowerCase();
  const key = `login:${ip}:${email}`;
  const accountKey = `login-account:${email}`;
  const limit = rateLimit(key, 8, 10 * 60_000);
  const accountLimit = limit.ok ? rateLimit(accountKey, 20, 30 * 60_000) : limit;
  if (!limit.ok || !accountLimit.ok) {
    const wait = Math.max(limit.retryAfterMs, accountLimit.retryAfterMs);
    return { error: `Too many attempts. Try again in ${Math.ceil(wait / 60_000)} minutes.` };
  }

  const supabase = await supabaseServer();
  const { data: signed, error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) {
    try {
      await supabaseAdmin().rpc("log_login_failure", { p_email: parsed.data.email, p_reason: error.message, p_user_agent: ua });
    } catch {
      /* logging must never block the login response */
    }
    return { error: "Email or password is incorrect." };
  }
  // Filter by id: managers can read other employees' rows too.
  const { data: me } = await supabase.from("users").select("status").eq("id", signed.user.id).maybeSingle();
  if (!me || me.status !== "active") {
    await supabase.auth.signOut();
    return { error: "This account is not active. Contact the business owner." };
  }
  resetRateLimit(key);
  resetRateLimit(accountKey);
  await supabase.rpc("log_login_success", { p_user_agent: ua });
  const next = String(form.get("next") ?? "");
  redirect(next.startsWith("/") && !next.startsWith("//") ? next : "/");
}

export async function logout() {
  const supabase = await supabaseServer();
  await supabase.auth.signOut();
  redirect("/login");
}
