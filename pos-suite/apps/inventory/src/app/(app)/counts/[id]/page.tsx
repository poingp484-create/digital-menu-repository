import { notFound } from "next/navigation";
import { formatDateTime } from "@pos-suite/shared";
import { requirePagePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { fetchAll } from "@/lib/reports";
import { one } from "@/lib/utils";
import { PageHeader } from "@/components/ui/page";
import { StatusBadge } from "@/components/ui/badge";
import { LiveRefresh } from "@/components/inventory/live-refresh";
import { CountScreen, type CountItem } from "./count-screen";

export const metadata = { title: "Stock count" };
export const dynamic = "force-dynamic";

export default async function CountPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePagePermission("inventory.count", "inventory.view_movements", "approvals.decide");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await supabaseServer();
  const { data: c } = await supabase.from("stock_counts").select("id, count_number, scope, status, note, started_by, started_at, submitted_at, completed_at, approval_request_id, product_categories(name)").eq("id", id).maybeSingle();
  if (!c) notFound();
  const [{ rows }, { data: staff }] = await Promise.all([
    fetchAll((a, b) => supabase.from("stock_count_items")
      .select("id, product_id, counted_qty, system_qty, variance, counted_at, counted_by, conflict, explanation, status, products(sku, barcode, name, unit, allow_fractional_qty)")
      .eq("stock_count_id", id).order("id").range(a, b)),
    supabase.from("staff_directory").select("id, full_name"),
  ]);
  const name = (uid: string | null) => staff?.find((u) => u.id === uid)?.full_name ?? null;
  const items: CountItem[] = rows.map((r) => {
    const p = one(r.products) as { sku: string; barcode: string | null; name: string; unit: string; allow_fractional_qty: boolean };
    return {
      id: r.id, product_id: r.product_id, sku: p.sku, barcode: p.barcode, name: p.name, unit: p.unit, allow_fractional_qty: p.allow_fractional_qty,
      counted_qty: r.counted_qty === null ? null : Number(r.counted_qty), system_qty: r.system_qty === null ? null : Number(r.system_qty),
      variance: r.variance === null ? null : Number(r.variance), counted_at: r.counted_at, counted_by: name(r.counted_by),
      conflict: r.conflict, explanation: r.explanation, status: r.status,
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
  const scope = c.scope === "all" ? "All products" : c.scope === "category" ? `Category: ${one(c.product_categories)?.name ?? "?"}` : "Selected products";
  const canCount = s.perms.has("inventory.count") && c.status === "open";
  const canManage = s.perms.has("inventory.count") && (c.started_by === s.user.id || s.perms.has("approvals.decide"));

  return (
    <div>
      <PageHeader title={`Stock count ${c.count_number}`}
        description={`${scope} · started ${formatDateTime(c.started_at)} by ${name(c.started_by) ?? "—"}${c.note ? ` · ${c.note}` : ""}`}
        actions={<>{c.status === "open" ? <LiveRefresh tables={["stock_count_items"]} filter={{ table: "stock_count_items", column: "stock_count_id", value: id }} label="Live: other counters' entries appear here" /> : null}<StatusBadge status={c.status} /></>} />
      <CountScreen countId={id} status={c.status} items={items} canCount={canCount} canManage={canManage} />
    </div>
  );
}
