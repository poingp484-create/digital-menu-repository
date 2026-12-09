import "server-only";
import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import { PermissionSet, type Permission, type Database } from "@pos-suite/shared";
import { supabaseServer } from "./supabase/server";

export type UserRow = Database["public"]["Tables"]["users"]["Row"];
export type BusinessProfile = Database["public"]["Tables"]["business_profiles"]["Row"];
export type TenantSettings = Database["public"]["Tables"]["tenant_settings"]["Row"];

export interface Session {
  user: UserRow;
  perms: PermissionSet;
  permList: string[];
  business: BusinessProfile;
  settings: TenantSettings;
}

/** Loads the signed-in user's profile, permissions and business once per request. */
export const getSession = cache(async (): Promise<Session | null> => {
  const supabase = await supabaseServer();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return null;
  const [{ data: user }, { data: perms }, { data: business }, { data: settings }] = await Promise.all([
    supabase.from("users").select("*").eq("id", auth.user.id).maybeSingle(),
    supabase.rpc("my_permissions"),
    supabase.from("business_profiles").select("*").maybeSingle(),
    supabase.from("tenant_settings").select("*").maybeSingle(),
  ]);
  if (!user || user.status !== "active" || !business || !settings) return null;
  const permList = (perms as string[] | null) ?? [];
  return { user, perms: new PermissionSet(permList), permList, business, settings };
});

/**
 * For pages: signed-in and active, else /login. A user still on an administrator-issued
 * temporary password is sent to My Profile to choose their own first; only the layout and
 * the profile page pass allowTemporaryPassword.
 */
export async function requireSession(opts: { allowTemporaryPassword?: boolean } = {}): Promise<Session> {
  const s = await getSession();
  if (!s) redirect("/login?reason=inactive");
  if (s.user.must_change_password && !opts.allowTemporaryPassword) redirect("/profile?required=1");
  return s;
}

/** For pages: requires at least one of the permissions, else 404 (no hint that the page exists). */
export async function requirePagePermission(...anyOf: Permission[]): Promise<Session> {
  const s = await requireSession();
  if (!s.perms.any(...anyOf)) notFound();
  return s;
}
