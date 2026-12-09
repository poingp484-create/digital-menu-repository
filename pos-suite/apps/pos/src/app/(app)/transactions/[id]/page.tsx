import Link from "next/link";
import { notFound } from "next/navigation";
import { formatDateTime, formatINR, formatQty } from "@pos-suite/shared";
import { requirePagePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import type { SaleDoc } from "@/lib/invoice";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Notice, PageHeader } from "@/components/ui/page";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Table, TD, TH, THead, TR } from "@/components/ui/table";
import { buttonVariants } from "@/components/ui/button";
import { SaleActions } from "./sale-actions";

export const metadata = { title: "Transaction" };

export default async function TransactionPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePagePermission("sales.view_all", "sales.view_own");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await supabaseServer();
  const [{ data, error }, { data: refunds }, { data: cancellation }, { data: pending }, { data: methods }] = await Promise.all([
    supabase.rpc("sale_document", { p_sale_id: id }),
    supabase.from("refunds").select("id, credit_note_number, amount, reason, refund_method_code, created_at, refund_items(sale_item_id, quantity, disposition, amount)").eq("sale_id", id).order("created_at"),
    supabase.from("cancellations").select("credit_note_number, refund_amount, reason, refund_method_code, created_at").eq("sale_id", id).maybeSingle(),
    supabase.from("approval_requests").select("id, type, amount, created_at, reason").eq("entity_id", id).eq("status", "pending"),
    supabase.from("payment_methods").select("code, name, kind").eq("active", true).order("sort_order"),
  ]);
  if (error || !data) notFound();
  const doc = data as unknown as SaleDoc;
  const sale = doc.sale;
  const items = doc.items;
  const gst = sale.document_type === "tax_invoice";
  const methodName = (c: string) => methods?.find((m) => m.code === c)?.name ?? c;
  const itemName = (sid: string) => items.find((i) => i.id === sid)?.product_name ?? "";

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title={`${gst ? "Tax invoice" : "Bill"} ${sale.invoice_number}`}
        description={`${formatDateTime(sale.sold_at)} · ${doc.cashier?.full_name ?? ""}`}
        actions={
          <>
            <Link className={buttonVariants({ variant: "ghost", size: "sm" })} href="/transactions">Back</Link>
            <a className={buttonVariants({ variant: "secondary", size: "sm" })} href={`/print/invoice/${id}?auto=1`} target="_blank" rel="noopener">Print</a>
            <a className={buttonVariants({ variant: "secondary", size: "sm" })} href={`/api/invoices/${id}/pdf`} target="_blank" rel="noopener">PDF</a>
            <SaleActions
              saleId={id}
              status={sale.status}
              refundedTotal={String(sale.refunded_total)}
              grandTotal={String(sale.grand_total)}
              items={items.map((i) => ({ id: i.id, name: i.product_name, quantity: String(i.quantity), returned: String(i.returned_qty), unit: i.unit, line_total: String(i.line_total) }))}
              methods={(methods ?? []).map((m) => ({ code: m.code, name: m.name }))}
              canCancel={s.perms.has("sales.cancel_request")}
              canRefund={s.perms.has("refunds.request")}
              hasPending={(pending ?? []).length > 0}
            />
          </>
        }
      />
      {(pending ?? []).map((p) => (
        <Notice key={p.id} tone="warning" className="mb-3">
          A {p.type.replace("_", " ")} of {formatINR(p.amount)} is waiting for approval (requested {formatDateTime(p.created_at)}).
        </Notice>
      ))}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>Items</CardTitle><StatusBadge status={sale.status} /></CardHeader>
          <Table>
            <THead><tr><TH>Item</TH><TH className="text-right">Qty</TH><TH className="text-right">Rate</TH><TH className="text-right">Disc.</TH>{gst ? <TH className="text-right">GST</TH> : null}<TH className="text-right">Amount</TH></tr></THead>
            <tbody>
              {items.map((i) => (
                <TR key={i.id}>
                  <TD>
                    {i.product_name}
                    <div className="text-[12px] text-muted">{i.sku}{i.hsn_sac ? ` · HSN ${i.hsn_sac}` : ""}</div>
                    {Number(i.returned_qty) > 0 ? <div className="text-[12px] text-danger">{formatQty(i.returned_qty)} returned</div> : null}
                  </TD>
                  <TD className="num text-right">{formatQty(i.quantity)} {i.unit}</TD>
                  <TD className="num text-right">{formatINR(i.unit_price)}</TD>
                  <TD className="num text-right">{Number(i.line_discount) + Number(i.bill_discount_share) > 0 ? formatINR(Number(i.line_discount) + Number(i.bill_discount_share)) : ""}</TD>
                  {gst ? <TD className="num text-right">{Number(i.gst_rate)}%<div className="text-[12px] text-muted">{formatINR(i.tax_amount)}</div></TD> : null}
                  <TD className="num text-right font-medium">{formatINR(i.line_total)}</TD>
                </TR>
              ))}
            </tbody>
          </Table>
        </Card>
        <div className="space-y-4">
          <Card>
            <CardHeader><CardTitle>Totals</CardTitle></CardHeader>
            <CardBody>
              <dl className="num space-y-1 text-sm">
                <Row l="Subtotal" v={formatINR(sale.gross_total)} />
                {Number(sale.discount_total) > 0 ? <Row l="Discounts" v={`− ${formatINR(sale.discount_total)}`} /> : null}
                {gst ? <Row l="Taxable value" v={formatINR(sale.taxable_total)} /> : null}
                {gst && !sale.is_inter_state ? <><Row l="CGST" v={formatINR(sale.cgst_total)} /><Row l="SGST" v={formatINR(sale.sgst_total)} /></> : null}
                {gst && sale.is_inter_state ? <Row l="IGST" v={formatINR(sale.igst_total)} /> : null}
                {Number(sale.round_off) !== 0 ? <Row l="Round off" v={formatINR(sale.round_off)} /> : null}
                <div className="flex justify-between border-t border-line pt-1 font-semibold"><dt>Total</dt><dd>{formatINR(sale.grand_total)}</dd></div>
                {Number(sale.refunded_total) > 0 ? <Row l="Refunded" v={`− ${formatINR(sale.refunded_total)}`} /> : null}
              </dl>
            </CardBody>
          </Card>
          <Card>
            <CardHeader><CardTitle>Payment</CardTitle></CardHeader>
            <CardBody className="space-y-1 text-sm">
              {doc.payments.map((p, i) => (
                <div key={i} className="flex justify-between">
                  <span>{methodName(p.method_code)}{p.reference ? <span className="text-muted"> · {p.reference}</span> : null}</span>
                  <span className="num">{formatINR(p.amount)}</span>
                </div>
              ))}
              {Number(sale.change_given) > 0 ? <div className="flex justify-between text-muted"><span>Change returned</span><span className="num">{formatINR(sale.change_given)}</span></div> : null}
            </CardBody>
          </Card>
          <Card>
            <CardHeader><CardTitle>Details</CardTitle></CardHeader>
            <CardBody className="space-y-1 text-sm">
              <p><span className="text-muted">Customer:</span> {sale.customer_name || "Walk-in"}{sale.customer_phone ? ` · ${sale.customer_phone}` : ""}</p>
              {sale.customer_gstin ? <p><span className="text-muted">GSTIN:</span> {sale.customer_gstin}</p> : null}
              <p><span className="text-muted">Place of supply:</span> {sale.place_of_supply}{sale.is_inter_state ? " (inter-state)" : ""}</p>
              {sale.source === "offline" ? <p><Badge tone="info">offline</Badge> <span className="text-muted">confirmed {formatDateTime(sale.created_at)}</span></p> : null}
            </CardBody>
          </Card>
        </div>
      </div>
      {cancellation || (refunds ?? []).length ? (
        <Card className="mt-4">
          <CardHeader><CardTitle>Reversals</CardTitle></CardHeader>
          <ul className="divide-y divide-line text-sm">
            {cancellation ? (
              <li className="px-4 py-3">
                <div className="flex justify-between"><span className="font-medium">Cancelled · credit note {cancellation.credit_note_number}</span><span className="num">{formatINR(cancellation.refund_amount)} via {methodName(cancellation.refund_method_code)}</span></div>
                <div className="text-muted">{formatDateTime(cancellation.created_at)} — {cancellation.reason}</div>
              </li>
            ) : null}
            {(refunds ?? []).map((r) => (
              <li key={r.id} className="px-4 py-3">
                <div className="flex justify-between"><span className="font-medium">Refund · credit note {r.credit_note_number}</span><span className="num">{formatINR(r.amount)} via {methodName(r.refund_method_code)}</span></div>
                <div className="text-muted">{formatDateTime(r.created_at)} — {r.reason}</div>
                <ul className="mt-1 text-[13px] text-ink-2">
                  {(r.refund_items ?? []).map((ri, k) => <li key={k}>{formatQty(ri.quantity)} × {itemName(ri.sale_item_id)} · {ri.disposition.replace("_", " ")} · {formatINR(ri.amount)}</li>)}
                </ul>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}

function Row({ l, v }: { l: string; v: string }) {
  return <div className="flex justify-between"><dt className="text-muted">{l}</dt><dd>{v}</dd></div>;
}
