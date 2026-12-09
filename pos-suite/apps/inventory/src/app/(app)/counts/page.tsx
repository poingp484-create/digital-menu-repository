import Link from "next/link";
import { formatDateTime } from "@pos-suite/shared";
import { requirePagePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { one } from "@/lib/utils";
import { Card } from "@/components/ui/card";
import { Notice, PageHeader } from "@/components/ui/page";
import { StatusBadge } from "@/components/ui/badge";
import { EmptyRow, Table, TD, TH, THead, TR } from "@/components/ui/table";
import { Pager, ParamSelect } from "@/components/filters/range-filter";
import { LiveRefresh } from "@/components/inventory/live-refresh";
import { StartCountButton } from "./start-count";

export const metadata = { title: "Stock counting" };
export const dynamic = "force-dynamic";
const PAGE = 30;

export default async function CountsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePagePermission("inventory.count");
  const sp = await searchParams;
  const status = typeof sp.status === "string" && ["open", "submitted", "completed", "cancelled"].includes(sp.status) ? sp.status : "";
  const page = Math.max(1, Number(sp.page) || 1);
  const supabase = await supabaseServer();
  let q = supabase.from("stock_counts").select("id, count_number, scope, status, note, started_by, started_at, submitted_at, completed_at, product_categories(name)", { count: "exact" })
    .order("started_at", { ascending: false }).range((page - 1) * PAGE, page * PAGE - 1);
  if (status) q = q.eq("status", status);
  const [{ data: counts, count, error }, { data: cats }, { data: staff }] = await Promise.all([
    q, supabase.from("product_categories").select("id, name").eq("active", true).order("name"), supabase.from("staff_directory").select("id, full_name"),
  ]);
  const ids = (counts ?? []).map((c) => c.id);
  const { data: items } = ids.length
    ? await supabase.from("stock_count_items").select("stock_count_id, counted_qty, variance").in("stock_count_id", ids).limit(50000)
    : { data: [] as { stock_count_id: string; counted_qty: number | null; variance: number | null }[] };
  const prog = new Map<string, { total: number; counted: number; diff: number }>();
  for (const i of items ?? []) {
    const p = prog.get(i.stock_count_id) ?? { total: 0, counted: 0, diff: 0 };
    p.total++; if (i.counted_qty !== null) p.counted++; if (i.variance !== null && Number(i.variance) !== 0) p.diff++;
    prog.set(i.stock_count_id, p);
  }
  const who = (id: string) => staff?.find((u) => u.id === id)?.full_name ?? "—";

  return (
    <div>
      <PageHeader title="Stock counting" description="Count what is on the shelf. Sales during a count are allowed: each product is compared with the stock at the moment it was counted."
        actions={<><LiveRefresh tables={["stock_counts"]} /><StartCountButton categories={cats ?? []} /></>} />
      <div className="mb-3"><ParamSelect name="status" label="Status" className="w-44" value={status} options={[{ value: "", label: "All counts" }, { value: "open", label: "In progress" }, { value: "submitted", label: "Waiting for approval" }, { value: "completed", label: "Completed" }, { value: "cancelled", label: "Cancelled" }]} /></div>
      {error ? <Notice tone="danger" className="mb-3">Could not load counts.</Notice> : null}
      <Card>
        <Table>
          <THead><tr><TH>Count</TH><TH>What</TH><TH>Started</TH><TH className="text-right">Counted</TH><TH className="text-right">Differences</TH><TH>Status</TH></tr></THead>
          <tbody>
            {(counts ?? []).length === 0 ? <EmptyRow colSpan={6}>No stock counts yet.</EmptyRow> : null}
            {(counts ?? []).map((c) => {
              const p = prog.get(c.id) ?? { total: 0, counted: 0, diff: 0 };
              return (
                <TR key={c.id}>
                  <TD><Link href={`/counts/${c.id}`} className="font-medium hover:text-accent hover:underline">{c.count_number}</Link>{c.note ? <div className="max-w-64 truncate text-[12px] text-muted">{c.note}</div> : null}</TD>
                  <TD>{c.scope === "all" ? "All products" : c.scope === "category" ? `Category: ${one(c.product_categories)?.name ?? "?"}` : "Selected products"}</TD>
                  <TD className="text-ink-2">{formatDateTime(c.started_at)}<div className="text-[12px]">{who(c.started_by)}</div></TD>
                  <TD className="num text-right">{p.counted} / {p.total}</TD>
                  <TD className={`num text-right ${p.diff ? "text-warning" : ""}`}>{p.diff}</TD>
                  <TD><StatusBadge status={c.status === "open" ? "open" : c.status} /></TD>
                </TR>
              );
            })}
          </tbody>
        </Table>
      </Card>
      <Pager page={page} hasNext={(count ?? 0) > page * PAGE} total={count} />
      {s.perms.has("approvals.decide") ? null : <p className="mt-2 text-xs text-muted">Differences above your business&apos;s limit go to an approver before stock is corrected.</p>}
    </div>
  );
}
