import Link from "next/link";
import { formatDate, formatINR, formatQty } from "@pos-suite/shared";
import { requirePagePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { parseRange, rangeQs } from "@/lib/range";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Notice, PageHeader, Stat } from "@/components/ui/page";
import { Badge } from "@/components/ui/badge";
import { EmptyRow, Table, TD, TH, THead, TR } from "@/components/ui/table";
import { Pager, ParamSelect, RangeFilter, SearchBox } from "@/components/filters/range-filter";
import { ExportMenu } from "@/components/export-menu";
import { ColumnChart } from "@/components/charts/column-chart";

export const metadata = { title: "Product analytics" };
const PAGE = 50;

/* eslint-disable @typescript-eslint/no-explicit-any */
const SORTS: Record<string, { label: string; fn: (a: any, b: any) => number }> = {
  sold: { label: "Most sold", fn: (a, b) => Number(b.sold) - Number(a.sold) },
  least: { label: "Least sold", fn: (a, b) => Number(a.sold) - Number(b.sold) },
  turnover: { label: "Highest turnover", fn: (a, b) => Number(b.turnover ?? -1) - Number(a.turnover ?? -1) },
  days: { label: "Fewest days of stock", fn: (a, b) => Number(a.days_of_stock ?? Infinity) - Number(b.days_of_stock ?? Infinity) },
  revenue: { label: "Highest revenue", fn: (a, b) => Number(b.revenue ?? 0) - Number(a.revenue ?? 0) },
};
const SHOW: Record<string, string> = { "": "All products", reorder: "Needs reorder", not_moving: "In stock, not selling", returned: "Had returns" };

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePagePermission("reports.inventory");
  const sp = await searchParams;
  const range = parseRange(sp, "last30");
  const category = typeof sp.category === "string" && /^[0-9a-f-]{36}$/i.test(sp.category) ? sp.category : "";
  const sort = typeof sp.sort === "string" && sp.sort in SORTS ? sp.sort : "sold";
  const show = typeof sp.show === "string" && sp.show in SHOW ? sp.show : "";
  const q = typeof sp.q === "string" ? sp.q.trim().toLowerCase().slice(0, 60) : "";
  const page = Math.max(1, Number(sp.page) || 1);
  const supabase = await supabaseServer();
  const [{ data, error }, { data: cats }] = await Promise.all([
    range.error ? Promise.resolve({ data: null, error: null }) : supabase.rpc("inventory_product_analytics", { p_from: range.fromYmd, p_to: range.toYmd, ...(category ? { p_category_id: category } : {}) }),
    supabase.from("product_categories").select("id, name").eq("active", true).order("name"),
  ]);
  const a = data as any;
  const all: any[] = a?.products ?? [];
  const rev = !!a?.can_see_revenue;
  let list = all.filter((p) => !q || `${p.name} ${p.sku}`.toLowerCase().includes(q));
  if (show === "reorder") list = list.filter((p) => p.needs_reorder);
  if (show === "not_moving") list = list.filter((p) => p.movement_class === "not_moving");
  if (show === "returned") list = list.filter((p) => Number(p.returned) > 0);
  list = [...list].sort((x, y) => SORTS[sort].fn(x, y) || String(x.sku).localeCompare(String(y.sku)));
  const pageRows = list.slice((page - 1) * PAGE, page * PAGE);
  const sold = all.reduce((t, p) => t + Number(p.sold), 0);
  const returned = all.reduce((t, p) => t + Number(p.returned), 0);
  const revenue = rev ? all.reduce((t, p) => t + Number(p.revenue ?? 0), 0) : 0;
  const notMoving = all.filter((p) => p.movement_class === "not_moving").length;
  const top = all.filter((p) => Number(p.sold) > 0).sort(SORTS.sold.fn).slice(0, 10);
  const qs = new URLSearchParams(rangeQs(range));
  if (category) qs.set("category", category);

  return (
    <div>
      <PageHeader title="Product analytics" description={`What sells, what does not, and how long stock will last. Period: ${range.label}.`}
        actions={<ExportMenu href={`/api/exports/analytics?${qs}`} label="Export" />} />
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <RangeFilter preset={range.preset} fromYmd={range.fromYmd} toYmd={range.toYmd} />
        <ParamSelect name="category" label="Category" value={category} options={[{ value: "", label: "All categories" }, ...(cats ?? []).map((c) => ({ value: c.id, label: c.name }))]} />
      </div>
      {range.error ? <Notice tone="warning" className="mb-3">{range.error}</Notice> : null}
      {error ? <Notice tone="danger" className="mb-3">Could not load analytics.</Notice> : null}
      {a ? (
        <>
          <div className="grid gap-3 sm:grid-cols-4">
            <Stat label="Units sold" value={formatQty(sold)} sub={`${formatQty(returned)} returned (already deducted)`} />
            {rev ? <Stat label="Sales revenue" value={formatINR(revenue)} sub="taxable value of those sales" /> : <Stat label="Products analysed" value={all.length} />}
            <Stat label="Need reordering" value={all.filter((p) => p.needs_reorder).length} tone={all.some((p) => p.needs_reorder) ? "warning" : undefined} />
            <Stat label="In stock, not selling" value={notMoving} sub="no sales in the period" />
          </div>
          <Card className="mt-4">
            <CardHeader><CardTitle>Top 10 by units sold</CardTitle></CardHeader>
            <div className="p-3">
              <ColumnChart ariaLabel={`Top products by units sold, ${range.label}`} valueLabel="Units sold" valueFormat="count"
                columns={top.map((p) => ({ key: p.product_id, label: String(p.sku), value: Number(p.sold), detail: [{ label: "Product", value: p.name }, { label: "Sellable now", value: formatQty(p.available) }] }))} />
            </div>
          </Card>
          <div className="mb-3 mt-4 flex flex-wrap gap-2">
            <SearchBox value={q} placeholder="Name or SKU" />
            <ParamSelect name="show" label="Show" className="w-52" value={show} options={Object.entries(SHOW).map(([value, label]) => ({ value, label }))} />
            <ParamSelect name="sort" label="Sort" className="w-52" value={sort} options={Object.entries(SORTS).filter(([k]) => rev || k !== "revenue").map(([value, s]) => ({ value, label: s.label }))} />
          </div>
          <Card>
            <Table>
              <THead><tr>
                <TH>Product</TH><TH className="text-right">Sold</TH><TH className="text-right">Returned</TH>{rev ? <TH className="text-right">Revenue</TH> : null}
                <TH className="text-right">Sellable</TH><TH className="text-right">On order</TH><TH className="text-right">Avg./day</TH><TH className="text-right">Days of stock</TH>
                <TH className="text-right">Turnover</TH><TH>Last sold</TH><TH />
              </tr></THead>
              <tbody>
                {pageRows.length === 0 ? <EmptyRow colSpan={11}>No products match.</EmptyRow> : null}
                {pageRows.map((p) => (
                  <TR key={p.product_id}>
                    <TD><Link className="font-medium hover:underline" href={`/inventory/${p.product_id}`}>{p.name}</Link><div className="text-[12px] text-muted">{p.sku} · {p.category ?? "Uncategorised"}</div></TD>
                    <TD className="num text-right">{formatQty(p.sold)}</TD>
                    <TD className="num text-right text-ink-2">{Number(p.returned) ? formatQty(p.returned) : "—"}</TD>
                    {rev ? <TD className="num text-right">{formatINR(p.revenue ?? 0)}</TD> : null}
                    <TD className="num text-right">{formatQty(p.available)}</TD>
                    <TD className="num text-right text-ink-2">{Number(p.on_order) ? formatQty(p.on_order) : "—"}</TD>
                    <TD className="num text-right">{p.avg_daily_sales == null ? <span className="text-muted" title={`Needs enough days observed (${p.days_observed}) and at least one sale`}>—</span> : formatQty(p.avg_daily_sales)}</TD>
                    <TD className="num text-right">{p.days_of_stock ?? "—"}</TD>
                    <TD className="num text-right">{p.turnover ?? "—"}</TD>
                    <TD className="text-ink-2">{p.last_sold_at ? formatDate(p.last_sold_at) : "never"}</TD>
                    <TD>{p.needs_reorder ? <Badge tone="warning">reorder {formatQty(p.suggested_order_qty)}</Badge> : p.movement_class === "not_moving" ? <Badge>not moving</Badge> : null}</TD>
                  </TR>
                ))}
              </tbody>
            </Table>
          </Card>
          <Pager page={page} hasNext={list.length > page * PAGE} total={list.length} />
          <Card className="mt-4">
            <CardHeader><CardTitle>How these figures are worked out</CardTitle></CardHeader>
            <CardBody>
              <ul className="list-disc space-y-1 pl-5 text-sm text-ink-2">
                {Object.entries(a.assumptions as Record<string, unknown>).filter(([k]) => k !== "cover_days" && (rev || k !== "revenue")).map(([k, v]) => <li key={k}>{String(v)}</li>)}
                <li>All figures come from recorded POS sales and the stock ledger; nothing is estimated or filled in.</li>
              </ul>
            </CardBody>
          </Card>
        </>
      ) : null}
    </div>
  );
}
