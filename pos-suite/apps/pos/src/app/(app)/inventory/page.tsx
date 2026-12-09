import { dec, formatDateTime, formatINR, formatQty } from "@pos-suite/shared";
import { requirePagePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { one } from "@/lib/utils";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Notice, PageHeader, Stat } from "@/components/ui/page";
import { Badge } from "@/components/ui/badge";
import { EmptyRow, Table, TD, TH, THead, TR } from "@/components/ui/table";

export const metadata = { title: "Inventory Overview" };

const MOVEMENT_LABELS: Record<string, string> = {
  opening_stock: "Opening stock", purchase_receipt: "Goods received", sale: "Sale", sale_cancellation: "Sale cancelled",
  customer_return_restock: "Return to stock", customer_return_damaged: "Return (damaged)", customer_return_inspection: "Return (inspection)",
  inspection_release: "Inspection result", damage_writeoff: "Damage write-off", damaged_disposal: "Damaged disposed",
  adjustment_increase: "Adjustment +", adjustment_decrease: "Adjustment −",
};

/**
 * Read-only stock view inside the POS. Receiving, counts, adjustments and
 * write-offs are done in the Inventory app on the same database.
 */
export default async function InventoryPage() {
  const s = await requirePagePermission("inventory.view");
  const supabase = await supabaseServer();
  const viewCost = s.perms.has("products.view_cost") && s.perms.has("inventory.valuation");
  const viewMoves = s.perms.has("inventory.view_movements");

  type P = { id: string; sku: string; name: string; unit: string; min_stock_level: number; reorder_quantity: number; inventory: unknown };
  const products: P[] = [];
  for (let from = 0; ; from += 1000) {
    const { data } = await supabase.from("products")
      .select("id, sku, name, unit, min_stock_level, reorder_quantity, inventory(qty_on_hand, qty_available, qty_reserved, qty_damaged, qty_pending_inspection)")
      .eq("status", "active").eq("track_inventory", true).order("name").range(from, from + 999);
    products.push(...((data ?? []) as P[]));
    if (!data || data.length < 1000) break;
  }
  type Inv = { qty_on_hand: number; qty_available: number; qty_reserved: number; qty_damaged: number; qty_pending_inspection: number };
  const rows = products.map((p) => ({ ...p, inv: one(p.inventory as Inv | Inv[] | null) }));

  const [{ data: costs }, { data: moves }] = await Promise.all([
    viewCost ? supabase.from("product_costs").select("product_id, average_cost").limit(20000) : Promise.resolve({ data: [] as { product_id: string; average_cost: number }[] }),
    viewMoves ? supabase.from("inventory_movements").select("id, product_id, movement_type, bucket, quantity, resulting_qty, reference_number, created_at").order("created_at", { ascending: false }).limit(25) : Promise.resolve({ data: [] as never[] }),
  ]);
  const costOf = new Map((costs ?? []).map((c) => [c.product_id, Number(c.average_cost)]));
  const out = rows.filter((r) => r.inv && Number(r.inv.qty_available) <= 0);
  const low = rows.filter((r) => r.inv && Number(r.inv.qty_available) > 0 && Number(r.inv.qty_available) <= Number(r.min_stock_level));
  const damaged = rows.reduce((a, r) => a.plus(r.inv?.qty_damaged ?? 0), dec(0));
  const inspection = rows.reduce((a, r) => a.plus(r.inv?.qty_pending_inspection ?? 0), dec(0));
  const value = rows.reduce((a, r) => a.plus(dec(r.inv?.qty_on_hand ?? 0).times(costOf.get(r.id) ?? 0)), dec(0));
  const name = (id: string) => rows.find((r) => r.id === id)?.name ?? "";
  const attention = [...out, ...low].slice(0, 100);

  return (
    <div className="space-y-5">
      <PageHeader title="Inventory Overview" description="Live stock from the shared database. Stock changes are made in the Inventory app." />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Stocked products" value={rows.length} />
        <Stat label="Out of stock" value={out.length} tone={out.length ? "danger" : undefined} />
        <Stat label="Low stock" value={low.length} tone={low.length ? "warning" : undefined} />
        <Stat label="Damaged / inspection" value={`${formatQty(damaged)} / ${formatQty(inspection)}`} sub="units held aside" />
        {viewCost ? <Stat label="Stock value (avg. cost)" value={formatINR(value)} /> : null}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Needs attention</CardTitle></CardHeader>
          <Table>
            <THead><tr><TH>Product</TH><TH className="text-right">Available</TH><TH className="text-right">Alert at</TH><TH className="text-right">Reorder</TH></tr></THead>
            <tbody>
              {attention.length === 0 ? <EmptyRow colSpan={4}>All products are above their low-stock level.</EmptyRow> : null}
              {attention.map((r) => (
                <TR key={r.id}>
                  <TD>{r.name}<div className="text-[12px] text-muted">{r.sku}</div></TD>
                  <TD className="num text-right">{Number(r.inv!.qty_available) <= 0 ? <Badge tone="danger">out</Badge> : `${formatQty(r.inv!.qty_available)} ${r.unit}`}</TD>
                  <TD className="num text-right text-ink-2">{formatQty(r.min_stock_level)}</TD>
                  <TD className="num text-right text-ink-2">{Number(r.reorder_quantity) > 0 ? formatQty(r.reorder_quantity) : "—"}</TD>
                </TR>
              ))}
            </tbody>
          </Table>
        </Card>
        <Card>
          <CardHeader><CardTitle>Recent stock movements</CardTitle></CardHeader>
          {!viewMoves ? <Notice tone="info" className="m-4">You do not have permission to see stock movements.</Notice> : (
            <Table>
              <THead><tr><TH>When</TH><TH>Product</TH><TH>Movement</TH><TH className="text-right">Qty</TH><TH className="text-right">After</TH></tr></THead>
              <tbody>
                {(moves ?? []).length === 0 ? <EmptyRow colSpan={5}>No movements yet.</EmptyRow> : null}
                {(moves ?? []).map((m) => (
                  <TR key={m.id}>
                    <TD className="whitespace-nowrap text-ink-2">{formatDateTime(m.created_at)}</TD>
                    <TD>{name(m.product_id)}{m.reference_number ? <div className="text-[12px] text-muted">{m.reference_number}</div> : null}</TD>
                    <TD className="text-ink-2">{MOVEMENT_LABELS[m.movement_type] ?? m.movement_type}{m.bucket !== "on_hand" ? <span className="text-muted"> ({String(m.bucket).replace("_", " ")})</span> : null}</TD>
                    <TD className={`num text-right ${Number(m.quantity) < 0 ? "text-danger" : "text-success"}`}>{Number(m.quantity) > 0 ? "+" : ""}{formatQty(m.quantity)}</TD>
                    <TD className="num text-right">{formatQty(m.resulting_qty)}</TD>
                  </TR>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      </div>
      <Card>
        <CardHeader><CardTitle>All stock</CardTitle></CardHeader>
        <Table>
          <THead><tr><TH>Product</TH><TH className="text-right">On hand</TH><TH className="text-right">Reserved</TH><TH className="text-right">Available</TH><TH className="text-right">Damaged</TH><TH className="text-right">Inspection</TH>{viewCost ? <TH className="text-right">Value</TH> : null}</tr></THead>
          <tbody>
            {rows.length === 0 ? <EmptyRow colSpan={viewCost ? 7 : 6}>No stocked products.</EmptyRow> : null}
            {rows.map((r) => (
              <TR key={r.id}>
                <TD>{r.name}<div className="text-[12px] text-muted">{r.sku}</div></TD>
                <TD className="num text-right">{formatQty(r.inv?.qty_on_hand ?? 0)}</TD>
                <TD className="num text-right text-ink-2">{formatQty(r.inv?.qty_reserved ?? 0)}</TD>
                <TD className="num text-right font-medium">{formatQty(r.inv?.qty_available ?? 0)} {r.unit}</TD>
                <TD className="num text-right text-ink-2">{formatQty(r.inv?.qty_damaged ?? 0)}</TD>
                <TD className="num text-right text-ink-2">{formatQty(r.inv?.qty_pending_inspection ?? 0)}</TD>
                {viewCost ? <TD className="num text-right">{formatINR(dec(r.inv?.qty_on_hand ?? 0).times(costOf.get(r.id) ?? 0).toFixed(2))}</TD> : null}
              </TR>
            ))}
          </tbody>
        </Table>
      </Card>
    </div>
  );
}
