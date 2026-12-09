import Link from "next/link";
import { formatINR, formatQty } from "@pos-suite/shared";
import { requirePagePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { one } from "@/lib/utils";
import { Card } from "@/components/ui/card";
import { Notice, PageHeader } from "@/components/ui/page";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyRow, Table, TD, TH, THead, TR } from "@/components/ui/table";
import { Pager, ParamSelect, SearchBox } from "@/components/filters/range-filter";
import { ExportMenu } from "@/components/export-menu";
import { NewProductButton, ProductRowActions, type ProductInput, type SupplierLink } from "./product-client";

export const metadata = { title: "Products" };
const PAGE = 50;

export default async function ProductsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePagePermission("products.manage", "products.view");
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 60) : "";
  const category = typeof sp.category === "string" ? sp.category : "";
  const status = typeof sp.status === "string" ? sp.status : "active";
  const page = Math.max(1, Number(sp.page) || 1);
  const manage = s.perms.has("products.manage");
  const viewCost = s.perms.has("products.view_cost");
  const linkSuppliers = manage && s.perms.has("suppliers.manage");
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
  const [{ data: rows, count, error }, { data: cats }, { data: suppliers }] = await Promise.all([
    query,
    supabase.from("product_categories").select("id, name, active, parent_id").order("sort_order").order("name"),
    linkSuppliers ? supabase.from("suppliers").select("id, name").eq("active", true).order("name") : Promise.resolve({ data: null }),
  ]);
  const ids = (rows ?? []).map((r) => r.id);
  const [{ data: costs }, { data: withMoves }, { data: links }] = await Promise.all([
    viewCost && ids.length ? supabase.from("product_costs").select("product_id, average_cost, last_purchase_cost").in("product_id", ids) : Promise.resolve({ data: [] as { product_id: string; average_cost: number; last_purchase_cost: number | null }[] }),
    ids.length && s.perms.has("inventory.receive") ? supabase.from("inventory_movements").select("product_id").in("product_id", ids).limit(5000) : Promise.resolve({ data: [] as { product_id: string }[] }),
    linkSuppliers && ids.length ? supabase.from("product_suppliers").select("product_id, supplier_id, supplier_sku, is_preferred").in("product_id", ids) : Promise.resolve({ data: [] as (SupplierLink & { product_id: string })[] }),
  ]);
  const hasMoves = new Set((withMoves ?? []).map((m) => m.product_id));
  const catName = (id: string | null) => cats?.find((c) => c.id === id)?.name ?? "—";
  const activeCats = (cats ?? []).filter((c) => c.active);
  const exportQs = new URLSearchParams({ status, ...(category ? { category } : {}), ...(q ? { q } : {}) }).toString();

  return (
    <div>
      <PageHeader
        title="Products"
        description="The one catalogue shared with the POS: what you add or change here is what the till sells."
        actions={
          <>
            <ExportMenu href={`/api/exports/products?${exportQs}`} label="Export" />
            {manage ? <Button asChild variant="secondary"><Link href="/products/import">Import</Link></Button> : null}
            {manage ? <NewProductButton categories={activeCats} tenantId={s.user.tenant_id} canSetCost={viewCost} /> : null}
          </>
        }
      />
      <div className="mb-3 flex flex-wrap gap-2">
        <SearchBox value={q} placeholder="Name, SKU or barcode" />
        <ParamSelect name="category" label="Category" value={category} options={[{ value: "", label: "All categories" }, ...(cats ?? []).map((c) => ({ value: c.id, label: c.name }))]} />
        <ParamSelect name="status" label="Status" className="w-36" value={status} options={[{ value: "active", label: "Active" }, { value: "archived", label: "Archived" }, { value: "all", label: "All" }]} />
      </div>
      {error ? <Notice tone="danger" className="mb-3">Could not load products.</Notice> : null}
      <Card>
        <Table>
          <THead>
            <tr>
              <TH>Product</TH><TH>Category</TH><TH className="text-right">Price</TH><TH className="text-right">GST</TH>
              <TH className="text-right">Available</TH>{viewCost ? <TH className="text-right">Avg. cost</TH> : null}<TH>Status</TH>{manage ? <TH /> : null}
            </tr>
          </THead>
          <tbody>
            {(rows ?? []).length === 0 ? <EmptyRow colSpan={8}>No products found.</EmptyRow> : null}
            {(rows ?? []).map((r) => {
              const inv = one(r.inventory as unknown as { qty_on_hand: number; qty_available: number; qty_damaged: number; qty_pending_inspection: number } | null);
              const avail = inv ? Number(inv.qty_available) : null;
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
                    {r.track_inventory && s.perms.has("inventory.view")
                      ? <Link href={`/inventory/${r.id}`} className="font-medium hover:text-accent hover:underline">{r.name}</Link>
                      : <div className="font-medium">{r.name}</div>}
                    <div className="text-[12px] text-muted">{r.sku}{r.barcode ? ` · ${r.barcode}` : ""}{r.brand ? ` · ${r.brand}` : ""}</div>
                  </TD>
                  <TD className="text-ink-2">{catName(r.category_id)}</TD>
                  <TD className="num text-right">{formatINR(r.selling_price)}<div className="text-[11px] text-muted">{r.price_includes_tax ? "incl. GST" : "+ GST"} / {r.unit}</div></TD>
                  <TD className="num text-right">{Number(r.gst_rate)}%</TD>
                  <TD className={`num text-right ${low ? "font-medium text-warning" : ""}`}>
                    {!r.track_inventory ? <span className="text-muted">not tracked</span> : avail === null ? "—" : `${formatQty(avail)} ${r.unit}`}
                  </TD>
                  {viewCost ? <TD className="num text-right">{cost ? formatINR(cost.average_cost) : "—"}</TD> : null}
                  <TD><StatusBadge status={r.status} />{low ? <Badge tone="warning" className="ml-1">low</Badge> : null}</TD>
                  {manage ? (
                    <TD className="text-right">
                      <ProductRowActions product={input} categories={(cats ?? []).filter((c) => c.active || c.id === r.category_id)} tenantId={s.user.tenant_id}
                        canSetCost={viewCost} canOpeningStock={s.perms.has("inventory.receive") && r.track_inventory && !hasMoves.has(r.id)}
                        suppliers={suppliers ?? null}
                        links={(links ?? []).filter((l) => l.product_id === r.id).map(({ supplier_id, supplier_sku, is_preferred }) => ({ supplier_id, supplier_sku, is_preferred }))} />
                    </TD>
                  ) : null}
                </TR>
              );
            })}
          </tbody>
        </Table>
      </Card>
      <Pager page={page} hasNext={(count ?? 0) > page * PAGE} total={count} />
    </div>
  );
}
