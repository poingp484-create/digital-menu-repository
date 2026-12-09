import Link from "next/link";
import { notFound } from "next/navigation";
import { formatDate, formatDateTime, formatINR, formatQty } from "@pos-suite/shared";
import { requirePagePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { one } from "@/lib/utils";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader, Stat } from "@/components/ui/page";
import { StatusBadge } from "@/components/ui/badge";
import { EmptyRow, Table, TD, TH, THead, TR } from "@/components/ui/table";
import { RecordPaymentButton } from "./payment-client";

export const metadata = { title: "Goods receipt" };
const METHOD: Record<string, string> = { cash: "Cash", bank_transfer: "Bank transfer", upi: "UPI", cheque: "Cheque", card: "Card", other: "Other" };

export default async function ReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePagePermission("purchases.manage");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await supabaseServer();
  const [{ data: g }, { data: pays }, { data: staff }] = await Promise.all([
    supabase.from("goods_receipts").select("*, suppliers(id, name), purchase_orders(id, po_number), goods_receipt_items(line_no, received_qty, accepted_qty, rejected_qty, reject_reason, unit_cost, gst_rate, line_value, line_tax, products(id, sku, name, unit))").eq("id", id).maybeSingle(),
    supabase.from("supplier_payments").select("id, amount, method, reference, paid_on, note, created_by, created_at").eq("goods_receipt_id", id).order("created_at"),
    supabase.from("staff_directory").select("id, full_name"),
  ]);
  if (!g) notFound();
  const who = (uid: string | null) => staff?.find((u) => u.id === uid)?.full_name ?? "—";
  const attachment = g.attachment_path ? (await supabase.storage.from("purchase-invoices").createSignedUrl(g.attachment_path, 600)).data?.signedUrl : null;
  const due = Math.round((Number(g.grand_total) - Number(g.amount_paid)) * 100) / 100;
  const items = [...g.goods_receipt_items].sort((a, b) => a.line_no - b.line_no);
  const sup = one(g.suppliers)!;
  const po = one(g.purchase_orders);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

  return (
    <div>
      <PageHeader title={`Goods receipt ${g.grn_number}`} description={`${sup.name} · received ${formatDateTime(g.received_at)} by ${who(g.received_by)}`}
        actions={due > 0 ? <RecordPaymentButton receiptId={id} due={due} today={today} /> : null} />
      <div className="grid gap-3 sm:grid-cols-4">
        <Stat label="Taxable value" value={formatINR(g.subtotal)} sub="accepted units × cost" />
        <Stat label="GST" value={formatINR(g.tax_total)} />
        <Stat label="Total" value={formatINR(g.grand_total)} />
        <Stat label="Still to pay" value={formatINR(due)} tone={due > 0 ? "warning" : "success"} sub={<StatusBadge status={g.payment_status} />} />
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <Table>
            <THead><tr><TH>Product</TH><TH className="text-right">Delivered</TH><TH className="text-right">Rejected</TH><TH className="text-right">Accepted</TH><TH className="text-right">Unit cost</TH><TH className="text-right">GST</TH><TH className="text-right">Value</TH></tr></THead>
            <tbody>
              {items.map((i) => {
                const p = one(i.products)!;
                return (
                  <TR key={i.line_no}>
                    <TD><Link className="hover:underline" href={`/inventory/${p.id}`}>{p.name}</Link><div className="text-[12px] text-muted">{p.sku}</div>
                      {Number(i.rejected_qty) > 0 ? <div className="text-[12px] text-danger">Rejected: {i.reject_reason}</div> : null}</TD>
                    <TD className="num text-right">{formatQty(i.received_qty)}</TD>
                    <TD className={`num text-right ${Number(i.rejected_qty) ? "text-danger" : "text-muted"}`}>{formatQty(i.rejected_qty)}</TD>
                    <TD className="num text-right font-medium">{formatQty(i.accepted_qty)} {p.unit}</TD>
                    <TD className="num text-right">{formatINR(i.unit_cost)}</TD>
                    <TD className="num text-right">{Number(i.gst_rate)}%</TD>
                    <TD className="num text-right">{formatINR(i.line_value)}</TD>
                  </TR>
                );
              })}
            </tbody>
          </Table>
        </Card>
        <Card>
          <CardHeader><CardTitle>Details</CardTitle></CardHeader>
          <CardBody className="space-y-1.5 text-sm">
            <p><span className="text-muted">Supplier:</span> <Link className="hover:underline" href={`/suppliers/${sup.id}`}>{sup.name}</Link></p>
            <p><span className="text-muted">Purchase order:</span> {po ? <Link className="hover:underline" href={`/purchases/${po.id}`}>{po.po_number}</Link> : "none (direct receipt)"}</p>
            <p><span className="text-muted">Invoice:</span> {g.supplier_invoice_number || "—"}{g.supplier_invoice_date ? ` dated ${formatDate(g.supplier_invoice_date)}` : ""}</p>
            <p><span className="text-muted">Invoice copy:</span> {attachment ? <a className="text-accent underline" href={attachment} target="_blank" rel="noreferrer">Open (link valid 10 minutes)</a> : g.attachment_path ? "stored, but you cannot open it" : "none"}</p>
            {g.notes ? <p className="whitespace-pre-line"><span className="text-muted">Notes:</span> {g.notes}</p> : null}
          </CardBody>
        </Card>
      </div>
      <Card className="mt-4">
        <CardHeader><CardTitle>Payments to supplier</CardTitle></CardHeader>
        <Table>
          <THead><tr><TH>Paid on</TH><TH>Method</TH><TH>Reference</TH><TH className="text-right">Amount</TH><TH>Recorded by</TH><TH>Note</TH></tr></THead>
          <tbody>
            {(pays ?? []).length === 0 ? <EmptyRow colSpan={6}>No payments recorded.</EmptyRow> : null}
            {(pays ?? []).map((p) => (
              <TR key={p.id}><TD>{formatDate(p.paid_on)}</TD><TD>{METHOD[p.method] ?? p.method}</TD><TD>{p.reference || "—"}</TD>
                <TD className="num text-right">{formatINR(p.amount)}</TD><TD className="text-ink-2">{who(p.created_by)} · {formatDateTime(p.created_at)}</TD><TD className="text-ink-2">{p.note}</TD></TR>
            ))}
          </tbody>
        </Table>
      </Card>
      <p className="mt-2 text-xs text-muted">Receipts are permanent records. To send goods back, create a return from the supplier page; stock and credit are recorded separately.</p>
    </div>
  );
}
