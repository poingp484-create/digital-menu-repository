import Link from "next/link";
import { formatDateTime, formatINR, formatQty } from "@pos-suite/shared";
import { requirePagePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { parseRange, rangeQs } from "@/lib/range";
import { MOVEMENT_LABEL } from "@/lib/labels";
import { Card } from "@/components/ui/card";
import { Notice, PageHeader } from "@/components/ui/page";
import { EmptyRow, Table, TD, TH, THead, TR } from "@/components/ui/table";
import { Pager, ParamSelect, RangeFilter } from "@/components/filters/range-filter";
import { ExportMenu } from "@/components/export-menu";
import { LiveRefresh } from "@/components/inventory/live-refresh";

export const metadata = { title: "Stock movements" };
export const dynamic = "force-dynamic";
const PAGE = 100;
const UUID = /^[0-9a-f-]{36}$/i;

export default async function MovementsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePagePermission("inventory.view_movements");
  const sp = await searchParams;
  const range = parseRange(sp, "last7");
  const type = typeof sp.type === "string" && sp.type in MOVEMENT_LABEL ? sp.type : "";
  const bucket = sp.bucket === "on_hand" || sp.bucket === "damaged" || sp.bucket === "pending_inspection" ? sp.bucket : "";
  const product = typeof sp.product === "string" && UUID.test(sp.product) ? sp.product : "";
  const page = Math.max(1, Number(sp.page) || 1);
  const viewCost = s.perms.has("products.view_cost");
  const supabase = await supabaseServer();

  let q = supabase.from("inventory_movements")
    .select("id, created_at, movement_type, bucket, quantity, previous_qty, resulting_qty, reference_type, reference_id, reference_number, reason, created_by, products(id, sku, name, unit)", { count: "exact" })
    .gte("created_at", range.from.toISOString()).lt("created_at", range.to.toISOString())
    .order("created_at", { ascending: false }).order("id").range((page - 1) * PAGE, page * PAGE - 1);
  if (type) q = q.eq("movement_type", type as never);
  if (bucket) q = q.eq("bucket", bucket as never);
  if (product) q = q.eq("product_id", product);
  const [{ data: rows, count, error }, { data: staff }, { data: prod }] = await Promise.all([
    range.error ? Promise.resolve({ data: [], count: 0, error: null }) : q,
    supabase.from("staff_directory").select("id, full_name"),
    product ? supabase.from("products").select("name, sku").eq("id", product).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const ids = (rows ?? []).map((r) => r.id);
  const { data: costs } = viewCost && ids.length ? await supabase.from("inventory_movement_costs").select("id, unit_cost").in("id", ids) : { data: [] as { id: string; unit_cost: number | null }[] };
  const cost = new Map((costs ?? []).map((c) => [c.id, c.unit_cost]));
  const who = (id: string | null) => staff?.find((u) => u.id === id)?.full_name ?? "System";
  const qs = new URLSearchParams(rangeQs(range));
  if (type) qs.set("type", type);
  if (product) qs.set("product", product);
  const clearProduct = new URLSearchParams(qs);
  clearProduct.delete("product");
  if (bucket) clearProduct.set("bucket", bucket);

  const refLink = (r: NonNullable<typeof rows>[number]) => {
    if (!r.reference_id) return null;
    switch (r.reference_type) {
      case "goods_receipt": return s.perms.has("purchases.manage") ? `/receiving/${r.reference_id}` : null;
      case "stock_count": return `/counts/${r.reference_id}`;
      default: return null;
    }
  };

  return (
    <div>
      <PageHeader title="Stock movements" description="The ledger: every change to stock, with who, when and why. Entries are never edited or deleted; mistakes are corrected with a new entry."
        actions={<><LiveRefresh tables={["inventory"]} /><ExportMenu href={`/api/exports/movements?${qs}`} label="Export" /></>} />
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <RangeFilter preset={range.preset} fromYmd={range.fromYmd} toYmd={range.toYmd} />
        <ParamSelect name="type" label="Type" className="w-52" value={type} options={[{ value: "", label: "All types" }, ...Object.entries(MOVEMENT_LABEL).map(([value, label]) => ({ value, label }))]} />
        <ParamSelect name="bucket" label="Stock" className="w-40" value={bucket} options={[{ value: "", label: "All stock" }, { value: "on_hand", label: "Sellable" }, { value: "damaged", label: "Damaged" }, { value: "pending_inspection", label: "Inspection" }]} />
        {product ? <Link href={`/movements?${clearProduct}`} className="self-center rounded border border-line px-2 py-1 text-xs hover:bg-canvas">Product: {prod?.name ?? "?"} <span aria-hidden>✕</span><span className="sr-only">(clear filter)</span></Link> : null}
      </div>
      {range.error ? <Notice tone="warning" className="mb-3">{range.error}</Notice> : null}
      {error ? <Notice tone="danger" className="mb-3">Could not load movements.</Notice> : null}
      <Card>
        <Table>
          <THead><tr>
            <TH>Time</TH><TH>Product</TH><TH>Type</TH><TH>Stock</TH><TH className="text-right">Change</TH><TH className="text-right">Before</TH><TH className="text-right">After</TH>
            {viewCost ? <TH className="text-right">Unit cost</TH> : null}<TH>Reference</TH><TH>By</TH>
          </tr></THead>
          <tbody>
            {(rows ?? []).length === 0 ? <EmptyRow colSpan={10}>No movements in this period.</EmptyRow> : null}
            {(rows ?? []).map((r) => {
              const p = r.products as unknown as { id: string; sku: string; name: string; unit: string } | null;
              const href = refLink(r);
              return (
                <TR key={r.id}>
                  <TD className="whitespace-nowrap text-ink-2">{formatDateTime(r.created_at)}</TD>
                  <TD>{p ? <Link href={`/inventory/${p.id}`} className="hover:underline">{p.name}</Link> : "—"}<div className="text-[12px] text-muted">{p?.sku}</div></TD>
                  <TD>{MOVEMENT_LABEL[r.movement_type] ?? r.movement_type}{r.reason ? <div className="max-w-64 truncate text-[12px] text-muted" title={r.reason}>{r.reason}</div> : null}</TD>
                  <TD className="text-ink-2">{r.bucket === "on_hand" ? "sellable" : r.bucket.replaceAll("_", " ")}</TD>
                  <TD className={`num text-right font-medium ${Number(r.quantity) < 0 ? "text-danger" : "text-success"}`}>{Number(r.quantity) > 0 ? "+" : ""}{formatQty(r.quantity)}</TD>
                  <TD className="num text-right text-ink-2">{formatQty(r.previous_qty)}</TD>
                  <TD className="num text-right">{formatQty(r.resulting_qty)}</TD>
                  {viewCost ? <TD className="num text-right">{cost.get(r.id) == null ? "—" : formatINR(cost.get(r.id)!)}</TD> : null}
                  <TD>{href ? <Link className="hover:underline" href={href}>{r.reference_number ?? "open"}</Link> : r.reference_number ?? "—"}</TD>
                  <TD className="text-ink-2">{who(r.created_by)}</TD>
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
