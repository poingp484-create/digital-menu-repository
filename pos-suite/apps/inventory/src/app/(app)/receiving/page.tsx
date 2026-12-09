import Link from "next/link";
import { formatDate, formatDateTime, formatINR } from "@pos-suite/shared";
import { requirePagePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { parseRange, rangeQs } from "@/lib/range";
import { one } from "@/lib/utils";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Notice, PageHeader } from "@/components/ui/page";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyRow, Table, TD, TH, THead, TR } from "@/components/ui/table";
import { Pager, ParamSelect, RangeFilter } from "@/components/filters/range-filter";
import { ExportMenu } from "@/components/export-menu";

export const metadata = { title: "Goods receiving" };
const PAGE = 50;

export default async function ReceivingPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePagePermission("inventory.receive");
  const sp = await searchParams;
  const range = parseRange(sp, "last30");
  const payment = sp.payment === "unpaid" || sp.payment === "partial" || sp.payment === "paid" ? sp.payment : "";
  const page = Math.max(1, Number(sp.page) || 1);
  const purch = s.perms.has("purchases.manage");
  const direct = purch && s.perms.has("products.view_cost");
  const supabase = await supabaseServer();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

  let grnQ = supabase.from("goods_receipts").select("id, grn_number, received_at, supplier_invoice_number, grand_total, amount_paid, payment_status, suppliers(name), purchase_orders(po_number)", { count: "exact" })
    .gte("received_at", range.from.toISOString()).lt("received_at", range.to.toISOString()).order("received_at", { ascending: false }).range((page - 1) * PAGE, page * PAGE - 1);
  if (payment) grnQ = grnQ.eq("payment_status", payment);
  const [{ data: open, error }, grns] = await Promise.all([
    supabase.rpc("receiving_open_orders"),
    purch && !range.error ? grnQ : Promise.resolve({ data: null, count: 0, error: null }),
  ]);

  return (
    <div>
      <PageHeader title="Goods receiving" description="Record what actually arrived. Only accepted units enter stock; this is the only way purchases increase stock."
        actions={direct ? <Button asChild variant="secondary"><Link href="/receiving/new">Receive without an order</Link></Button> : null} />
      {error ? <Notice tone="danger" className="mb-3">Could not load open orders.</Notice> : null}
      <Card>
        <CardHeader><CardTitle>Orders waiting for delivery</CardTitle></CardHeader>
        <Table>
          <THead><tr><TH>PO</TH><TH>Supplier</TH><TH>Ordered</TH><TH>Expected</TH><TH className="text-right">Lines still due</TH><TH>Status</TH><TH /></tr></THead>
          <tbody>
            {(open ?? []).length === 0 ? <EmptyRow colSpan={7}>No open purchase orders.</EmptyRow> : null}
            {(open ?? []).map((o) => {
              const overdue = o.expected_date && o.expected_date < today;
              return (
                <TR key={o.id}>
                  <TD className="font-medium">{purch ? <Link className="hover:underline" href={`/purchases/${o.id}`}>{o.po_number}</Link> : o.po_number}</TD>
                  <TD>{o.supplier_name}</TD>
                  <TD className="text-ink-2">{formatDate(o.order_date)}</TD>
                  <TD className={overdue ? "text-danger" : "text-ink-2"}>{o.expected_date ? formatDate(o.expected_date) : "—"}{overdue ? <Badge tone="danger" className="ml-1">overdue</Badge> : null}</TD>
                  <TD className="num text-right">{o.open_lines}</TD>
                  <TD><StatusBadge status={o.status} /></TD>
                  <TD className="text-right"><Button asChild size="sm"><Link href={`/receiving/new?po=${o.id}`}>Receive</Link></Button></TD>
                </TR>
              );
            })}
          </tbody>
        </Table>
      </Card>

      {purch ? (
        <>
          <div className="mb-3 mt-6 flex flex-wrap items-end justify-between gap-2">
            <div className="flex flex-wrap items-end gap-2">
              <RangeFilter preset={range.preset} fromYmd={range.fromYmd} toYmd={range.toYmd} />
              <ParamSelect name="payment" label="Payment" className="w-40" value={payment} options={[{ value: "", label: "Any payment" }, { value: "unpaid", label: "Unpaid" }, { value: "partial", label: "Part paid" }, { value: "paid", label: "Paid" }]} />
            </div>
            <ExportMenu href={`/api/exports/receipts?${rangeQs(range)}`} label="Export" />
          </div>
          {range.error ? <Notice tone="warning" className="mb-3">{range.error}</Notice> : null}
          <Card>
            <CardHeader><CardTitle>Goods receipts</CardTitle></CardHeader>
            <Table>
              <THead><tr><TH>GRN</TH><TH>Received</TH><TH>Supplier</TH><TH>PO</TH><TH>Invoice</TH><TH className="text-right">Total</TH><TH className="text-right">Paid</TH><TH>Payment</TH></tr></THead>
              <tbody>
                {(grns.data ?? []).length === 0 ? <EmptyRow colSpan={8}>No goods received in this period.</EmptyRow> : null}
                {(grns.data ?? []).map((g) => (
                  <TR key={g.id}>
                    <TD><Link className="font-medium hover:text-accent hover:underline" href={`/receiving/${g.id}`}>{g.grn_number}</Link></TD>
                    <TD className="whitespace-nowrap text-ink-2">{formatDateTime(g.received_at)}</TD>
                    <TD>{one(g.suppliers)?.name}</TD><TD className="text-ink-2">{one(g.purchase_orders)?.po_number ?? "direct"}</TD>
                    <TD>{g.supplier_invoice_number || "—"}</TD>
                    <TD className="num text-right">{formatINR(g.grand_total)}</TD><TD className="num text-right">{formatINR(g.amount_paid)}</TD>
                    <TD><StatusBadge status={g.payment_status} /></TD>
                  </TR>
                ))}
              </tbody>
            </Table>
          </Card>
          <Pager page={page} hasNext={(grns.count ?? 0) > page * PAGE} total={grns.count} />
        </>
      ) : <p className="mt-3 text-xs text-muted">Receipt values and supplier payments are visible to people who manage purchases.</p>}
    </div>
  );
}
