import { formatINR, formatQty } from "@pos-suite/shared";
import { requirePagePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { one } from "@/lib/utils";
import { Card } from "@/components/ui/card";
import { Notice, PageHeader } from "@/components/ui/page";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { EmptyRow, Table, TD, TH, THead, TR } from "@/components/ui/table";
import { Pager, ParamSelect, SearchBox } from "@/components/filters/range-filter";
import { CategoryPanel, NewProductButton, ProductRowActions, type ProductInput } from "./product-client";

export const metadata = { title: "Products" };
const PAGE = 50;

export default async function ProductsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePagePermission("products.manage");
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 60) : "";
  const category = typeof sp.category === "string" ? sp.category : "";
  const status = typeof sp.status === "string" ? sp.status : "active";
  const stock = typeof sp.stock === "string" ? sp.stock : "";
  const page = Math.max(1, Number(sp.page) || 1);
  const viewCost = s.perms.has("products.view_cost");
  const supabase = await supabaseServer();

  let query = supabase.from("products")
    .select("id, sku, barcode, name, description, category_id, brand, image_path, unit, allow_fractional_qty, selling_price, price_includes_tax, gst_rate, hsn_sac, track_inventory, min_stock_level, reorder_quantity, status, inventory(qty_on_hand, qty_available, qty_damaged, qty_pending_inspection)", { count: "exact" })
    .order("name").range((page - 1) * PAGE, page * PAGE - 1);
  if (status === "active" || status === "archived") query = query.eq("status", status);
  if (category) query = query.eq("category_id", category);
  if (q) {
    const safe = q.replace(/[%_,()*"\\:]/g, "");
    query = query.or(`name.ilike.%${safe}%,sku.ilike.%${safe}%,barcode.ilike.%${safe}%`);
  }
  const [{ data: rows, count, error }, { data: cats }] = await Promise.all([
    query,
    supabase.from("product_categories").select("id, name, active").order("sort_order").order("name"),
  ]);
  const ids = (rows ?? []).map((r) => r.id);
  const [{ data: costs }, { data: withMoves }] = await Promise.all([
    viewCost && ids.length ? supabase.from("product_costs").select("product_id, average_cost, last_purchase_cost").in("product_id", ids) : Promise.resolve({ data: [] as { product_id: string; average_cost: number; last_purchase_cost: number | null }[] }),
    ids.length ? supabase.from("inventory_movements").select("product_id").in("product_id", ids).limit(5000) : Promise.resolve({ data: [] as { product_id: string }[] }),
  ]);
  const hasMoves = new Set((withMoves ?? []).map((m) => m.product_id));
  const catName = (id: string | null) => cats?.find((c) => c.id === id)?.name ?? "—";
  let list = (rows ?? []).map((r) => {
    const inv = one(r.inventory as unknown as { qty_on_hand: number; qty_available: number; qty_damaged: number; qty_pending_inspection: number } | null);
    return { ...r, inv };
  });
  if (stock === "low") list = list.filter((r) => r.track_inventory && r.inv && Number(r.inv.qty_available) <= Number(r.min_stock_level));
  if (stock === "out") list = list.filter((r) => r.track_inventory && r.inv && Number(r.inv.qty_available) <= 0);

  return (
    <div>
      <PageHeader title="Products" description="Catalogue, prices, GST and stock levels." actions={<NewProductButton categories={(cats ?? []).filter((c) => c.active)} tenantId={s.user.tenant_id} canSetCost={viewCost} />} />
      <div className="mb-3 flex flex-wrap gap-2">
        <SearchBox value={q} placeholder="Name, SKU or barcode" />
        <ParamSelect name="category" label="Category" value={category} options={[{ value: "", label: "All categories" }, ...(cats ?? []).map((c) => ({ value: c.id, label: c.name }))]} />
        <ParamSelect name="status" label="Status" className="w-36" value={status} options={[{ value: "active", label: "Active" }, { value: "archived", label: "Archived" }, { value: "all", label: "All" }]} />
        <ParamSelect name="stock" label="Stock" className="w-40" value={stock} options={[{ value: "", label: "Any stock" }, { value: "low", label: "Low stock (this page)" }, { value: "out", label: "Out of stock (this page)" }]} />
      </div>
      {error ? <Notice tone="danger" className="mb-3">Could not load products.</Notice> : null}
      <Card>
        <Table>
          <THead>
            <tr>
              <TH>Product</TH><TH>Category</TH><TH className="text-right">Price</TH><TH className="text-right">GST</TH>
              <TH className="text-right">Available</TH>{viewCost ? <TH className="text-right">Avg. cost</TH> : null}<TH>Status</TH><TH />
            </tr>
          </THead>
          <tbody>
            {list.length === 0 ? <EmptyRow colSpan={viewCost ? 8 : 7}>No products found.</EmptyRow> : null}
            {list.map((r) => {
              const avail = r.inv ? Number(r.inv.qty_available) : null;
              const low = r.track_inventory && avail !== null && avail <= Number(r.min_stock_level);
              const cost = costs?.find((c) => c.product_id === r.id);
              const input: ProductInput = {
                id: r.id, sku: r.sku, barcode: r.barcode ?? "", name: r.name, description: r.description, category_id: r.category_id ?? "",
                brand: r.brand, unit: r.unit, allow_fractional_qty: r.allow_fractional_qty, selling_price: String(r.selling_price),
                price_includes_tax: r.price_includes_tax, gst_rate: String(Number(r.gst_rate)), hsn_sac: r.hsn_sac ?? "", track_inventory: r.track_inventory,
                min_stock_level: String(Number(r.min_stock_level)), reorder_quantity: String(Number(r.reorder_quantity)), status: r.status, image_path: r.image_path,
              };
              return (
                <TR key={r.id}>
                  <TD>
                    <div className="font-medium">{r.name}</div>
                    <div className="text-[12px] text-muted">{r.sku}{r.barcode ? ` · ${r.barcode}` : ""}{r.hsn_sac ? ` · HSN ${r.hsn_sac}` : ""}</div>
                  </TD>
                  <TD className="text-ink-2">{catName(r.category_id)}</TD>
                  <TD className="num text-right">{formatINR(r.selling_price)}<div className="text-[11px] text-muted">{r.price_includes_tax ? "incl. GST" : "+ GST"} / {r.unit}</div></TD>
                  <TD className="num text-right">{Number(r.gst_rate)}%</TD>
                  <TD className={`num text-right ${low ? "font-medium text-warning" : ""}`}>
                    {!r.track_inventory ? <span className="text-muted">not tracked</span> : avail === null ? "—" : `${formatQty(avail)} ${r.unit}`}
                    {r.inv && (Number(r.inv.qty_damaged) > 0 || Number(r.inv.qty_pending_inspection) > 0) ? (
                      <div className="text-[11px] font-normal text-muted">{Number(r.inv.qty_damaged) > 0 ? `${formatQty(r.inv.qty_damaged)} damaged ` : ""}{Number(r.inv.qty_pending_inspection) > 0 ? `${formatQty(r.inv.qty_pending_inspection)} inspection` : ""}</div>
                    ) : null}
                  </TD>
                  {viewCost ? <TD className="num text-right">{cost ? formatINR(cost.average_cost) : "—"}</TD> : null}
                  <TD><StatusBadge status={r.status} />{low ? <Badge tone="warning" className="ml-1">low</Badge> : null}</TD>
                  <TD className="text-right">
                    <ProductRowActions product={input} categories={(cats ?? []).filter((c) => c.active || c.id === r.category_id)} tenantId={s.user.tenant_id}
                      canSetCost={viewCost} canOpeningStock={s.perms.has("inventory.receive") && r.track_inventory && !hasMoves.has(r.id)} />
                  </TD>
                </TR>
              );
            })}
          </tbody>
        </Table>
      </Card>
      <Pager page={page} hasNext={(count ?? 0) > page * PAGE} total={count} />
      <CategoryPanel categories={cats ?? []} tenantId={s.user.tenant_id} />
    </div>
  );
}
