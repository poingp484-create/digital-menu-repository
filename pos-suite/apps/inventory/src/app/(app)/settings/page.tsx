import Link from "next/link";
import { ROLES, type AppRole } from "@pos-suite/shared";
import { requirePagePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { PageHeader } from "@/components/ui/page";
import { cn } from "@/lib/utils";
import { InventoryRules } from "./settings-client";
import { RoleMatrix } from "./role-matrix";

export const metadata = { title: "Settings" };
const TABS = { inventory: "Inventory rules", roles: "Roles & permissions" } as const;
type Tab = keyof typeof TABS;

export default async function SettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePagePermission("settings.manage");
  const sp = await searchParams;
  const tab: Tab = sp.tab === "roles" ? "roles" : "inventory";
  const supabase = await supabaseServer();
  let body: React.ReactNode;
  if (tab === "inventory") {
    body = <InventoryRules s={{
      stock_adjustment_approval_qty: Number(s.settings.stock_adjustment_approval_qty), damage_writeoff_approval_value: Number(s.settings.damage_writeoff_approval_value),
      supplier_return_requires_approval: s.settings.supplier_return_requires_approval, cost_change_requires_approval: s.settings.cost_change_requires_approval,
      reorder_cover_days: s.settings.reorder_cover_days, unusual_sales_multiplier: Number(s.settings.unusual_sales_multiplier),
    }} tenantId={s.user.tenant_id} />;
  } else {
    const [{ data: perms }, { data: rp }] = await Promise.all([
      supabase.from("permissions").select("key, app, description").order("key"),
      supabase.from("role_permissions").select("role, permission"),
    ]);
    const granted: Record<string, string[]> = {};
    for (const r of rp ?? []) (granted[r.role] ??= []).push(r.permission);
    body = <RoleMatrix roles={ROLES.filter((r) => r !== "owner") as AppRole[]} permissions={perms ?? []} granted={granted} isOwner={s.user.role === "owner"} />;
  }
  return (
    <div>
      <PageHeader title="Settings" description="Inventory approval limits, reorder and alert rules, and what each role may do. Business details, billing and counters are set in the POS." />
      <nav aria-label="Settings" className="mb-4 flex flex-wrap gap-1 border-b border-line">
        {(Object.keys(TABS) as Tab[]).map((t) => (
          <Link key={t} href={`/settings?tab=${t}`} aria-current={t === tab ? "page" : undefined}
            className={cn("-mb-px border-b-2 px-3 py-2 text-sm font-medium", t === tab ? "border-accent text-ink" : "border-transparent text-muted hover:text-ink")}>{TABS[t]}</Link>
        ))}
      </nav>
      {body}
    </div>
  );
}
