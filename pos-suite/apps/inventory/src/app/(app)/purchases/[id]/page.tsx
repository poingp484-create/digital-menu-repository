import Link from "next/link";
import { notFound } from "next/navigation";
import { formatDate, formatDateTime, formatINR, formatQty } from "@pos-suite/shared";
import { requirePagePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { one } from "@/lib/utils";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Notice, PageHeader } from "@/components/ui/page";
import { StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyRow, Table, TD, TH, THead, TR } from "@/components/ui/table";
import { PoStatusActions } from "./po-actions";

export const metadata = { title: "Purchase order" };

export default async function PurchasePage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePagePermission("purchases.manage");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await supabaseServer();
  const [{ data: po }, { data: grns }, { data: staff }] = await Promise.all([
    supabase.from("purchase_orders").select("*, suppliers(id, name, phone, gstin), purchase_order_items(id, line_no, ordered_qty, received_qty, rejected_qty, unit_cost, gst_rate, products(id, sku, name, unit))").eq("id", id).maybeSingle(),
    supabase.from("goods_receipts").select("id, grn_number, received_at, supplier_invoice_number, grand_total, payment_status").eq("purchase_order_id", id).order("received_at"),
    supabase.from("staff_directory").select("id, full_name"),
  ]);
  if (!po) notFound();
  const sup = one(po.suppliers)!;
  const items = [...po.purchase_order_items].sort((a, b) => a.line_no - b.line_no);
  const value = items.reduce((t, i) => t + Number(i.ordered_qty) * Number(i.unit_cost), 0);
  const tax = items.reduce((t, i) => t + Number(i.ordered_qty) * Number(i.unit_cost) * Number(i.gst_rate) / 100, 0);
  const open = po.status === "ordered" || po.status === "partially_received";
  const who = (uid: string | null) => staff?.find((u) => u.id === uid)?.full_name ?? "—";

  return (
    <div>
      <PageHeader title={`Purchase order ${po.po_number}`} description={`${sup.name} · ordered ${formatDate(po.order_date)}${po.expected_date ? ` · expected ${formatDate(po.expected_date)}` : ""}`}
        actions={<>
          {po.status === "draft" && s.perms.has("products.view_cost") ? <Button asChild variant="secondary"><Link href={`/purchases/${id}/edit`}>Edit</Link></Button> : null}
          {open && s.perms.has("inventory.receive") ? <Button asChild><Link href={`/receiving/new?po=${id}`}>Receive goods</Link></Button> : null}
          <PoStatusActions id={id} status={po.status} hasReceipts={(grns ?? []).length > 0} />
        </>} />
      <div className="mb-3 flex flex-wrap items-center gap-3 text-sm">
        <StatusBadge status={po.status} />
        <span className="text-muted">Created by {who(po.created_by)} {formatDateTime(po.created_at)}</span>
        {po.ordered_at ? <span className="text-muted">· placed {formatDateTime(po.ordered_at)}</span> : null}
        {po.closed_at ? <span className="text-muted">· {po.status} {formatDateTime(po.closed_at)}{po.close_reason ? `: ${po.close_reason}` : ""}</span> : null}
      </div>
      {po.status === "draft" ? <Notice tone="info" className="mb-3">Draft: not yet sent. Place the order when it is final; it can no longer be edited after that.</Notice> : null}
      <Card>
        <Table>
          <THead><tr><TH>#</TH><TH>Product</TH><TH className="text-right">Ordered</TH><TH className="text-right">Received</TH><TH className="text-right">Rejected</TH><TH className="text-right">Still due</TH><TH className="text-right">Unit cost</TH><TH className="text-right">GST</TH><TH className="text-right">Value</TH></tr></THead>
          <tbody>
            {items.map((i) => {
              const p = one(i.products)!;
              const due = Math.max(0, Number(i.ordered_qty) - Number(i.received_qty));
              return (
                <TR key={i.id}>
                  <TD className="text-muted">{i.line_no}</TD>
                  <TD><Link className="hover:underline" href={`/inventory/${p.id}`}>{p.name}</Link><div className="text-[12px] text-muted">{p.sku}</div></TD>
                  <TD className="num text-right">{formatQty(i.ordered_qty)} {p.unit}</TD>
                  <TD className="num text-right">{formatQty(i.received_qty)}</TD>
                  <TD className={`num text-right ${Number(i.rejected_qty) ? "text-danger" : "text-muted"}`}>{formatQty(i.rejected_qty)}</TD>
                  <TD className="num text-right font-medium">{open || po.status === "draft" ? formatQty(due) : "—"}</TD>
                  <TD className="num text-right">{formatINR(i.unit_cost)}</TD>
                  <TD className="num text-right">{Number(i.gst_rate)}%</TD>
                  <TD className="num text-right">{formatINR(Number(i.ordered_qty) * Number(i.unit_cost))}</TD>
                </TR>
              );
            })}
          </tbody>
          <tfoot className="text-sm">
            <tr><td colSpan={8} className="px-3 py-1.5 text-right text-muted">Value excl. GST</td><td className="num px-3 text-right">{formatINR(value)}</td></tr>
            <tr><td colSpan={8} className="px-3 py-1.5 text-right text-muted">GST</td><td className="num px-3 text-right">{formatINR(tax)}</td></tr>
            <tr><td colSpan={8} className="px-3 py-1.5 text-right font-medium">Order total</td><td className="num px-3 text-right font-semibold">{formatINR(value + tax)}</td></tr>
          </tfoot>
        </Table>
      </Card>
      <p className="mt-1 text-xs text-muted">Still due = ordered − received. Rejected units were refused at delivery and never entered stock, so the supplier can still send replacements. Close the order when nothing more is expected.</p>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Deliveries</CardTitle></CardHeader>
          <Table>
            <THead><tr><TH>GRN</TH><TH>Received</TH><TH>Invoice</TH><TH className="text-right">Total</TH><TH>Payment</TH></tr></THead>
            <tbody>
              {(grns ?? []).length === 0 ? <EmptyRow colSpan={5}>Nothing received yet.</EmptyRow> : null}
              {(grns ?? []).map((g) => (
                <TR key={g.id}><TD><Link className="font-medium hover:underline" href={`/receiving/${g.id}`}>{g.grn_number}</Link></TD><TD className="text-ink-2">{formatDateTime(g.received_at)}</TD>
                  <TD>{g.supplier_invoice_number || "—"}</TD><TD className="num text-right">{formatINR(g.grand_total)}</TD><TD><StatusBadge status={g.payment_status} /></TD></TR>
              ))}
            </tbody>
          </Table>
        </Card>
        <Card>
          <CardHeader><CardTitle>Supplier</CardTitle></CardHeader>
          <CardBody className="space-y-1 text-sm">
            <p><Link className="font-medium hover:underline" href={`/suppliers/${sup.id}`}>{sup.name}</Link></p>
            <p className="text-ink-2">{sup.phone || "No phone"} · GSTIN {sup.gstin ?? "—"}</p>
            {po.notes ? <p className="whitespace-pre-line pt-2"><span className="text-muted">Notes:</span> {po.notes}</p> : null}
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
