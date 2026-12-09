"use client";
import { useState } from "react";
import { ROLE_LABELS, type AppRole } from "@pos-suite/shared";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useAction } from "@/lib/use-action";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";

const SENSITIVE = new Set(["dashboard.view_financials", "reports.financial", "products.view_cost", "inventory.valuation", "employees.manage",
  "settings.manage", "audit.view", "approvals.decide", "cash.manage", "sales.view_all", "sales.export", "expenses.manage", "sales.discount_override", "purchases.manage"]);

export function RoleMatrix({ roles, permissions, granted, isOwner }: {
  roles: AppRole[]; permissions: { key: string; app: string; description: string }[]; granted: Record<string, string[]>; isOwner: boolean;
}) {
  const { run, pending } = useAction();
  const [confirm, setConfirm] = useState<{ role: AppRole; perm: string; grant: boolean } | null>(null);
  const apply = async (role: AppRole, perm: string, grant: boolean) => {
    await run(() => supabaseBrowser().rpc("owner_set_role_permission", { p_role: role, p_permission: perm, p_granted: grant }),
      { success: `${ROLE_LABELS[role]}: ${perm} ${grant ? "granted" : "removed"}` });
    setConfirm(null);
  };
  const groups = ["pos", "inventory", "shared"] as const;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Role permissions</CardTitle>
        <span className="text-xs text-muted">{isOwner ? "Changes apply immediately to everyone with that role. The owner always has every permission." : "Only the owner can change the role matrix."}</span>
      </CardHeader>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead className="sticky top-0 bg-canvas">
            <tr>
              <th className="px-3 py-2 text-left text-[12px] font-medium uppercase tracking-wide text-muted">Permission</th>
              {roles.map((r) => <th key={r} className="px-2 py-2 text-center text-[12px] font-medium text-muted">{ROLE_LABELS[r]}</th>)}
            </tr>
          </thead>
          {groups.map((g) => (
            <tbody key={g}>
              <tr><td colSpan={roles.length + 1} className="bg-canvas/60 px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-ink-2">{g === "pos" ? "Point of sale" : g === "inventory" ? "Inventory" : "Shared"}</td></tr>
              {permissions.filter((p) => p.app === g).map((p) => (
                <tr key={p.key} className="border-t border-line">
                  <td className="px-3 py-1.5"><div className="text-ink">{p.description}</div><div className="font-mono text-[11px] text-muted">{p.key}</div></td>
                  {roles.map((r) => {
                    const on = granted[r]?.includes(p.key) ?? false;
                    return (
                      <td key={r} className="px-2 py-1.5 text-center">
                        <input type="checkbox" aria-label={`${ROLE_LABELS[r]}: ${p.description}`} checked={on} disabled={!isOwner || pending}
                          className="size-4 accent-[var(--color-accent)]"
                          onChange={(e) => {
                            const grant = e.target.checked;
                            if (grant && SENSITIVE.has(p.key)) setConfirm({ role: r, perm: p.key, grant });
                            else void apply(r, p.key, grant);
                          }} />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
      <Dialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)}>
        <DialogContent title="Grant a sensitive permission?"
          description={confirm ? `Everyone with the ${ROLE_LABELS[confirm.role]} role will get “${permissions.find((p) => p.key === confirm.perm)?.description}”. This can expose business revenue, costs or other people’s data.` : ""}>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setConfirm(null)}>Back</Button>
            <Button disabled={pending} onClick={() => confirm && apply(confirm.role, confirm.perm, true)}>Grant</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
