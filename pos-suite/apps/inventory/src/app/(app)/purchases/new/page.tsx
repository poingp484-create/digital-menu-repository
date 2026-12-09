import { requirePagePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { Notice, PageHeader } from "@/components/ui/page";
import { PurchaseOrderForm, type PoLine } from "../po-form";

export const metadata = { title: "New purchase order" };
const UUID = /^[0-9a-f-]{36}$/i;

export default async function NewPurchasePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePagePermission("purchases.manage");
  const sp = await searchParams;
  if (!s.perms.has("products.view_cost")) {
    return <div><PageHeader title="New purchase order" /><Notice tone="warning">Purchase orders contain purchase costs. Ask an owner to give your role permission to see product costs.</Notice></div>;
  }
  const supabase = await supabaseServer();
  const supplier = typeof sp.supplier === "string" && UUID.test(sp.supplier) ? sp.supplier : "";
  // ?items=productId:qty,productId:qty (from reorder suggestions)
  const wanted = (typeof sp.items === "string" ? sp.items.split(",") : []).slice(0, 200)
    .map((x) => x.split(":")).filter(([id, q]) => UUID.test(id ?? "") && /^\d+(\.\d{1,3})?$/.test(q ?? "")) as [string, string][];
  const ids = wanted.map(([id]) => id);
  const [{ data: suppliers }, { data: prods }, { data: costs }, { data: inv }, { data: links }] = await Promise.all([
    supabase.from("suppliers").select("id, name").eq("active", true).order("name"),
    ids.length ? supabase.from("products").select("id, sku, name, unit, allow_fractional_qty, gst_rate").in("id", ids).eq("status", "active") : Promise.resolve({ data: [] as never[] }),
    ids.length ? supabase.from("product_costs").select("product_id, average_cost, last_purchase_cost").in("product_id", ids) : Promise.resolve({ data: [] as never[] }),
    ids.length ? supabase.from("inventory").select("product_id, qty_available").in("product_id", ids) : Promise.resolve({ data: [] as never[] }),
    ids.length && !supplier ? supabase.from("product_suppliers").select("supplier_id").in("product_id", ids).eq("is_preferred", true) : Promise.resolve({ data: [] as never[] }),
  ]);
  const lines: PoLine[] = wanted.flatMap(([id, q]) => {
    const p = (prods ?? []).find((x) => x.id === id);
    if (!p) return [];
    const c = (costs ?? []).find((x) => x.product_id === id);
    const cost = c?.last_purchase_cost ?? c?.average_cost ?? null;
    const qty = p.allow_fractional_qty ? q : String(Math.ceil(Number(q)));
    return [{ product_id: id, sku: p.sku, name: p.name, unit: p.unit, allow_fractional_qty: p.allow_fractional_qty, quantity: Number(qty) > 0 ? qty : "",
      unit_cost: cost == null || Number(cost) === 0 ? "" : String(Number(cost)), gst_rate: String(Number(p.gst_rate)),
      available: (inv ?? []).filter((r) => r.product_id === id).reduce((t, r) => t + Number(r.qty_available), 0), suggested: true }];
  });
  // If every reorder product has the same preferred supplier, pick it.
  const preferred = [...new Set((links ?? []).map((l) => l.supplier_id))];
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  return (
    <div>
      <PageHeader title="New purchase order" description="Order goods from a supplier. Stock does not change until the goods are received." />
      <PurchaseOrderForm suppliers={suppliers ?? []} today={today}
        initial={{ supplier_id: supplier || (preferred.length === 1 ? preferred[0] : ""), expected_date: "", notes: "", lines }} />
    </div>
  );
}
