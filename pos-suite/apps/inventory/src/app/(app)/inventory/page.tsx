import Link from "next/link";
import { formatQty } from "@pos-suite/shared";
import { requirePagePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { fetchAll } from "@/lib/reports";
import { Card } from "@/components/ui/card";
import { Notice, PageHeader } from "@/components/ui/page";
import { Badge } from "@/components/ui/badge";
import { EmptyRow, Table, TD, TH, THead, TR } from "@/components/ui/table";
import { Pager, ParamSelect, SearchBox } from "@/components/filters/range-filter";
import { ExportMenu } from "@/components/export-menu";
import { LiveRefresh } from "@/components/inventory/live-refresh";

export const metadata = { title: "Inventory" };
export const dynamic = "force-dynamic";
const PAGE = 50;
const STATES = [
  { value: "", label: "All stock" }, { value: "low", label: "Low (at or below minimum)" }, { value: "out", label: "Out of stock" },
  { value: "damaged", label: "Has damaged units" }, { value: "inspection", label: "Has units for inspection" }, { value: "reserved", label: "Has reserved units" },
];

export default async function InventoryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePagePermission("inventory.view");
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 60) : "";
  const category = typeof sp.category === "string" && /^[0-9a-f-]{36}$/i.test(sp.category) ? sp.category : "";
  const state = typeof sp.state === "string" && STATES.some((x) => x.value === sp.state) ? sp.state : "";
  const page = Math.max(1, Number(sp.page) || 1);
  const supabase = await supabaseServer();

  let failed = false;
  const [inv, { data: cats }] = await Promise.all([
    fetchAll((a, b) => {
      let query = supabase.from("inventory")
        .select("product_id, qty_on_hand, qty_reserved, qty_available, qty_damaged, qty_pending_inspection, updated_at, products!inner(id, sku, barcode, name, unit, category_id, min_stock_level, reorder_quantity, status, track_inventory)")
        .eq("products.status", "active").eq("products.track_inventory", true).order("product_id").range(a, b);
      if (category) query = query.eq("products.category_id", category);
      if (q) { const safe = q.replace(/[%_,()*"\\:]/g, ""); query = query.or(`name.ilike.%${safe}%,sku.ilike.%${safe}%,barcode.ilike.%${safe}%`, { referencedTable: "products" }); }
      return query;
    }).catch(() => { failed = true; return { rows: [], truncated: false }; }),
    supabase.from("product_categories").select("id, name").order("name"),
  ]);
  // One row per product (sums across locations).
  const byProduct = new Map<string, { p: Record<string, any>; on: number; res: number; av: number; dmg: number; insp: number; updated: string }>(); // eslint-disable-line @typescript-eslint/no-explicit-any
  for (const r of inv.rows) {
    const cur = byProduct.get(r.product_id) ?? { p: r.products, on: 0, res: 0, av: 0, dmg: 0, insp: 0, updated: r.updated_at };
    cur.on += Number(r.qty_on_hand); cur.res += Number(r.qty_reserved); cur.av += Number(r.qty_available);
    cur.dmg += Number(r.qty_damaged); cur.insp += Number(r.qty_pending_inspection);
    if (r.updated_at > cur.updated) cur.updated = r.updated_at;
    byProduct.set(r.product_id, cur);
  }
  let list = [...byProduct.values()];
  const min = (x: (typeof list)[number]) => Number(x.p.min_stock_level);
  if (state === "low") list = list.filter((x) => x.av <= min(x));
  if (state === "out") list = list.filter((x) => x.av <= 0);
  if (state === "damaged") list = list.filter((x) => x.dmg > 0);
  if (state === "inspection") list = list.filter((x) => x.insp > 0);
  if (state === "reserved") list = list.filter((x) => x.res > 0);
  list.sort((a, b) => String(a.p.name).localeCompare(String(b.p.name)));
  const pageRows = list.slice((page - 1) * PAGE, page * PAGE);
  const catName = (id: string | null) => cats?.find((c) => c.id === id)?.name ?? "—";
  const exportQs = new URLSearchParams(category ? { category } : {}).toString();

  return (
    <div>
      <PageHeader title="Inventory" description="Current stock of every tracked product. POS sales, refunds and receipts update it within seconds."
        actions={<><LiveRefresh tables={["inventory"]} /><ExportMenu href={`/api/exports/stock?${exportQs}`} label="Export" /></>} />
      <div className="mb-3 flex flex-wrap gap-2">
        <SearchBox value={q} placeholder="Name, SKU or barcode" />
        <ParamSelect name="category" label="Category" value={category} options={[{ value: "", label: "All categories" }, ...(cats ?? []).map((c) => ({ value: c.id, label: c.name }))]} />
        <ParamSelect name="state" label="Show" className="w-56" value={state} options={STATES} />
      </div>
      {failed ? <Notice tone="danger" className="mb-3">Could not load stock.</Notice> : null}
      {inv.truncated ? <Notice tone="warning" className="mb-3">Showing the first 50,000 stock rows. Use the filters to narrow the list.</Notice> : null}
      <Card>
        <Table>
          <THead><tr>
            <TH>Product</TH><TH>Category</TH><TH className="text-right">On hand</TH><TH className="text-right">Reserved</TH><TH className="text-right">Sellable</TH>
            <TH className="text-right">Damaged</TH><TH className="text-right">Inspection</TH><TH className="text-right">Min</TH><TH>Status</TH>
          </tr></THead>
          <tbody>
            {pageRows.length === 0 ? <EmptyRow colSpan={9}>{q || category || state ? "No products match these filters." : "No tracked products yet. Add products and record opening stock or a goods receipt."}</EmptyRow> : null}
            {pageRows.map((x) => (
              <TR key={x.p.id}>
                <TD><Link href={`/inventory/${x.p.id}`} className="font-medium hover:text-accent hover:underline">{x.p.name}</Link><div className="text-[12px] text-muted">{x.p.sku}{x.p.barcode ? ` · ${x.p.barcode}` : ""}</div></TD>
                <TD className="text-ink-2">{catName(x.p.category_id)}</TD>
                <TD className="num text-right">{formatQty(x.on)}</TD>
                <TD className="num text-right text-ink-2">{x.res ? formatQty(x.res) : "—"}</TD>
                <TD className={`num text-right font-medium ${x.av <= 0 ? "text-danger" : x.av <= min(x) ? "text-warning" : ""}`}>{formatQty(x.av)} <span className="text-[11px] font-normal text-muted">{x.p.unit}</span></TD>
                <TD className="num text-right text-ink-2">{x.dmg ? formatQty(x.dmg) : "—"}</TD>
                <TD className="num text-right text-ink-2">{x.insp ? formatQty(x.insp) : "—"}</TD>
                <TD className="num text-right text-ink-2">{formatQty(min(x))}</TD>
                <TD>{x.av <= 0 ? <Badge tone="danger">out</Badge> : x.av <= min(x) ? <Badge tone="warning">low</Badge> : <Badge tone="success">ok</Badge>}</TD>
              </TR>
            ))}
          </tbody>
        </Table>
      </Card>
      <Pager page={page} hasNext={list.length > page * PAGE} total={list.length} />
      <p className="mt-2 text-xs text-muted">Sellable = on hand − reserved. Damaged and returned-for-inspection units are held separately and are not sold by the POS.</p>
    </div>
  );
}
