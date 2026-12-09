import { requirePagePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { parseRange, rangeQs } from "@/lib/range";
import { fetchAll } from "@/lib/reports";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Notice, PageHeader } from "@/components/ui/page";
import { ParamSelect, RangeFilter } from "@/components/filters/range-filter";
import { ExportMenu } from "@/components/export-menu";
import { LiveRefresh } from "@/components/inventory/live-refresh";
import { ReorderTable, type ReorderRow } from "./reorder-table";

export const metadata = { title: "Low stock" };
export const dynamic = "force-dynamic";

/* eslint-disable @typescript-eslint/no-explicit-any */
export default async function LowStockPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePagePermission("inventory.view");
  const sp = await searchParams;
  const range = parseRange(sp, "last30");
  const category = typeof sp.category === "string" && /^[0-9a-f-]{36}$/i.test(sp.category) ? sp.category : "";
  const analytics = s.perms.has("reports.inventory");
  const supabase = await supabaseServer();
  const { data: cats } = await supabase.from("product_categories").select("id, name").eq("active", true).order("name");

  let rows: ReorderRow[] = [];
  let assumptions: Record<string, string> | null = null;
  let failed = false;
  if (analytics && !range.error) {
    const { data, error } = await supabase.rpc("inventory_product_analytics", { p_from: range.fromYmd, p_to: range.toYmd, ...(category ? { p_category_id: category } : {}) });
    if (error) failed = true;
    const a = data as any;
    assumptions = a?.assumptions ?? null;
    rows = ((a?.products ?? []) as any[]).filter((p) => p.needs_reorder || Number(p.available) <= Number(p.min_stock)).map((p) => ({
      product_id: p.product_id, sku: p.sku, name: p.name, unit: p.unit, available: Number(p.available), min_stock: Number(p.min_stock),
      on_order: Number(p.on_order), avg_daily_sales: p.avg_daily_sales == null ? null : Number(p.avg_daily_sales),
      days_of_stock: p.days_of_stock == null ? null : Number(p.days_of_stock), suggested: p.suggested_order_qty == null ? Number(p.reorder_qty) : Number(p.suggested_order_qty),
    }));
  } else if (!analytics) {
    const { rows: inv } = await fetchAll((a, b) => {
      let q = supabase.from("inventory").select("product_id, qty_available, products!inner(sku, name, unit, min_stock_level, reorder_quantity, status, track_inventory, category_id)")
        .eq("products.status", "active").eq("products.track_inventory", true).order("product_id").range(a, b);
      if (category) q = q.eq("products.category_id", category);
      return q;
    }).catch(() => { failed = true; return { rows: [] as any[] }; });
    rows = inv.filter((r) => Number(r.qty_available) <= Number(r.products.min_stock_level)).map((r) => ({
      product_id: r.product_id, sku: r.products.sku, name: r.products.name, unit: r.products.unit, available: Number(r.qty_available),
      min_stock: Number(r.products.min_stock_level), on_order: null, avg_daily_sales: null, days_of_stock: null, suggested: Number(r.products.reorder_quantity),
    }));
  }
  rows.sort((a, b) => a.available - b.available || a.name.localeCompare(b.name));
  const qs = new URLSearchParams(rangeQs(range));
  if (category) qs.set("category", category);

  return (
    <div>
      <PageHeader title="Low stock and reorder" description={analytics ? `Products at or below their minimum, or expected to run out soon, based on sales in ${range.label}.` : "Products whose sellable stock is at or below their minimum."}
        actions={<><LiveRefresh tables={["inventory"]} /><ExportMenu href={`/api/exports/low_stock?${qs}`} label="Export" /></>} />
      <div className="mb-3 flex flex-wrap items-end gap-2">
        {analytics ? <RangeFilter preset={range.preset} fromYmd={range.fromYmd} toYmd={range.toYmd} /> : null}
        <ParamSelect name="category" label="Category" value={category} options={[{ value: "", label: "All categories" }, ...(cats ?? []).map((c) => ({ value: c.id, label: c.name }))]} />
      </div>
      {range.error && analytics ? <Notice tone="warning" className="mb-3">{range.error}</Notice> : null}
      {failed ? <Notice tone="danger" className="mb-3">Could not load stock levels.</Notice> : null}
      <ReorderTable rows={rows} showSales={analytics} canOrder={s.perms.has("purchases.manage") && s.perms.has("products.view_cost")} />
      {assumptions ? (
        <Card className="mt-4">
          <CardHeader><CardTitle>How these figures are worked out</CardTitle></CardHeader>
          <CardBody>
            <ul className="list-disc space-y-1 pl-5 text-sm text-ink-2">
              {(["reorder", "average_daily_sales", "days_of_stock", "units_sold"] as const).map((k) => assumptions?.[k] ? <li key={k}>{assumptions[k]}</li> : null)}
              <li>Suggestions are a starting point. Change quantities on the purchase order before placing it.</li>
            </ul>
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}
