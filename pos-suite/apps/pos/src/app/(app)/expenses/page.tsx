import { formatDate, formatINR } from "@pos-suite/shared";
import { requirePagePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { parseRange } from "@/lib/range";
import { Card } from "@/components/ui/card";
import { Notice, PageHeader, Stat } from "@/components/ui/page";
import { StatusBadge } from "@/components/ui/badge";
import { EmptyRow, Table, TD, TH, THead, TR } from "@/components/ui/table";
import { Pager, ParamSelect, RangeFilter } from "@/components/filters/range-filter";
import { ExpenseForm, ExpenseRowActions, CategoryManager } from "./expense-client";

export const metadata = { title: "Expenses" };
const PAGE = 50;

export default async function ExpensesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePagePermission("expenses.create", "expenses.manage");
  const manage = s.perms.has("expenses.manage");
  const sp = await searchParams;
  const range = parseRange(sp, "this_month");
  const category = typeof sp.category === "string" ? sp.category : "";
  const status = typeof sp.status === "string" ? sp.status : "active";
  const page = Math.max(1, Number(sp.page) || 1);
  const supabase = await supabaseServer();

  // expense_date is a business-local calendar date, so filter on the Y-M-D strings.
  let q = supabase.from("expenses")
    .select("id, title, category_id, amount, expense_date, payment_method, paid_from_drawer, description, receipt_path, recorded_by, status, void_reason, version, created_at", { count: "exact" })
    .gte("expense_date", range.fromYmd).lte("expense_date", range.toYmd)
    .order("expense_date", { ascending: false }).order("created_at", { ascending: false })
    .range((page - 1) * PAGE, page * PAGE - 1);
  if (category) q = q.eq("category_id", category);
  if (status === "active" || status === "voided") q = q.eq("status", status);
  let tq = supabase.from("expenses").select("amount, category_id").eq("status", "active").gte("expense_date", range.fromYmd).lte("expense_date", range.toYmd).limit(20000);
  if (category) tq = tq.eq("category_id", category);
  const [{ data: rows, count, error }, { data: cats }, { data: staff }, { data: totals }, { data: shift }] = await Promise.all([
    q,
    supabase.from("expense_categories").select("id, name, employee_allowed, active").order("name"),
    supabase.from("staff_directory").select("id, full_name"),
    tq,
    supabase.from("shifts").select("id").eq("user_id", s.user.id).eq("status", "open").maybeSingle(),
  ]);
  const catName = (id: string) => cats?.find((c) => c.id === id)?.name ?? "";
  const who = (id: string) => staff?.find((u) => u.id === id)?.full_name ?? "";
  const total = (totals ?? []).reduce((a, r) => a + Number(r.amount), 0);
  const byCat = new Map<string, number>();
  for (const r of totals ?? []) byCat.set(r.category_id, (byCat.get(r.category_id) ?? 0) + Number(r.amount));
  const top = [...byCat.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
  const usable = (cats ?? []).filter((c) => c.active && (manage || c.employee_allowed));

  return (
    <div>
      <PageHeader
        title={manage ? "Expenses" : "My Expenses"}
        description={`${range.label} · ${range.fromYmd} to ${range.toYmd}`}
        actions={<ExpenseForm categories={usable.map((c) => ({ id: c.id, name: c.name }))} tenantId={s.user.tenant_id} hasOpenShift={!!shift} />}
      />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={manage ? "Total expenses" : "My expenses"} value={formatINR(total)} sub={`${(totals ?? []).length} entries`} />
        {top.map(([id, v]) => <Stat key={id} label={catName(id)} value={formatINR(v)} sub={total ? `${((v / total) * 100).toFixed(1)}% of total` : undefined} />)}
      </div>
      <div className="mb-3 flex flex-wrap gap-2">
        <RangeFilter preset={range.preset} fromYmd={range.fromYmd} toYmd={range.toYmd} />
        <ParamSelect name="category" label="Category" value={category} options={[{ value: "", label: "All categories" }, ...(cats ?? []).map((c) => ({ value: c.id, label: c.name }))]} />
        <ParamSelect name="status" label="Status" className="w-36" value={status} options={[{ value: "active", label: "Active" }, { value: "voided", label: "Voided" }, { value: "all", label: "All" }]} />
      </div>
      {error ? <Notice tone="danger" className="mb-3">Could not load expenses.</Notice> : null}
      <Card>
        <Table>
          <THead><tr><TH>Date</TH><TH>Title</TH><TH>Category</TH><TH>Paid by</TH>{manage ? <TH>Recorded by</TH> : null}<TH className="text-right">Amount</TH><TH>Status</TH><TH /></tr></THead>
          <tbody>
            {(rows ?? []).length === 0 ? <EmptyRow colSpan={manage ? 8 : 7}>No expenses in this period.</EmptyRow> : null}
            {(rows ?? []).map((r) => (
              <TR key={r.id}>
                <TD className="whitespace-nowrap text-ink-2">{formatDate(`${r.expense_date}T12:00:00+05:30`)}</TD>
                <TD>{r.title}{r.description ? <div className="max-w-xs truncate text-[12px] text-muted">{r.description}</div> : null}{r.void_reason ? <div className="text-[12px] text-danger">Voided: {r.void_reason}</div> : null}</TD>
                <TD className="text-ink-2">{catName(r.category_id)}</TD>
                <TD className="text-ink-2">{r.payment_method.replace("_", " ")}{r.paid_from_drawer ? " (drawer)" : ""}</TD>
                {manage ? <TD className="text-ink-2">{who(r.recorded_by)}</TD> : null}
                <TD className="num text-right font-medium">{formatINR(r.amount)}</TD>
                <TD><StatusBadge status={r.status} />{r.version > 1 ? <span className="ml-1 text-[11px] text-muted">edited</span> : null}</TD>
                <TD className="text-right">
                  <ExpenseRowActions
                    expense={{ id: r.id, title: r.title, category_id: r.category_id, amount: String(r.amount), expense_date: r.expense_date, payment_method: r.payment_method, description: r.description, receipt_path: r.receipt_path, status: r.status, paid_from_drawer: r.paid_from_drawer, version: r.version }}
                    categories={(cats ?? []).map((c) => ({ id: c.id, name: c.name }))}
                    manage={manage}
                    tenantId={s.user.tenant_id}
                  />
                </TD>
              </TR>
            ))}
          </tbody>
        </Table>
      </Card>
      <Pager page={page} hasNext={(count ?? 0) > page * PAGE} total={count} />
      {manage ? <CategoryManager categories={cats ?? []} tenantId={s.user.tenant_id} /> : null}
    </div>
  );
}
