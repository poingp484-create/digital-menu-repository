import Link from "next/link";
import { formatDateTime, formatINR, formatQty } from "@pos-suite/shared";
import { requirePagePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { parseRange, rangeQs } from "@/lib/range";
import { one } from "@/lib/utils";
import { DAMAGE_LABEL } from "@/lib/labels";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Notice, PageHeader } from "@/components/ui/page";
import { StatusBadge } from "@/components/ui/badge";
import { EmptyRow, Table, TD, TH, THead, TR } from "@/components/ui/table";
import { Pager, ParamSelect, RangeFilter } from "@/components/filters/range-filter";
import { ExportMenu } from "@/components/export-menu";
import { ReportDamageButton } from "./report-damage";

export const metadata = { title: "Damaged goods" };
const PAGE = 50;

export default async function DamagedPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePagePermission("inventory.damage_report", "inventory.view_movements");
  const sp = await searchParams;
  const range = parseRange(sp, "last30");
  const kind = typeof sp.kind === "string" && sp.kind in DAMAGE_LABEL ? sp.kind : "";
  const status = typeof sp.status === "string" && ["pending_approval", "recorded", "rejected"].includes(sp.status) ? sp.status : "";
  const page = Math.max(1, Number(sp.page) || 1);
  const viewCost = s.perms.has("products.view_cost");
  const supabase = await supabaseServer();

  let q = supabase.from("damaged_goods").select("id, damage_number, created_at, category, quantity, description, image_paths, status, reported_by, responsible_user_id, products(id, sku, name, unit)", { count: "exact" })
    .gte("created_at", range.from.toISOString()).lt("created_at", range.to.toISOString()).order("created_at", { ascending: false }).range((page - 1) * PAGE, page * PAGE - 1);
  if (kind) q = q.eq("category", kind);
  if (status) q = q.eq("status", status);
  const [{ data: rows, count, error }, { data: staff }, { data: held }] = await Promise.all([
    range.error ? Promise.resolve({ data: [], count: 0, error: null }) : q,
    supabase.from("staff_directory").select("id, full_name"),
    supabase.from("inventory").select("qty_damaged, products!inner(id, sku, name, unit)").gt("qty_damaged", 0).limit(200),
  ]);
  const ids = (rows ?? []).map((r) => r.id);
  const [{ data: values }, photos] = await Promise.all([
    viewCost && ids.length ? supabase.from("damaged_goods_costs").select("id, value_at_cost").in("id", ids) : Promise.resolve({ data: [] as { id: string; value_at_cost: number | null }[] }),
    (async () => {
      const paths = (rows ?? []).flatMap((r) => r.image_paths);
      if (!paths.length) return new Map<string, string>();
      const { data } = await supabase.storage.from("damage-photos").createSignedUrls(paths, 600);
      return new Map<string, string>((data ?? []).flatMap((d) => (d.path && d.signedUrl ? [[d.path, d.signedUrl] as [string, string]] : [])));
    })(),
  ]);
  const value = new Map((values ?? []).map((v) => [v.id, v.value_at_cost]));
  const who = (id: string | null) => staff?.find((u) => u.id === id)?.full_name ?? null;

  return (
    <div>
      <PageHeader title="Damaged, expired and lost goods" description="Damaged and expired units are moved out of sellable stock and held until disposed of or returned to the supplier. Lost units leave stock."
        actions={<>{s.perms.any("inventory.view_movements", "approvals.decide") ? <ExportMenu href={`/api/exports/damaged?${rangeQs(range)}`} label="Export" /> : null}
          {s.perms.has("inventory.damage_report") ? <ReportDamageButton /> : null}</>} />
      {(held ?? []).length ? (
        <Card className="mb-4">
          <CardHeader><CardTitle>Damaged stock held now</CardTitle><span className="text-xs text-muted">Open a product to dispose of units, or return them from the supplier page</span></CardHeader>
          <ul className="flex flex-wrap gap-2 p-4">
            {(held ?? []).map((h) => {
              const p = one(h.products)!;
              return <li key={p.id}><Link href={`/inventory/${p.id}`} className="inline-block rounded border border-line px-2 py-1 text-sm hover:bg-canvas">{p.name} <b className="num">{formatQty(h.qty_damaged)}</b> {p.unit}</Link></li>;
            })}
          </ul>
        </Card>
      ) : null}
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <RangeFilter preset={range.preset} fromYmd={range.fromYmd} toYmd={range.toYmd} />
        <ParamSelect name="kind" label="Kind" className="w-36" value={kind} options={[{ value: "", label: "All kinds" }, ...Object.entries(DAMAGE_LABEL).map(([value, label]) => ({ value, label }))]} />
        <ParamSelect name="status" label="Status" className="w-48" value={status} options={[{ value: "", label: "Any status" }, { value: "pending_approval", label: "Waiting for approval" }, { value: "recorded", label: "Recorded" }, { value: "rejected", label: "Rejected" }]} />
      </div>
      {range.error ? <Notice tone="warning" className="mb-3">{range.error}</Notice> : null}
      {error ? <Notice tone="danger" className="mb-3">Could not load reports.</Notice> : null}
      {!s.perms.has("inventory.view_movements") ? <Notice tone="info" className="mb-3">You see the reports you made.</Notice> : null}
      <Card>
        <Table>
          <THead><tr><TH>Report</TH><TH>Product</TH><TH>Kind</TH><TH className="text-right">Quantity</TH>{viewCost ? <TH className="text-right">Value at cost</TH> : null}<TH>Description</TH><TH>People</TH><TH>Status</TH></tr></THead>
          <tbody>
            {(rows ?? []).length === 0 ? <EmptyRow colSpan={8}>No reports in this period.</EmptyRow> : null}
            {(rows ?? []).map((r) => {
              const p = one(r.products);
              return (
                <TR key={r.id}>
                  <TD className="font-medium">{r.damage_number}<div className="text-[12px] font-normal text-muted">{formatDateTime(r.created_at)}</div></TD>
                  <TD>{p ? <Link className="hover:underline" href={`/inventory/${p.id}`}>{p.name}</Link> : "—"}<div className="text-[12px] text-muted">{p?.sku}</div></TD>
                  <TD>{DAMAGE_LABEL[r.category] ?? r.category}</TD>
                  <TD className="num text-right">{formatQty(r.quantity)} {p?.unit}</TD>
                  {viewCost ? <TD className="num text-right">{value.get(r.id) == null ? "—" : formatINR(value.get(r.id)!)}</TD> : null}
                  <TD className="max-w-72">
                    <div className="text-[13px]">{r.description}</div>
                    {r.image_paths.length ? (
                      <div className="mt-1 flex gap-1">
                        {r.image_paths.map((path, i) => photos.get(path)
                          ? <a key={path} href={photos.get(path)} target="_blank" rel="noreferrer" className="block">
                            {/* Signed, private, short-lived URLs: next/image optimisation would cache them. */}
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={photos.get(path)} alt={`Photo ${i + 1} for ${r.damage_number}`} className="size-12 rounded border border-line object-cover" /></a>
                          : <span key={path} className="text-[11px] text-muted">photo</span>)}
                      </div>
                    ) : null}
                  </TD>
                  <TD className="text-[13px] text-ink-2">By {who(r.reported_by) ?? "—"}{r.responsible_user_id ? <div>Responsible: {who(r.responsible_user_id) ?? "—"}</div> : null}</TD>
                  <TD><StatusBadge status={r.status} /></TD>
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
