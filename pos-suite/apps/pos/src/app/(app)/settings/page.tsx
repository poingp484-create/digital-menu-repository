import Link from "next/link";
import { ROLES, type AppRole } from "@pos-suite/shared";
import { requirePagePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { Notice, PageHeader } from "@/components/ui/page";
import { cn } from "@/lib/utils";
import { BillingRules, BusinessForm, PaymentMethods, RoleMatrix, Registers } from "./settings-client";

export const metadata = { title: "Settings" };

const TABS = { business: "Business", billing: "Billing rules", counters: "Counters", payments: "Payment methods", roles: "Roles & permissions" } as const;
type Tab = keyof typeof TABS;

export default async function SettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePagePermission("settings.manage", "employees.manage");
  const canEdit = s.perms.has("settings.manage");
  const sp = await searchParams;
  // People who only manage employees see the role matrix (read-only unless owner).
  const tabs = (Object.keys(TABS) as Tab[]).filter((t) => canEdit || t === "roles");
  const tab: Tab = typeof sp.tab === "string" && (tabs as string[]).includes(sp.tab) ? (sp.tab as Tab) : tabs[0]!;
  const supabase = await supabaseServer();

  let body: React.ReactNode = null;
  if (tab === "business") body = <BusinessForm b={s.business} canEdit={canEdit} />;
  if (tab === "billing") body = <BillingRules s={s.settings} canEdit={canEdit} />;
  if (tab === "counters") {
    const [{ data: regs }, { data: loc }] = await Promise.all([
      supabase.from("registers").select("id, name, active, location_id").order("name"),
      supabase.from("locations").select("id").eq("is_default", true).maybeSingle(),
    ]);
    body = loc ? <Registers rows={regs ?? []} tenantId={s.user.tenant_id} locationId={loc.id} canEdit={canEdit} /> : <Notice tone="danger">No default location found.</Notice>;
  }
  if (tab === "payments") {
    const { data } = await supabase.from("payment_methods").select("id, code, name, kind, requires_reference, active, sort_order").order("sort_order").order("name");
    body = <PaymentMethods rows={data ?? []} tenantId={s.user.tenant_id} canEdit={canEdit} />;
  }
  if (tab === "roles") {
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
      <PageHeader title="Settings" description="Business details, billing rules, counters, payment methods and what each role may do." />
      <nav aria-label="Settings" className="mb-4 flex flex-wrap gap-1 border-b border-line">
        {tabs.map((t) => (
          <Link key={t} href={`/settings?tab=${t}`} aria-current={t === tab ? "page" : undefined}
            className={cn("-mb-px border-b-2 px-3 py-2 text-sm font-medium", t === tab ? "border-accent text-ink" : "border-transparent text-muted hover:text-ink")}>
            {TABS[t]}
          </Link>
        ))}
      </nav>
      {body}
    </div>
  );
}
