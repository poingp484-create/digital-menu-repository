import Link from "next/link";
import { redirect } from "next/navigation";
import { formatINR, previousPeriod } from "@pos-suite/shared";
import { requireSession } from "@/lib/session";
import { homePath } from "@/lib/nav";
import { supabaseServer } from "@/lib/supabase/server";
import { parseRange } from "@/lib/range";
import { bucketFor, change, PAYMENT_KIND_LABEL, reports } from "@/lib/reports";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Notice, PageHeader, Stat } from "@/components/ui/page";
import { EmptyRow, Table, TD, TH, THead, TR } from "@/components/ui/table";
import { RangeFilter } from "@/components/filters/range-filter";
import { ColumnChart } from "@/components/charts/column-chart";

export const metadata = { title: "Overview" };

function Delta({ now, before, upIsGood = true }: { now: number; before: number; upIsGood?: boolean }) {
  const pct = change(now, before);
  if (pct === null) return <span>{before === 0 && now === 0 ? "None in either period" : "Nothing to compare with in the previous period"}</span>;
  const up = pct > 0;
  const flat = Math.abs(pct) < 0.05;
  const good = flat ? null : up === upIsGood;
  return (
    <span>
      <span className={good === null ? "" : good ? "text-success" : "text-danger"}>
        {flat ? "No change" : `${up ? "▲" : "▼"} ${Math.abs(pct).toFixed(1)}%`}
      </span>{" "}
      vs previous period
    </span>
  );
}

function bucketLabel(ymd: string, bucket: "day" | "week" | "month") {
  const [y, m, d] = ymd.split("-").map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d));
  const mon = dt.toLocaleString("en-IN", { month: "short", timeZone: "UTC" });
  if (bucket === "month") return `${mon} ${String(y).slice(2)}`;
  return `${d} ${mon}`;
}

