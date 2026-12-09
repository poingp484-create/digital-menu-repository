import Link from "next/link";
import { notFound } from "next/navigation";
import { formatDate, formatDateTime, formatINR, formatQty, stateName } from "@pos-suite/shared";
import { requirePagePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { one } from "@/lib/utils";
import { PO_STATUS_LABEL } from "@/lib/labels";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader, Stat } from "@/components/ui/page";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyRow, Table, TD, TH, THead, TR } from "@/components/ui/table";
import { EditSupplierButton } from "../supplier-client";
import { SupplierReturnButton } from "./return-client";

export const metadata = { title: "Supplier" };

interface Summary { supplier_id: string; total_purchases: number; total_paid: number; total_return_credit: number; outstanding: number; purchases_in_period: number; receipts_in_period: number }

export default async function SupplierPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePagePermission("suppliers.manage", "purchases.manage");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const money = s.perms.has("purchases.manage");
  const supabase = await supabaseServer();
  const { data: sup } = await supabase.from("suppliers").select("*").eq("id", id).maybeSingle();
  if (!sup) notFound();

  const today = new Date();
  const yearAgo = new Date(today.getTime() - 364 * 86_400_000);
  const ymd = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(d);
  const [{ data: links }, summary, { data: orders }, { data: receipts }, { data: returns }] = await Promise.all([
    supabase.from("product_suppliers").select("supplier_sku, is_preferred, products(id, sku, name, unit, status)").eq("supplier_id", id).limit(500),
    money ? supabase.rpc("report_supplier_summary", { p_from: ymd(yearAgo), p_to: ymd(today) }) : Promise.resolve({ data: null }),
    money ? supabase.from("purchase_orders").select("id, po_number, status, order_date, expected_date").eq("supplier_id", id).order("created_at", { ascending: false }).limit(25) : Promise.resolve({ data: [] as never[] }),
    money ? supabase.from("goods_receipts").select("id, grn_number, received_at, supplier_invoice_number, grand_total, amount_paid, payment_status, purchase_orders(po_number)").eq("supplier_id", id).order("received_at", { ascending: false }).limit(50) : Promise.resolve({ data: [] as never[] }),
    money ? supabase.from("supplier_returns").select("id, return_number, created_at, status, credit_value, reason, supplier_return_items(quantity, bucket, products(name, sku))").eq("supplier_id", id).order("created_at", { ascending: false }).limit(25) : Promise.resolve({ data: [] as never[] }),
  ]);
  const m = ((summary.data ?? []) as unknown as Summary[]).find((r) => r.supplier_id === id);
  const canReturn = money && s.perms.has("inventory.adjust_request") && sup.active;

  return (
    <div>
      <PageHeader title={sup.name} description={[sup.contact_person, sup.phone, sup.email].filter(Boolean).join(" · ") || "No contact details"}
        actions={<>
          {money && sup.active ? <Button asChild variant="secondary"><Link href={`/purchases/new?supplier=${id}`}>New purchase order</Link></Button> : null}
          {canReturn ? <SupplierReturnButton supplierId={id} receipts={(receipts ?? []).map((r) => ({ id: r.id, label: `${r.grn_number} · ${formatDate(r.received_at)}` }))} /> : null}
          {s.perms.has("suppliers.manage") ? <EditSupplierButton supplier={{
            id: sup.id, name: sup.name, contact_person: sup.contact_person, phone: sup.phone, email: sup.email, address: sup.address,
            state_code: sup.state_code ?? "", gstin: sup.gstin ?? "", notes: sup.notes, active: sup.active }} /> : null}
        </>} />
      {!sup.active ? <Badge tone="neutral" className="mb-3">archived</Badge> : null}

      {money ? (
        <div className="mb-4 grid gap-3 sm:grid-cols-4">
          <Stat label="Purchases, last 12 months" value={formatINR(m?.purchases_in_period ?? 0)} sub={`${m?.receipts_in_period ?? 0} receipts`} />
          <Stat label="All purchases (incl. GST)" value={formatINR(m?.total_purchases ?? 0)} />
          <Stat label="Paid / return credit" value={formatINR(m?.total_paid ?? 0)} sub={`Credit ${formatINR(m?.total_return_credit ?? 0)}`} />
          <Stat label="Outstanding" value={formatINR(m?.outstanding ?? 0)} tone={Number(m?.outstanding ?? 0) > 0 ? "warning" : undefined} />
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader><CardTitle>Details</CardTitle></CardHeader>
          <CardBody className="space-y-1.5 text-sm">
            <p><span className="text-muted">GSTIN:</span> {sup.gstin ?? "—"}</p>
            <p><span className="text-muted">State:</span> {sup.state_code ? `${sup.state_code} · ${stateName(sup.state_code)}` : "—"}</p>
            <p className="whitespace-pre-line"><span className="text-muted">Address:</span> {sup.address || "—"}</p>
            {sup.notes ? <p className="whitespace-pre-line"><span className="text-muted">Notes:</span> {sup.notes}</p> : null}
          </CardBody>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>Products from this supplier</CardTitle><span className="text-xs text-muted">Link products from the Products page</span></CardHeader>
          <Table>
            <THead><tr><TH>Product</TH><TH>Supplier code</TH><TH>Preferred</TH></tr></THead>
            <tbody>
              {(links ?? []).length === 0 ? <EmptyRow colSpan={3}>No products linked yet.</EmptyRow> : null}
              {(links ?? []).map((l, i) => {
                const p = one(l.products);
                return <TR key={i}><TD>{p?.name} <span className="text-[12px] text-muted">{p?.sku}</span>{p?.status === "archived" ? <Badge className="ml-1">archived</Badge> : null}</TD><TD>{l.supplier_sku || "—"}</TD><TD>{l.is_preferred ? <Badge tone="accent">preferred</Badge> : ""}</TD></TR>;
              })}
            </tbody>
          </Table>
        </Card>
      </div>

      {money ? (
        <div className="mt-4 grid gap-4 xl:grid-cols-2">
          <Card>
            <CardHeader><CardTitle>Goods received</CardTitle></CardHeader>
            <Table>
              <THead><tr><TH>GRN</TH><TH>Received</TH><TH>Invoice</TH><TH className="text-right">Total</TH><TH className="text-right">Paid</TH><TH>Payment</TH></tr></THead>
              <tbody>
                {(receipts ?? []).length === 0 ? <EmptyRow colSpan={6}>Nothing received yet.</EmptyRow> : null}
                {(receipts ?? []).map((r) => (
                  <TR key={r.id}>
                    <TD><Link className="font-medium hover:text-accent hover:underline" href={`/receiving/${r.id}`}>{r.grn_number}</Link>{one(r.purchase_orders)?.po_number ? <div className="text-[12px] text-muted">{one(r.purchase_orders)?.po_number}</div> : null}</TD>
                    <TD className="text-ink-2">{formatDateTime(r.received_at)}</TD><TD>{r.supplier_invoice_number || "—"}</TD>
                    <TD className="num text-right">{formatINR(r.grand_total)}</TD><TD className="num text-right">{formatINR(r.amount_paid)}</TD>
                    <TD><StatusBadge status={r.payment_status} /></TD>
                  </TR>
                ))}
              </tbody>
            </Table>
          </Card>
          <div className="space-y-4">
            <Card>
              <CardHeader><CardTitle>Purchase orders</CardTitle></CardHeader>
              <Table>
                <THead><tr><TH>PO</TH><TH>Order date</TH><TH>Expected</TH><TH>Status</TH></tr></THead>
                <tbody>
                  {(orders ?? []).length === 0 ? <EmptyRow colSpan={4}>No purchase orders.</EmptyRow> : null}
                  {(orders ?? []).map((o) => (
                    <TR key={o.id}>
                      <TD><Link className="font-medium hover:text-accent hover:underline" href={`/purchases/${o.id}`}>{o.po_number}</Link></TD>
                      <TD>{formatDate(o.order_date)}</TD><TD>{o.expected_date ? formatDate(o.expected_date) : "—"}</TD>
                      <TD><StatusBadge status={o.status} /><span className="sr-only">{PO_STATUS_LABEL[o.status]}</span></TD>
                    </TR>
                  ))}
                </tbody>
              </Table>
            </Card>
            <Card>
              <CardHeader><CardTitle>Returns to supplier</CardTitle></CardHeader>
              <Table>
                <THead><tr><TH>Return</TH><TH>Products</TH><TH className="text-right">Credit</TH><TH>Status</TH></tr></THead>
                <tbody>
                  {(returns ?? []).length === 0 ? <EmptyRow colSpan={4}>No returns.</EmptyRow> : null}
                  {(returns ?? []).map((r) => (
                    <TR key={r.id}>
                      <TD className="font-medium">{r.return_number}<div className="text-[12px] font-normal text-muted">{formatDateTime(r.created_at)}</div></TD>
                      <TD className="text-[13px]">
                        {r.supplier_return_items.map((it, i) => { const p = one(it.products); return <div key={i}>{formatQty(it.quantity)} × {p?.name}{it.bucket === "damaged" ? " (damaged)" : ""}</div>; })}
                        <div className="text-[12px] text-muted">{r.reason}</div>
                      </TD>
                      <TD className="num text-right">{r.credit_value == null ? "—" : formatINR(r.credit_value)}</TD>
                      <TD><StatusBadge status={r.status} /></TD>
                    </TR>
                  ))}
                </tbody>
              </Table>
            </Card>
          </div>
        </div>
      ) : null}
    </div>
  );
}
