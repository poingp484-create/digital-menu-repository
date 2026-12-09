import Link from "next/link";
import { redirect } from "next/navigation";
import { formatDate, formatDateTime, formatINR, formatQty } from "@pos-suite/shared";
import { requireSession } from "@/lib/session";
import { homePath } from "@/lib/nav";
import { supabaseServer } from "@/lib/supabase/server";
import { parseRange } from "@/lib/range";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Notice, PageHeader, Stat } from "@/components/ui/page";
import { Badge } from "@/components/ui/badge";
import { EmptyRow, Table, TD, TH, THead, TR } from "@/components/ui/table";
import { ParamSelect, RangeFilter } from "@/components/filters/range-filter";
import { ColumnChart } from "@/components/charts/column-chart";

export const metadata = { title: "Overview" };

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;

const ALERT_TYPES = ["low_stock", "out_of_stock", "stock_discrepancy", "overdue_delivery", "unusual_sales", "approval_pending"] as const;
const SEVERITY_TONE = { info: "info", warning: "warning", critical: "danger" } as const;

export default async function OverviewPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requireSession();
  if (!s.perms.has("inventory.view")) redirect(homePath(s.perms));
  const sp = await searchParams;
  const range = parseRange(sp, "last30");
  const category = typeof sp.category === "string" && /^[0-9a-f-]{36}$/i.test(sp.category) ? sp.category : "";
  const supabase = await supabaseServer();

  // Refresh overdue-delivery and unusual-sales alerts (idempotent; low/out-of-stock alerts are kept by the stock triggers).
  await supabase.rpc("inventory_refresh_alerts");
  const [{ data, error }, { data: cats }, alerts] = await Promise.all([
    range.error ? Promise.resolve({ data: null, error: null }) :
      supabase.rpc("inventory_overview", { p_from: range.fromYmd, p_to: range.toYmd, ...(category ? { p_category_id: category } : {}) }),
    supabase.from("product_categories").select("id, name").eq("active", true).order("name"),
    s.perms.has("alerts.view")
      ? supabase.from("alerts").select("id, type, severity, title, message, created_at").eq("status", "open").in("type", [...ALERT_TYPES]).order("created_at", { ascending: false }).limit(8)
      : Promise.resolve({ data: null }),
  ]);
  const o = data as Row | null;
  const t = o?.totals as Row | undefined;
  const bucket = o?.period?.bucket === "week" ? "week" : "day";
  const label = (d: string) => new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(d));

  return (
    <div>
      <PageHeader title="Inventory overview" description={`Stock as of now; activity for ${range.label}.`} />
      <div className="mb-4 flex flex-wrap items-end gap-2">
        <RangeFilter preset={range.preset} fromYmd={range.fromYmd} toYmd={range.toYmd} />
        <ParamSelect name="category" label="Category" value={category} options={[{ value: "", label: "All categories" }, ...(cats ?? []).map((c) => ({ value: c.id, label: c.name }))]} />
      </div>
      {range.error ? <Notice tone="warning" className="mb-3">{range.error}</Notice> : null}
      {error ? <Notice tone="danger" className="mb-3">Could not load the overview. {error.message === "INVALID_RANGE" ? "Choose a period of at most one year." : ""}</Notice> : null}

      {t ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Products in stock tracking" value={t.tracked_products.toLocaleString("en-IN")} sub={`${t.active_products} active products`} />
            <Stat label="Units on hand" value={formatQty(t.units_on_hand)} sub={`${formatQty(t.units_available)} sellable · ${formatQty(t.units_reserved)} reserved`} />
            <Stat label="Low stock" value={<Link href="/low-stock" className="hover:underline">{t.low_stock}</Link>} tone={t.low_stock > 0 ? "warning" : undefined} sub="at or below minimum, not zero" />
            <Stat label="Out of stock" value={<Link href="/low-stock" className="hover:underline">{t.out_of_stock}</Link>} tone={t.out_of_stock > 0 ? "danger" : undefined} sub="nothing sellable" />
            <Stat label="Sold today" value={formatQty(t.sold_today)} sub={`${formatQty(t.sold_this_month)} this month (POS sales, net of returns)`} />
            <Stat label="Received today" value={formatQty(t.received_today)} sub={`${formatQty(t.received_in_period)} in the period`} />
            <Stat label="Damaged / for inspection" value={`${formatQty(t.units_damaged)} / ${formatQty(t.units_pending_inspection)}`} sub="not sellable" />
            <Stat label="Open purchase orders" value={<Link href="/purchases" className="hover:underline">{t.open_purchase_orders}</Link>}
              tone={t.overdue_purchase_orders > 0 ? "warning" : undefined} sub={t.overdue_purchase_orders > 0 ? `${t.overdue_purchase_orders} overdue` : "none overdue"} />
          </div>

          {o?.can_see_money && o.money ? (
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <Stat label="Stock value at purchase cost" value={formatINR(o.money.purchase_value)} sub="units on hand × weighted average cost" />
              <Stat label="Potential selling value" value={formatINR(o.money.potential_selling_value)} sub="sellable units × selling price excl. GST: not profit, not yet earned" />
              <Stat label="Damaged stock at cost" value={formatINR(o.money.damaged_value)} sub="kept separate from sellable stock" />
            </div>
          ) : null}

          {(t.pending_adjustments + t.pending_damage + t.pending_counts + t.pending_supplier_returns + t.open_counts) > 0 ? (
            <Notice tone="info" className="mt-3">
              Waiting: {[
                t.pending_adjustments ? `${t.pending_adjustments} adjustment(s)` : "",
                t.pending_damage ? `${t.pending_damage} damage report(s)` : "",
                t.pending_counts ? `${t.pending_counts} count(s) for approval` : "",
                t.pending_supplier_returns ? `${t.pending_supplier_returns} supplier return(s)` : "",
                t.open_counts ? `${t.open_counts} count(s) in progress` : "",
              ].filter(Boolean).join(" · ")}.{s.perms.has("approvals.decide") ? <> <Link href="/approvals" className="underline">Open approvals</Link></> : null}
            </Notice>
          ) : null}

          <div className="mt-4 grid gap-4 xl:grid-cols-2">
            <Card>
              <CardHeader><CardTitle>Units sold by {bucket}</CardTitle><span className="text-xs text-muted">from the stock ledger</span></CardHeader>
              <div className="p-3">
                <ColumnChart ariaLabel={`Units sold by ${bucket}, ${range.label}`} valueLabel="Units sold" valueFormat="count"
                  columns={(o!.movement_series as Row[]).map((r) => ({ key: r.bucket, label: label(r.bucket), value: Number(r.sold_units),
                    detail: [{ label: "Stock in", value: formatQty(r.in_units) }, { label: "Stock out", value: formatQty(r.out_units) }] }))} />
              </div>
            </Card>
            <Card>
              <CardHeader><CardTitle>Units received by {bucket}</CardTitle><span className="text-xs text-muted">accepted on goods receipts</span></CardHeader>
              <div className="p-3">
                <ColumnChart ariaLabel={`Units received by ${bucket}, ${range.label}`} valueLabel="Units received" valueFormat="count"
                  columns={(o!.purchase_trend as Row[]).map((r) => ({ key: r.bucket, label: label(r.bucket), value: Number(r.units),
                    detail: r.value == null ? undefined : [{ label: "Value at cost", value: formatINR(r.value) }] }))} />
              </div>
            </Card>
          </div>

          <div className="mt-4 grid gap-4 xl:grid-cols-3">
            <Card>
              <CardHeader><CardTitle>Low stock</CardTitle><Link href="/low-stock" className="text-xs text-accent hover:underline">All</Link></CardHeader>
              <Table>
                <THead><tr><TH>Product</TH><TH className="text-right">Sellable</TH><TH className="text-right">Min</TH></tr></THead>
                <tbody>
                  {(o!.low_stock_items as Row[]).length === 0 ? <EmptyRow colSpan={3}>Nothing is low.</EmptyRow> : null}
                  {(o!.low_stock_items as Row[]).map((r) => (
                    <TR key={r.product_id}>
                      <TD><Link href={`/inventory/${r.product_id}`} className="hover:underline">{r.name}</Link><div className="text-[12px] text-muted">{r.sku}</div></TD>
                      <TD className={`num text-right ${Number(r.available) <= 0 ? "text-danger" : "text-warning"}`}>{formatQty(r.available)}</TD>
                      <TD className="num text-right">{formatQty(r.min_stock)}</TD>
                    </TR>
                  ))}
                </tbody>
              </Table>
            </Card>
            <Card>
              <CardHeader><CardTitle>Fast movers</CardTitle><span className="text-xs text-muted">most units sold</span></CardHeader>
              <Table>
                <THead><tr><TH>Product</TH><TH className="text-right">Sold</TH><TH className="text-right">Sellable</TH></tr></THead>
                <tbody>
                  {(o!.fast_movers as Row[]).length === 0 ? <EmptyRow colSpan={3}>No sales in this period.</EmptyRow> : null}
                  {(o!.fast_movers as Row[]).map((r) => (
                    <TR key={r.product_id}><TD><Link href={`/inventory/${r.product_id}`} className="hover:underline">{r.name}</Link></TD><TD className="num text-right">{formatQty(r.sold)}</TD><TD className="num text-right">{formatQty(r.available)}</TD></TR>
                  ))}
                </tbody>
              </Table>
            </Card>
            <Card>
              <CardHeader><CardTitle>Slow movers</CardTitle><span className="text-xs text-muted">in stock, fewest sold</span></CardHeader>
              <Table>
                <THead><tr><TH>Product</TH><TH className="text-right">Sold</TH><TH>Last sold</TH></tr></THead>
                <tbody>
                  {(o!.slow_movers as Row[]).length === 0 ? <EmptyRow colSpan={3}>No stock on hand.</EmptyRow> : null}
                  {(o!.slow_movers as Row[]).map((r) => (
                    <TR key={r.product_id}><TD><Link href={`/inventory/${r.product_id}`} className="hover:underline">{r.name}</Link><div className="text-[12px] text-muted">{formatQty(r.on_hand)} on hand</div></TD>
                      <TD className="num text-right">{formatQty(r.sold)}</TD><TD className="text-ink-2">{r.last_sold_at ? formatDate(r.last_sold_at) : "never"}</TD></TR>
                  ))}
                </tbody>
              </Table>
            </Card>
          </div>

          <div className="mt-4 grid gap-4 xl:grid-cols-2">
            <Card>
              <CardHeader><CardTitle>Stock by category</CardTitle></CardHeader>
              <Table>
                <THead><tr><TH>Category</TH><TH className="text-right">Products</TH><TH className="text-right">Units on hand</TH>{o!.can_see_money ? <TH className="text-right">Value at cost</TH> : null}</tr></THead>
                <tbody>
                  {(o!.by_category as Row[]).length === 0 ? <EmptyRow colSpan={4}>No tracked products.</EmptyRow> : null}
                  {(o!.by_category as Row[]).map((r) => (
                    <TR key={r.category_id ?? "none"}><TD>{r.name}</TD><TD className="num text-right">{r.products}</TD><TD className="num text-right">{formatQty(r.units)}</TD>
                      {o!.can_see_money ? <TD className="num text-right">{formatINR(r.value)}</TD> : null}</TR>
                  ))}
                </tbody>
              </Table>
            </Card>
            {alerts.data ? (
              <Card>
                <CardHeader><CardTitle>Open stock alerts</CardTitle></CardHeader>
                <ul className="divide-y divide-line">
                  {alerts.data.length === 0 ? <li className="px-4 py-6 text-center text-sm text-muted">No open alerts.</li> : null}
                  {alerts.data.map((a) => (
                    <li key={a.id} className="px-4 py-2.5 text-sm">
                      <Badge tone={SEVERITY_TONE[a.severity as keyof typeof SEVERITY_TONE] ?? "neutral"} className="mr-2">{a.severity}</Badge>
                      <span className="font-medium">{a.title}</span>
                      {a.message ? <div className="text-[13px] text-ink-2">{a.message}</div> : null}
                      <div className="text-[12px] text-muted">{formatDateTime(a.created_at)}</div>
                    </li>
                  ))}
                </ul>
              </Card>
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  );
}
