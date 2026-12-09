"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/page";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useAction } from "@/lib/use-action";

interface Rules {
  stock_adjustment_approval_qty: number; damage_writeoff_approval_value: number; supplier_return_requires_approval: boolean;
  cost_change_requires_approval: boolean; reorder_cover_days: number; unusual_sales_multiplier: number;
}

export function InventoryRules({ s, tenantId }: { s: Rules; tenantId: string }) {
  const [v, setV] = useState({ ...s, stock_adjustment_approval_qty: String(s.stock_adjustment_approval_qty), damage_writeoff_approval_value: String(s.damage_writeoff_approval_value),
    reorder_cover_days: String(s.reorder_cover_days), unusual_sales_multiplier: String(s.unusual_sales_multiplier) });
  const { run, pending } = useAction();
  const err = {
    qty: /^\d{1,9}(\.\d{1,3})?$/.test(v.stock_adjustment_approval_qty) ? null : "0 or more, up to 3 decimals",
    value: /^\d{1,10}(\.\d{1,2})?$/.test(v.damage_writeoff_approval_value) ? null : "Amount in rupees, up to 2 decimals",
    days: /^\d{1,3}$/.test(v.reorder_cover_days) && Number(v.reorder_cover_days) >= 1 && Number(v.reorder_cover_days) <= 365 ? null : "1 to 365 days",
    mult: /^\d{1,2}(\.\d{1,2})?$/.test(v.unusual_sales_multiplier) && Number(v.unusual_sales_multiplier) >= 1.5 && Number(v.unusual_sales_multiplier) <= 50 ? null : "Between 1.5 and 50",
  };
  const ok = Object.values(err).every((e) => !e);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!ok) return;
    await run(() => supabaseBrowser().from("tenant_settings").update({
      stock_adjustment_approval_qty: Number(v.stock_adjustment_approval_qty), damage_writeoff_approval_value: Number(v.damage_writeoff_approval_value),
      supplier_return_requires_approval: v.supplier_return_requires_approval, cost_change_requires_approval: v.cost_change_requires_approval,
      reorder_cover_days: Number(v.reorder_cover_days), unusual_sales_multiplier: Number(v.unusual_sales_multiplier),
    }).eq("tenant_id", tenantId), { success: "Settings saved" });
  }
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => setV((x) => ({ ...x, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value.trim() }));
  return (
    <form onSubmit={save} className="space-y-4">
      <Card>
        <CardHeader><CardTitle>Approvals</CardTitle></CardHeader>
        <CardBody className="space-y-3">
          <Notice tone="info">The owner&apos;s own changes never need approval. People without the &ldquo;decide approvals&rdquo; permission always need approval. These limits apply to everyone else who can approve (for example managers).</Notice>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Stock adjustments and count differences: approval above (units)" htmlFor="st-qty" error={err.qty ?? undefined} hint="0 = every adjustment needs approval">
              <Input id="st-qty" inputMode="decimal" value={v.stock_adjustment_approval_qty} onChange={set("stock_adjustment_approval_qty")} className="w-36" />
            </Field>
            <Field label="Damaged, expired or lost goods: approval above (₹ at cost)" htmlFor="st-dmg" error={err.value ?? undefined} hint="0 = every report needs approval">
              <Input id="st-dmg" inputMode="decimal" value={v.damage_writeoff_approval_value} onChange={set("damage_writeoff_approval_value")} className="w-36" />
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.supplier_return_requires_approval} onChange={set("supplier_return_requires_approval")} /> Returns to suppliers need approval</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.cost_change_requires_approval} onChange={set("cost_change_requires_approval")} /> Manual changes to a product&apos;s average cost need approval</label>
        </CardBody>
      </Card>
      <Card>
        <CardHeader><CardTitle>Reorder and alerts</CardTitle></CardHeader>
        <CardBody className="grid gap-3 sm:grid-cols-2">
          <Field label="Keep stock for (days of average sales)" htmlFor="st-days" error={err.days ?? undefined} hint="Used for reorder suggestions">
            <Input id="st-days" inputMode="numeric" value={v.reorder_cover_days} onChange={set("reorder_cover_days")} className="w-28" />
          </Field>
          <Field label="Unusual sales alert: today's units above × the daily average" htmlFor="st-mult" error={err.mult ?? undefined} hint="Average over the previous 28 days">
            <Input id="st-mult" inputMode="decimal" value={v.unusual_sales_multiplier} onChange={set("unusual_sales_multiplier")} className="w-28" />
          </Field>
          <p className="text-sm text-ink-2 sm:col-span-2">Low-stock, out-of-stock, overdue-delivery, unusual-sales and stock-discrepancy alerts appear in the app. Email alerts are not set up: sending email needs an email service account (most have a free tier, paid above it) and its API key on the server. Ask for it to be configured if you want email.</p>
        </CardBody>
      </Card>
      <div className="flex justify-end"><Button type="submit" disabled={!ok || pending}>Save settings</Button></div>
    </form>
  );
}
