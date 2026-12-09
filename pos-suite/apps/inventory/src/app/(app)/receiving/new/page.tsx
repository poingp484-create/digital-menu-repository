import { notFound } from "next/navigation";
import { requirePagePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { Notice, PageHeader } from "@/components/ui/page";
import { ReceiptForm, type ReceiptLine } from "./receipt-form";

export const metadata = { title: "Receive goods" };

export default async function NewReceiptPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePagePermission("inventory.receive");
  const sp = await searchParams;
  const poId = typeof sp.po === "string" && /^[0-9a-f-]{36}$/i.test(sp.po) ? sp.po : "";
  const purch = s.perms.has("purchases.manage");
  const viewCost = s.perms.has("products.view_cost");
  const supabase = await supabaseServer();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

  if (!poId) {
    if (!purch || !viewCost) {
      return <div><PageHeader title="Receive goods" /><Notice tone="warning">Receiving without a purchase order records purchase costs, so it needs purchase and cost permission. Receive against an open order instead.</Notice></div>;
    }
    const { data: suppliers } = await supabase.from("suppliers").select("id, name").eq("active", true).order("name");
    return (
      <div>
        <PageHeader title="Receive goods without an order" description="For deliveries that were not ordered through the system. Enter what arrived and its invoice cost." />
        <ReceiptForm mode="direct" suppliers={suppliers ?? []} lines={[]} canCost today={today} tenantId={s.user.tenant_id} canSeeReceipt={purch} />
      </div>
    );
  }

  const { data: open } = await supabase.rpc("receiving_open_orders");
  const po = (open ?? []).find((o) => o.id === poId);
  if (!po) {
    return <div><PageHeader title="Receive goods" /><Notice tone="warning">This purchase order is not open for receiving (it may be a draft, fully received, closed or cancelled).</Notice></div>;
  }
  const { data: rows, error } = await supabase.rpc("receiving_order_lines", { p_po_id: poId });
  if (error || !rows) notFound();
  // Order costs are shown only to people who may see costs (they can correct the invoice price).
  const costs = purch && viewCost
    ? (await supabase.from("purchase_order_items").select("id, unit_cost, gst_rate").eq("purchase_order_id", poId)).data ?? []
    : [];
  const lines: ReceiptLine[] = rows.map((r) => {
    const c = costs.find((x) => x.id === r.po_item_id);
    return {
      product_id: r.product_id, po_item_id: r.po_item_id, sku: r.sku, barcode: r.barcode, name: r.name, unit: r.unit, allow_fractional_qty: r.allow_fractional_qty,
      ordered: Number(r.ordered_qty), already: Number(r.received_qty), remaining: Number(r.remaining_qty),
      received: "", rejected: "", reject_reason: "", unit_cost: c ? String(Number(c.unit_cost)) : "", gst_rate: c ? String(Number(c.gst_rate)) : "",
    };
  });
  return (
    <div>
      <PageHeader title={`Receive ${po.po_number}`} description={`${po.supplier_name}. Count what arrived; refuse anything damaged or wrong with a reason.`} />
      <ReceiptForm mode="po" poId={poId} lines={lines} canCost={purch && viewCost} today={today} tenantId={s.user.tenant_id} canSeeReceipt={purch} />
    </div>
  );
}
