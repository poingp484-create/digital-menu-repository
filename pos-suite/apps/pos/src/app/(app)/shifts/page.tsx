import Link from "next/link";
import { formatDateTime, formatINR } from "@pos-suite/shared";
import { requirePagePermission } from "@/lib/session";
import { one } from "@/lib/utils";
import { supabaseServer } from "@/lib/supabase/server";
import { parseRange } from "@/lib/range";
import { Card } from "@/components/ui/card";
import { Notice, PageHeader } from "@/components/ui/page";
import { StatusBadge } from "@/components/ui/badge";
import { EmptyRow, Table, TD, TH, THead, TR } from "@/components/ui/table";
import { Pager, ParamSelect, RangeFilter } from "@/components/filters/range-filter";

export const metadata = { title: "Shifts" };
const PAGE = 50;

type Rec = { status: string; difference: number; counted_cash: number; expected_cash: number };

export default async function ShiftsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePagePermission("shifts.view_all");
  const sp = await searchParams;
  const range = parseRange(sp, "last7");
  const status = typeof sp.status === "string" ? sp.status : "";
  const user = typeof sp.user === "string" ? sp.user : "";
  const page = Math.max(1, Number(sp.page) || 1);
  const supabase = await supabaseServer();
  let q = supabase.from("shifts")
    .select("id, user_id, register_id, status, opening_cash, opened_at, closed_at, cash_reconciliations(status, difference, counted_cash, expected_cash)", { count: "exact" })
    .gte("opened_at", range.from.toISOString()).lt("opened_at", range.to.toISOString())
    .order("opened_at", { ascending: false }).range((page - 1) * PAGE, page * PAGE - 1);
  if (status === "open" || status === "closed") q = q.eq("status", status);
  if (user) q = q.eq("user_id", user);
  const [{ data: rows, count, error }, { data: staff }, { data: regs }] = await Promise.all([
    q,
    supabase.from("staff_directory").select("id, full_name, employee_code").order("full_name"),
    supabase.from("registers").select("id, name"),
  ]);
  const who = (id: string) => staff?.find((u) => u.id === id)?.full_name ?? "";
  const reg = (id: string | null) => regs?.find((r) => r.id === id)?.name ?? "";
  return (
    <div>
      <PageHeader title="Shifts" description="Every shift, its cash count and reconciliation outcome." />
      <div className="mb-3 flex flex-wrap gap-2">
        <RangeFilter preset={range.preset} fromYmd={range.fromYmd} toYmd={range.toYmd} />
        <ParamSelect name="status" label="Status" value={status} options={[{ value: "", label: "Open & closed" }, { value: "open", label: "Open" }, { value: "closed", label: "Closed" }]} />
        <ParamSelect name="user" label="Employee" value={user} options={[{ value: "", label: "All employees" }, ...(staff ?? []).map((u) => ({ value: u.id, label: `${u.full_name} (${u.employee_code})` }))]} />
      </div>
      {error ? <Notice tone="danger" className="mb-3">Could not load shifts.</Notice> : null}
      <Card>
        <Table>
          <THead><tr><TH>Employee</TH><TH>Counter</TH><TH>Opened</TH><TH>Closed</TH><TH className="text-right">Opening</TH><TH className="text-right">Expected</TH><TH className="text-right">Counted</TH><TH className="text-right">Difference</TH><TH>Status</TH></tr></THead>
          <tbody>
            {(rows ?? []).length === 0 ? <EmptyRow colSpan={9}>No shifts in this period.</EmptyRow> : null}
            {(rows ?? []).map((r) => {
              const rec = one<Rec>(r.cash_reconciliations as unknown as Rec | Rec[] | null);
              const diff = rec ? Number(rec.difference) : null;
              return (
                <TR key={r.id}>
                  <TD><Link className="font-medium text-accent hover:underline" href={`/shifts/${r.id}`}>{who(r.user_id)}</Link></TD>
                  <TD className="text-ink-2">{reg(r.register_id)}</TD>
                  <TD className="whitespace-nowrap text-ink-2">{formatDateTime(r.opened_at)}</TD>
                  <TD className="whitespace-nowrap text-ink-2">{r.closed_at ? formatDateTime(r.closed_at) : "—"}</TD>
                  <TD className="num text-right">{formatINR(r.opening_cash)}</TD>
                  <TD className="num text-right">{rec ? formatINR(rec.expected_cash) : "—"}</TD>
                  <TD className="num text-right">{rec ? formatINR(rec.counted_cash) : "—"}</TD>
                  <TD className={`num text-right font-medium ${diff === null ? "" : diff < 0 ? "text-danger" : diff > 0 ? "text-warning" : "text-success"}`}>{diff === null ? "—" : `${diff > 0 ? "+" : ""}${formatINR(diff)}`}</TD>
                  <TD><StatusBadge status={rec?.status ?? r.status} /></TD>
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
