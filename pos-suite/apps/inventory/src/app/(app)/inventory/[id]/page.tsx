import Link from "next/link";
import { notFound } from "next/navigation";
import { formatDateTime, formatINR, formatQty } from "@pos-suite/shared";
import { requirePagePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { MOVEMENT_LABEL } from "@/lib/labels";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Notice, PageHeader, Stat } from "@/components/ui/page";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { EmptyRow, Table, TD, TH, THead, TR } from "@/components/ui/table";
import { LiveRefresh } from "@/components/inventory/live-refresh";
import { StockActions } from "./stock-actions";

export const metadata = { title: "Product stock" };
export const dynamic = "force-dynamic";

const SOURCE_LABEL: Record<string, string> = {
  product_created: "Product created", opening_stock: "Opening stock", purchase_receipt: "Goods receipt", manual: "Manual change", approval: "Approved change",
};

export default async function ProductStockPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePagePermission("inventory.view");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await supabaseServer();
  const { data: p } = await supabase.from("products").select("id, sku, barcode, name, unit, allow_fractional_qty, min_stock_level, reorder_quantity, status, track_inventory, selling_price, product_categories(name)").eq("id", id).maybeSingle();
  if (!p) notFound();
  const viewMoves = s.perms.has("inventory.view_movements");
  const viewCost = s.perms.has("products.view_cost");

  const [{ data: inv }, { data: moves }, { data: cost }, { data: costHist }, { data: staff }, { data: openCount }, { data: pendingAdj }] = await Promise.all([
    supabase.from("inventory").select("qty_on_hand, qty_reserved, qty_available, qty_damaged, qty_pending_inspection, updated_at").eq("product_id", id),
    viewMoves ? supabase.from("inventory_movements").select("id, created_at, movement_type, bucket, quantity, previous_qty, resulting_qty, reference_number, reason, created_by").eq("product_id", id).order("created_at", { ascending: false }).order("id").limit(50) : Promise.resolve({ data: null }),
    viewCost ? supabase.from("product_costs").select("average_cost, last_purchase_cost").eq("product_id", id).maybeSingle() : Promise.resolve({ data: null }),
    viewCost ? supabase.from("product_cost_history").select("previous_cost, new_cost, source, created_at").eq("product_id", id).order("created_at", { ascending: false }).limit(10) : Promise.resolve({ data: null }),
    supabase.from("staff_directory").select("id, full_name"),
    supabase.from("stock_count_items").select("stock_counts(id, count_number)").eq("product_id", id).eq("is_active", true).limit(1),
    supabase.from("stock_adjustments").select("adjustment_number, quantity, status").eq("product_id", id).eq("status", "pending_approval").limit(5),
  ]);
  const sum = (k: "qty_on_hand" | "qty_reserved" | "qty_available" | "qty_damaged" | "qty_pending_inspection") => (inv ?? []).reduce((t, r) => t + Number(r[k]), 0);
  const avail = sum("qty_available");
  const min = Number(p.min_stock_level);
  const who = (uid: string | null) => staff?.find((u) => u.id === uid)?.full_name ?? "—";
  const count = openCount?.[0]?.stock_counts as unknown as { id: string; count_number: string } | null;
  const moveCosts = viewMoves && viewCost && moves?.length
    ? (await supabase.from("inventory_movement_costs").select("id, unit_cost").in("id", moves.map((m) => m.id))).data ?? []
    : [];
  const unitCost = new Map(moveCosts.map((m) => [m.id, m.unit_cost]));
  const cat = (p.product_categories as unknown as { name: string } | null)?.name;

  return (
    <div>
      <PageHeader title={p.name} description={`${p.sku}${p.barcode ? ` · ${p.barcode}` : ""}${cat ? ` · ${cat}` : ""} · sold per ${p.unit}`}
        actions={<><LiveRefresh tables={["inventory"]} filter={{ table: "inventory", column: "product_id", value: id }} />
          {p.track_inventory && p.status === "active" ? <StockActions product={{ id: p.id, name: p.name, unit: p.unit, allow_fractional_qty: p.allow_fractional_qty }}
            stock={{ on_hand: sum("qty_on_hand"), available: avail, damaged: sum("qty_damaged"), inspection: sum("qty_pending_inspection") }}
            can={{ adjust: s.perms.has("inventory.adjust_request"), damage: s.perms.has("inventory.damage_report"), dispose: s.perms.has("approvals.decide"), release: s.perms.has("inventory.receive") }} /> : null}
        </>} />
      {!p.track_inventory ? <Notice tone="info" className="mb-3">Stock is not tracked for this product (for example a service). The POS sells it without checking stock.</Notice> : null}
      {p.status !== "active" ? <Notice tone="warning" className="mb-3">This product is archived.</Notice> : null}
      {count ? <Notice tone="info" className="mb-3">Part of stock count <Link className="underline" href={`/counts/${count.id}`}>{count.count_number}</Link>. Adjustments wait until the count is finished.</Notice> : null}
      {(pendingAdj ?? []).length ? <Notice tone="warning" className="mb-3">Waiting for approval: {(pendingAdj ?? []).map((a) => `${a.adjustment_number} (${Number(a.quantity) > 0 ? "+" : ""}${formatQty(a.quantity)})`).join(", ")}. Stock changes only when approved.</Notice> : null}

      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label="Sellable" value={formatQty(avail)} tone={avail <= 0 ? "danger" : avail <= min ? "warning" : undefined} sub={avail <= 0 ? "out of stock" : avail <= min ? "low" : undefined} />
        <Stat label="On hand" value={formatQty(sum("qty_on_hand"))} />
        <Stat label="Reserved" value={formatQty(sum("qty_reserved"))} />
        <Stat label="Damaged" value={formatQty(sum("qty_damaged"))} />
        <Stat label="For inspection" value={formatQty(sum("qty_pending_inspection"))} sub="customer returns" />
        <Stat label="Min / reorder" value={`${formatQty(min)} / ${formatQty(p.reorder_quantity)}`} />
      </div>
      {viewCost && cost ? (
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <Stat label="Weighted average cost" value={formatINR(cost.average_cost)} sub={`Last purchase ${cost.last_purchase_cost == null ? "—" : formatINR(cost.last_purchase_cost)}`} />
          <Stat label="Stock value at cost" value={formatINR(Number(cost.average_cost) * sum("qty_on_hand"))} sub="on hand × average cost" />
          <Stat label="Selling price" value={formatINR(p.selling_price)} />
        </div>
      ) : null}

      <div className={`mt-4 grid gap-4 ${viewCost ? "xl:grid-cols-3" : ""}`}>
        {viewMoves ? (
          <Card className="xl:col-span-2">
            <CardHeader><CardTitle>Recent stock movements</CardTitle><Link className="text-xs text-accent hover:underline" href={`/movements?product=${id}`}>Full history</Link></CardHeader>
            <Table>
              <THead><tr><TH>Time</TH><TH>Type</TH><TH>Stock</TH><TH className="text-right">Change</TH><TH className="text-right">After</TH>{viewCost ? <TH className="text-right">Unit cost</TH> : null}<TH>Reference</TH><TH>By</TH></tr></THead>
              <tbody>
                {(moves ?? []).length === 0 ? <EmptyRow colSpan={8}>No movements yet.</EmptyRow> : null}
                {(moves ?? []).map((m) => (
                  <TR key={m.id}>
                    <TD className="whitespace-nowrap text-ink-2">{formatDateTime(m.created_at)}</TD>
                    <TD>{MOVEMENT_LABEL[m.movement_type] ?? m.movement_type}{m.reason ? <div className="max-w-56 truncate text-[12px] text-muted" title={m.reason}>{m.reason}</div> : null}</TD>
                    <TD className="text-ink-2">{m.bucket.replaceAll("_", " ")}</TD>
                    <TD className={`num text-right ${Number(m.quantity) < 0 ? "text-danger" : "text-success"}`}>{Number(m.quantity) > 0 ? "+" : ""}{formatQty(m.quantity)}</TD>
                    <TD className="num text-right">{formatQty(m.resulting_qty)}</TD>
                    {viewCost ? <TD className="num text-right">{unitCost.get(m.id) == null ? "—" : formatINR(unitCost.get(m.id)!)}</TD> : null}
                    <TD className="text-ink-2">{m.reference_number ?? "—"}</TD>
                    <TD className="text-ink-2">{who(m.created_by)}</TD>
                  </TR>
                ))}
              </tbody>
            </Table>
          </Card>
        ) : <Notice tone="info">You can see current stock but not the movement history.</Notice>}
        {viewCost ? (
          <Card>
            <CardHeader><CardTitle>Cost history</CardTitle></CardHeader>
            <Table>
              <THead><tr><TH>When</TH><TH>Source</TH><TH className="text-right">Average cost</TH></tr></THead>
              <tbody>
                {(costHist ?? []).length === 0 ? <EmptyRow colSpan={3}>No cost changes.</EmptyRow> : null}
                {(costHist ?? []).map((c, i) => (
                  <TR key={i}><TD className="text-ink-2">{formatDateTime(c.created_at)}</TD><TD>{SOURCE_LABEL[c.source] ?? c.source}</TD>
                    <TD className="num text-right">{c.previous_cost == null ? "" : <span className="text-muted">{formatINR(c.previous_cost)} → </span>}{formatINR(c.new_cost)}</TD></TR>
                ))}
              </tbody>
            </Table>
          </Card>
        ) : null}
      </div>
      <p className="mt-2 text-xs text-muted"><StatusBadge status={p.status} /> Stock changes only through recorded movements (sales, receipts, approved adjustments, counts, damage). Movements are never edited or deleted.</p>
    </div>
  );
}