export default async function Overview({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requireSession();
  if (!s.perms.has("dashboard.view_financials")) redirect(homePath(s.perms));
  const sp = await searchParams;
  const range = parseRange(sp, "today");
  const prev = previousPeriod(range);
  const bucket = bucketFor(range.from, range.to);
  const supabase = await supabaseServer();

  let data;
  try {
    const [summary, before, series, products, staff, expenses, ops, methods] = await Promise.all([
      reports.summary(supabase, range.from, range.to),
      reports.summary(supabase, prev.from, prev.to),
      reports.timeseries(supabase, range.from, range.to, bucket),
      reports.products(supabase, range.from, range.to, 5),
      reports.employees(supabase, range.from, range.to),
      reports.expenses(supabase, range.from, range.to),
      reports.operational(supabase),
      reports.methodNames(supabase),
    ]);
    data = { summary, before, series, products, staff, expenses, ops, methods };
  } catch {
    return (
      <div>
        <PageHeader title="Overview" />
        <Notice tone="danger">The dashboard could not be loaded. Check your connection and refresh the page.</Notice>
      </div>
    );
  }
  const { summary: m, before: b, series, products, staff, expenses, ops, methods } = data;
  const reversals = Number(m.refunds) + Number(m.cancellations);
  const missingCost = m.cost_coverage.sale_lines - m.cost_coverage.lines_with_cost;
  const totalPaid = m.payments.reduce((a, p) => a + Number(p.amount), 0);
  const showProfit = m.net_profit !== undefined;

  return (
    <div>
      <PageHeader title="Overview" description={`Business performance · ${range.label}`} />
      <div className="mb-4 flex flex-wrap gap-2">
        <RangeFilter preset={range.preset} fromYmd={range.fromYmd} toYmd={range.toYmd} />
      </div>
      {range.error ? <Notice tone="warning" className="mb-3">{range.error}</Notice> : null}

      <div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Net sales" value={formatINR(m.net_sales)} sub={<Delta now={m.net_sales} before={b.net_sales} />} />
        <Stat label="Bills" value={m.transaction_count.toLocaleString("en-IN")} sub={<Delta now={m.transaction_count} before={b.transaction_count} />} />
        <Stat label="Average bill" value={formatINR(m.average_bill)} sub={<Delta now={m.average_bill} before={b.average_bill} />} />
        {showProfit ? (
          <Stat label="Net profit" value={formatINR(m.net_profit)} tone={Number(m.net_profit) < 0 ? "danger" : undefined}
            sub={`Gross profit ${formatINR(m.gross_profit)}`} />
        ) : (
          <Stat label="Expenses" value={formatINR(m.expenses)} sub={<Delta now={m.expenses} before={b.expenses} upIsGood={false} />} />
        )}
      </div>
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Gross sales" value={formatINR(m.gross_sales)} sub={`Discounts given ${formatINR(m.discounts)}`} />
        <Stat label="Refunds & cancellations" value={formatINR(reversals)} tone={reversals > 0 ? "warning" : undefined}
          sub={`${m.refund_count} refunds · ${m.cancellation_count} cancellations`} />
        {showProfit ? (
          <Stat label="Expenses" value={formatINR(m.expenses)} sub={<Delta now={m.expenses} before={b.expenses} upIsGood={false} />} />
        ) : (
          <Stat label="Net taxable sales" value={formatINR(m.net_taxable)} />
        )}
        <Stat label="GST collected" value={formatINR(m.tax_collected)} sub={`On taxable sales of ${formatINR(m.taxable_sales)}`} />
      </div>

      {showProfit && missingCost > 0 ? (
        <Notice tone="warning" className="mb-4">
          {missingCost} of {m.cost_coverage.sale_lines} items sold in this period had no cost price, so profit is overstated.{" "}
          {s.perms.has("products.manage") ? <Link className="underline" href="/products">Set cost prices</Link> : null}
        </Notice>
      ) : null}

      <Card className="mb-4">
        <CardHeader><CardTitle>Net sales by {bucket}</CardTitle><span className="text-xs text-muted">After refunds and cancellations</span></CardHeader>
        <CardBody>
          {series.length < 2 ? (
            <p className="py-6 text-center text-sm text-muted">
              {range.label} is a single day: {formatINR(m.net_sales)} from {m.transaction_count} bills. Choose a longer range to see the trend.
            </p>
          ) : (
            <ColumnChart
              ariaLabel={`Net sales by ${bucket}, ${range.label}`}
              valueLabel="Net sales"
              valueFormat="inr"
              columns={series.map((p) => ({
                key: p.bucket, label: bucketLabel(p.bucket, bucket), value: Number(p.net_sales),
                detail: [
                  { label: "Bills", value: String(p.bills) },
                  { label: "Gross", value: formatINR(p.gross_sales) },
                  { label: "Reversals", value: formatINR(p.reversals) },
                  { label: "Expenses", value: formatINR(p.expenses) },
                ],
              }))}
            />
          )}
        </CardBody>
      </Card>

      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Payments received</CardTitle></CardHeader>
          <Table>
            <THead><tr><TH>Method</TH><TH className="text-right">Bills</TH><TH className="text-right">Amount</TH><TH className="text-right">Share</TH></tr></THead>
            <tbody>
              {m.payments.length === 0 ? <EmptyRow colSpan={4}>No payments in this period.</EmptyRow> : null}
              {m.payments.map((p) => (
                <TR key={p.method}>
                  <TD>{methods[p.method] ?? p.method}</TD>
                  <TD className="num text-right">{p.count}</TD>
                  <TD className="num text-right">{formatINR(p.amount)}</TD>
                  <TD className="num text-right text-ink-2">{totalPaid ? `${((Number(p.amount) / totalPaid) * 100).toFixed(1)}%` : "—"}</TD>
                </TR>
              ))}
            </tbody>
          </Table>
          {m.refunds_by_method.length ? (
            <div className="border-t border-line px-4 py-2 text-xs text-muted">
              Paid back: {m.refunds_by_method.map((r) => `${PAYMENT_KIND_LABEL[r.kind] ?? r.kind} ${formatINR(r.amount)}`).join(" · ")}
            </div>
          ) : null}
        </Card>
        <Card>
          <CardHeader><CardTitle>Top products</CardTitle>{s.perms.has("reports.financial") ? <Link className="text-xs text-accent hover:underline" href={`/reports?tab=products&${qs(sp)}`}>All products</Link> : null}</CardHeader>
          <Table>
            <THead><tr><TH>Product</TH><TH className="text-right">Qty</TH><TH className="text-right">Revenue</TH></tr></THead>
            <tbody>
              {products.length === 0 ? <EmptyRow colSpan={3}>No products sold in this period.</EmptyRow> : null}
              {products.map((p) => (
                <TR key={p.product_id}>
                  <TD><div className="font-medium">{p.name}</div><div className="text-xs text-muted">{p.sku}</div></TD>
                  <TD className="num text-right">{Number(p.net_quantity).toLocaleString("en-IN")}</TD>
                  <TD className="num text-right">{formatINR(p.revenue)}</TD>
                </TR>
              ))}
            </tbody>
          </Table>
        </Card>
      </div>

      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Sales by employee</CardTitle></CardHeader>
          <Table>
            <THead><tr><TH>Employee</TH><TH className="text-right">Bills</TH><TH className="text-right">Sales</TH><TH className="text-right">Avg bill</TH></tr></THead>
            <tbody>
              {staff.length === 0 ? <EmptyRow colSpan={4}>No sales in this period.</EmptyRow> : null}
              {staff.slice(0, 8).map((e) => (
                <TR key={e.user_id}>
                  <TD>{e.full_name}{e.employee_code ? <span className="ml-1 text-xs text-muted">{e.employee_code}</span> : null}</TD>
                  <TD className="num text-right">{e.bills}</TD>
                  <TD className="num text-right">{formatINR(e.gross_sales)}</TD>
                  <TD className="num text-right">{formatINR(e.average_bill)}</TD>
                </TR>
              ))}
            </tbody>
          </Table>
        </Card>
        <Card>
          <CardHeader><CardTitle>Expenses by category</CardTitle>{s.perms.has("expenses.manage") ? <Link className="text-xs text-accent hover:underline" href={`/expenses?${qs(sp)}`}>All expenses</Link> : null}</CardHeader>
          <Table>
            <THead><tr><TH>Category</TH><TH className="text-right">Entries</TH><TH className="text-right">Amount</TH></tr></THead>
            <tbody>
              {expenses.length === 0 ? <EmptyRow colSpan={3}>No expenses in this period.</EmptyRow> : null}
              {expenses.map((e) => (
                <TR key={e.category}>
                  <TD>{e.category}</TD>
                  <TD className="num text-right">{e.count}</TD>
                  <TD className="num text-right">{formatINR(e.amount)}</TD>
                </TR>
              ))}
            </tbody>
          </Table>
        </Card>
      </div>

      <h2 className="mb-2 text-sm font-semibold text-ink">Needs attention now</h2>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <AttentionTile label="Pending approvals" value={ops.pending_approvals} href={s.perms.has("approvals.decide") ? "/approvals" : undefined} />
        <AttentionTile label="Open alerts" value={ops.open_alerts} href={s.perms.has("alerts.view") ? "/alerts" : undefined}
          sub={`${ops.low_stock} low stock · ${ops.out_of_stock} out of stock`} />
        <AttentionTile label="Open shifts" value={ops.open_shifts} href={s.perms.has("shifts.view_all") ? "/shifts?status=open" : undefined} neutral />
        <AttentionTile label="Offline bills rejected" value={ops.open_sync_rejections} href={s.perms.has("alerts.view") ? "/alerts" : undefined} />
        <Stat label="Stock at selling price" value={formatINR(ops.inventory_retail_value)} />
        {ops.inventory_cost_value !== undefined ? (
          <Stat label="Stock at cost" value={formatINR(ops.inventory_cost_value)}
            sub={ops.products_without_cost ? `${ops.products_without_cost} products have no cost price` : undefined} />
        ) : null}
      </div>
    </div>
  );
}

function qs(sp: Record<string, string | string[] | undefined>) {
  const p = new URLSearchParams();
  for (const k of ["range", "from", "to"]) if (typeof sp[k] === "string") p.set(k, sp[k] as string);
  return p.toString();
}

function AttentionTile({ label, value, href, sub, neutral }: { label: string; value: number; href?: string; sub?: string; neutral?: boolean }) {
  const tile = <Stat label={label} value={value} tone={!neutral && value > 0 ? "warning" : undefined} sub={sub ?? (href ? "View" : undefined)} className={href ? "h-full transition-colors hover:border-line-strong" : "h-full"} />;
  return href ? <Link href={href} className="block">{tile}</Link> : tile;
}
