import { notFound, redirect } from "next/navigation";
import { requirePagePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { one } from "@/lib/utils";
import { Notice, PageHeader } from "@/components/ui/page";
import { PurchaseOrderForm } from "../../po-form";

export const metadata = { title: "Edit purchase order" };

export default async function EditPurchasePage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePagePermission("purchases.manage");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  if (!s.perms.has("products.view_cost")) return <Notice tone="warning">You need permission to see product costs to edit purchase orders.</Notice>;
  const supabase = await supabaseServer();
  const [{ data: po }, { data: suppliers }] = await Promise.all([
    supabase.from("purchase_orders").select("id, po_number, status, supplier_id, expected_date, notes, purchase_order_items(line_no, product_id, ordered_qty, unit_cost, gst_rate, products(sku, name, unit, allow_fractional_qty))").eq("id", id).maybeSingle(),
    supabase.from("suppliers").select("id, name").eq("active", true).order("name"),
  ]);
  if (!po) notFound();
  if (po.status !== "draft") redirect(`/purchases/${id}`);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  return (
    <div>
      <PageHeader title={`Edit ${po.po_number}`} description="Only draft orders can be changed." />
      <PurchaseOrderForm suppliers={suppliers ?? []} today={today} initial={{
        id: po.id, supplier_id: po.supplier_id, expected_date: po.expected_date && po.expected_date >= today ? po.expected_date : "", notes: po.notes,
        lines: [...po.purchase_order_items].sort((a, b) => a.line_no - b.line_no).map((i) => {
          const p = one(i.products)!;
          return { product_id: i.product_id, sku: p.sku, name: p.name, unit: p.unit, allow_fractional_qty: p.allow_fractional_qty,
            quantity: String(Number(i.ordered_qty)), unit_cost: String(Number(i.unit_cost)), gst_rate: String(Number(i.gst_rate)) };
        }),
      }} />
    </div>
  );
}
