import { formatDateTime } from "@pos-suite/shared";
import { requirePagePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { parseRange } from "@/lib/range";
import { Card } from "@/components/ui/card";
import { Notice, PageHeader } from "@/components/ui/page";
import { EmptyRow, Table, TD, TH, THead, TR } from "@/components/ui/table";
import { Pager, ParamSelect, RangeFilter } from "@/components/filters/range-filter";

export const metadata = { title: "Activity Logs" };
const PAGE = 50;

const AREAS: Record<string, string> = {
  sales: "Bills", refunds: "Refunds", approval_requests: "Approvals", shifts: "Shifts", cash_reconciliations: "Reconciliation",
  cash_movements: "Cash movements", expenses: "Expenses", expense_categories: "Expense categories", products: "Products",
  product_costs: "Product costs", product_categories: "Product categories", inventory_movements: "Stock movements",
  users: "Employees & sign-ins", user_permission_overrides: "Permission overrides", role_permissions: "Role permissions",
  business_profiles: "Business profile", tenant_settings: "Settings", registers: "Counters", locations: "Locations",
  payment_methods: "Payment methods", offline_sync_rejections: "Offline sync",
  suppliers: "Suppliers", purchase_orders: "Purchase orders", purchase_order_items: "Purchase order lines",
  goods_receipts: "Goods receipts", supplier_payments: "Supplier payments", supplier_returns: "Supplier returns",
  stock_adjustments: "Stock adjustments", damaged_goods: "Damaged goods", stock_counts: "Stock counts",
  stock_count_items: "Stock count lines", product_suppliers: "Product suppliers",
};

// Fields that are noise in a change list.
const SKIP = new Set(["updated_at", "created_at", "version", "tenant_id", "id"]);

function show(v: unknown): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

function Changes({ before, after }: { before: Record<string, unknown> | null; after: Record<string, unknown> | null }) {
  const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])].filter((k) => !SKIP.has(k));
  const rows = before && after
    ? keys.filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k])).map((k) => ({ k, from: show(before[k]), to: show(after[k]) }))
    : keys.map((k) => ({ k, from: before ? show(before[k]) : "", to: after ? show(after[k]) : "" }));
  if (!rows.length) return <p className="text-xs text-muted">No field changes recorded.</p>;
  return (
    <table className="w-full text-xs">
      <thead className="text-left text-muted"><tr><th className="py-1 pr-3 font-medium">Field</th>{before ? <th className="py-1 pr-3 font-medium">Before</th> : null}{after ? <th className="py-1 font-medium">After</th> : null}</tr></thead>
      <tbody>
        {rows.slice(0, 40).map((r) => (
          <tr key={r.k} className="border-t border-line align-top">
            <td className="py-1 pr-3 font-mono text-ink-2">{r.k}</td>
            {before ? <td className="max-w-xs break-all py-1 pr-3 text-ink-2">{r.from}</td> : null}
            {after ? <td className="max-w-xs break-all py-1 text-ink">{r.to}</td> : null}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default async function ActivityPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePagePermission("audit.view");
  const sp = await searchParams;
  const range = parseRange(sp, "today");
  const area = typeof sp.area === "string" && sp.area in AREAS ? sp.area : "";
  const actor = typeof sp.actor === "string" && /^[0-9a-f-]{36}$/.test(sp.actor) ? sp.actor : "";
  const page = Math.max(1, Number(sp.page) || 1);
  const supabase = await supabaseServer();

  let q = supabase.from("audit_logs")
    .select("id, actor_id, action, entity_type, entity_id, before_data, after_data, metadata, created_at", { count: "exact" })
    .gte("created_at", range.from.toISOString()).lt("created_at", range.to.toISOString())
    .order("created_at", { ascending: false }).range((page - 1) * PAGE, page * PAGE - 1);
  if (area) q = q.eq("entity_type", area);
  if (actor) q = q.eq("actor_id", actor);
  const [{ data, count, error }, { data: staff }] = await Promise.all([q, supabase.from("staff_directory").select("id, full_name, employee_code").order("full_name")]);
  const who = (id: string | null) => {
    if (!id) return "System";
    const u = staff?.find((x) => x.id === id);
    return u ? `${u.full_name}${u.employee_code ? ` (${u.employee_code})` : ""}` : "Unknown user";
  };

  return (
    <div>
      <PageHeader title="Activity Logs" description="Every change is recorded with who made it and when. Records cannot be edited or deleted." />
      <div className="mb-3 flex flex-wrap gap-2">
        <RangeFilter preset={range.preset} fromYmd={range.fromYmd} toYmd={range.toYmd} />
        <ParamSelect name="area" label="Area" className="w-52" value={area} options={[{ value: "", label: "All areas" }, ...Object.entries(AREAS).sort((a, b) => a[1].localeCompare(b[1])).map(([value, label]) => ({ value, label }))]} />
        <ParamSelect name="actor" label="Person" className="w-52" value={actor} options={[{ value: "", label: "Everyone" }, ...(staff ?? []).map((u) => ({ value: u.id!, label: u.full_name! }))]} />
      </div>
      {error ? <Notice tone="danger" className="mb-3">Could not load the activity log.</Notice> : null}
      <Card>
        <Table>
          <THead><tr><TH>When</TH><TH>Who</TH><TH>Action</TH><TH>Record</TH><TH>Details</TH></tr></THead>
          <tbody>
            {(data ?? []).length === 0 ? <EmptyRow colSpan={5}>No activity in this period.</EmptyRow> : null}
            {(data ?? []).map((r) => {
              const before = r.before_data as Record<string, unknown> | null;
              const after = r.after_data as Record<string, unknown> | null;
              const meta = (r.metadata ?? {}) as Record<string, unknown>;
              return (
                <TR key={r.id} className="align-top">
                  <TD className="whitespace-nowrap text-ink-2">{formatDateTime(r.created_at)}</TD>
                  <TD className="whitespace-nowrap">{who(r.actor_id)}</TD>
                  <TD className="whitespace-nowrap font-mono text-xs">{r.action}</TD>
                  <TD className="text-ink-2">{AREAS[r.entity_type] ?? r.entity_type}{r.entity_id ? <span className="block font-mono text-[11px] text-muted">{r.entity_id.slice(0, 8)}</span> : null}</TD>
                  <TD className="min-w-72">
                    {before || after || Object.keys(meta).length ? (
                      <details>
                        <summary className="cursor-pointer text-xs text-accent">Show changes</summary>
                        <div className="mt-2 space-y-2">
                          {before || after ? <Changes before={before} after={after} /> : null}
                          {Object.keys(meta).length ? <p className="break-all text-xs text-muted">{Object.entries(meta).map(([k, v]) => `${k}: ${show(v)}`).join(" · ")}</p> : null}
                        </div>
                      </details>
                    ) : <span className="text-xs text-muted">—</span>}
                  </TD>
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
