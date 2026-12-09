"use client";
import { createContext, useContext, useMemo } from "react";
import { PermissionSet, type Database } from "@pos-suite/shared";

export interface ClientSession {
  user: { id: string; full_name: string; role: string; employee_code: string; tenant_id: string };
  permissions: string[];
  business: Database["public"]["Tables"]["business_profiles"]["Row"];
  settings: Database["public"]["Tables"]["tenant_settings"]["Row"];
  openShift: { id: string; opened_at: string; register_id: string | null; opening_cash: number } | null;
}

const Ctx = createContext<(ClientSession & { perms: PermissionSet }) | null>(null);

export function SessionProvider({ value, children }: { value: ClientSession; children: React.ReactNode }) {
  const v = useMemo(() => ({ ...value, perms: new PermissionSet(value.permissions) }), [value]);
  return <Ctx.Provider value={v}>{children}</Ctx.Provider>;
}

export function useSession() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useSession outside SessionProvider");
  return v;
}
