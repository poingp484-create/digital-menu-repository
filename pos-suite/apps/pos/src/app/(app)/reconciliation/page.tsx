import Link from "next/link";
import { formatDateTime, formatINR } from "@pos-suite/shared";
import { requirePagePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { parseRange } from "@/lib/range";
import { Card } from "@/components/ui/card";
import { Notice, PageHeader, Stat } from "@/components/ui/page";
import { StatusBadge } from "@/components/ui/badge";
import { EmptyRow, Table, TD, TH, THead, TR } from "@/components/ui/table";
import { Pager, ParamSelect, RangeFilter } from "@/components/filters/range-filter";

export const metadata = { title: "Reconciliation" };
const PAGE = 50;

export default async function ReconciliationPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePagePermission("shifts.view_all");
  const sp = await searchParams;
  const range = parseRange(sp, "last30");
  const status = typeof sp.status === "string" ? sp.status : "";
  const page = Math.max(1, Number(sp.page) || 1);
  const supabase = await supabaseServer();
  let q = supabase.from("cash_reconciliations")
    .select("id, shift_id, expected_cash, counted_cash, difference, status, explanation, created_at, created_by, approval_request_id, shifts(user_id)", { count: "exact" })
    .gte("created_at", range.from.toISOString()).lt("created_at", range.to.toISOString())
    .order("created_at", { ascending: false }).range((page - 1) * PAGE, page * PAGE - 1);
  if (status) q = q.eq("status", status);
  const [{ data: rows, count, error }, { data: staff }, { data: totals }] = await Promise.all([
    q,
    supabase.from("staff_directory").select("id, full_name"),
    supabase.from("cash_reconciliations").select("difference, status").gte("created_at", range.from.toISOString()).lt("created_at", range.to.toISOString()).limit(10000),
  ]);
  const who = (id: string | undefined) => staff?.find((u) => u.id === id)?.full_name ?? "";
  const short = (totals ?? []).filter((r) => Number(r.difference) < 0).reduce((a, r) => a + Number(r.difference), 0);
  const excess = (totals ?? []).filter((r) => Number(r.difference) > 0).reduce((a, r) => a + Number(r.difference), 0);
  const pendingCount = (totals ?? []).filter((r) => r.status === "pending_approval").length;
  return (
    <div>
      <PageHeader title="Reconciliation" description="Cash counted at each shift close compared with the expected cash." />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Closed shifts" value={(totals ?? []).length} />
        <Stat label="Total short" value={formatINR(short)} tone={short < 0 ? "danger" : undefined} />
        <Stat label="Total excess" value={formatINR(excess)} tone={excess > 0 ? "warning" : undefined} />
        <Stat label="Awaiting approval" value={pendingCount} tone={pendingCount ? "warning" : undefined} sub={pendingCount && s.perms.has("approvals.decide") ? <Link className="text-accent underline" href="/approvals?type=cash_discrepancy">Review</Link> : undefined} />
      </div>
      <div className="mb-3 flex flex-wrap gap-2">
        <RangeFilter preset={range.preset} fromYmd={range.fromYmd} toYmd={range.toYmd} />
        <ParamSelect name="status" label="Status" value={status} options={[
          { value: "", label: "All outcomes" }, { value: "balanced", label: "Balanced" }, { value: "within_tolerance", label: "Within tolerance" },
          { value: "pending_approval", label: "Awaiting approval" }, { value: "approved", label: "Approved" }, { value: "disputed", label: "Disputed" },
        ]} />
      </div>
      {error ? <Notice tone="danger" className="mb-3">Could not load reconciliations.</Notice> : null}
      <Card>
        <Table>
          <THead><tr><TH>Closed</TH><TH>Employee</TH><TH className="text-right">Expected</TH><TH className="text-right">Counted</TH><TH className="text-right">Difference</TH><TH>Explanation</TH><TH>Status</TH></tr></THead>
          <tbody>
            {(rows ?? []).length === 0 ? <EmptyRow colSpan={7}>No reconciliations in this period.</EmptyRow> : null}
            {(rows ?? []).map((r) => {
              const d = Number(r.difference);
              const sh = (Array.isArray(r.shifts) ? r.shifts[0] : r.shifts) as { user_id: string } | null;
              return (
                <TR key={r.id}>
                  <TD className="whitespace-nowrap"><Link className="text-accent hover:underline" href={`/shifts/${r.shift_id}`}>{formatDateTime(r.created_at)}</Link></TD>
                  <TD>{who(sh?.user_id)}</TD>
                  <TD className="num text-right">{formatINR(r.expected_cash)}</TD>
                  <TD className="num text-right">{formatINR(r.counted_cash)}</TD>
                  <TD className={`num text-right font-medium ${d < 0 ? "text-danger" : d > 0 ? "text-warning" : "text-success"}`}>{d > 0 ? "+" : ""}{formatINR(d)}</TD>
                  <TD className="max-w-xs truncate text-ink-2" title={r.explanation}>{r.explanation || "—"}</TD>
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
