import Link from "next/link";
import { formatDateTime, formatINR } from "@pos-suite/shared";
import { requirePagePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { parseRange } from "@/lib/range";
import { Card } from "@/components/ui/card";
import { Notice, PageHeader } from "@/components/ui/page";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { EmptyRow, Table, TD, TH, THead, TR } from "@/components/ui/table";
import { Pager, ParamSelect, RangeFilter, SearchBox } from "@/components/filters/range-filter";
import { buttonVariants } from "@/components/ui/button";

export const metadata = { title: "Transactions" };
const PAGE = 50;

export default async function TransactionsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePagePermission("sales.view_all", "sales.view_own");
  const sp = await searchParams;
  const all = s.perms.has("sales.view_all");
  const range = parseRange(sp, "today");
  const status = typeof sp.status === "string" ? sp.status : "";
  const cashier = typeof sp.cashier === "string" && all ? sp.cashier : "";
  const source = typeof sp.source === "string" ? sp.source : "";
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 60) : "";
  const page = Math.max(1, Number(sp.page) || 1);
  const supabase = await supabaseServer();

  let query = supabase
    .from("sales")
    .select("id, invoice_number, sold_at, cashier_id, customer_name, customer_phone, grand_total, refunded_total, status, source, payments(method_code, amount)", { count: "exact" })
    .gte("sold_at", range.from.toISOString())
    .lt("sold_at", range.to.toISOString())
    .order("sold_at", { ascending: false })
    .range((page - 1) * PAGE, page * PAGE - 1);
  if (!all) query = query.eq("cashier_id", s.user.id);
  if (status) query = query.eq("status", status);
  if (cashier) query = query.eq("cashier_id", cashier);
  if (source === "offline" || source === "online") query = query.eq("source", source);
  if (q) {
    const safe = q.replace(/[%_,()*"\\:]/g, "");
    query = query.or(`invoice_number.ilike.%${safe}%,customer_phone.ilike.%${safe}%,customer_name.ilike.%${safe}%`);
  }
  const [{ data: rows, count, error }, { data: staff }] = await Promise.all([
    query,
    all ? supabase.from("staff_directory").select("id, full_name, employee_code").order("full_name") : Promise.resolve({ data: [] as { id: string; full_name: string; employee_code: string }[] }),
  ]);
  const name = (id: string) => staff?.find((u) => u.id === id)?.full_name ?? "";
  const exportQs = new URLSearchParams({ range: range.preset, from: range.fromYmd, to: range.toYmd, ...(status && { status }), ...(cashier && { cashier }), ...(source && { source }), ...(q && { q }) });

  return (
    <div>
      <PageHeader
        title={all ? "Transactions" : "My Transactions"}
        description={`${range.label} · ${range.fromYmd === range.toYmd ? range.fromYmd : `${range.fromYmd} to ${range.toYmd}`}`}
        actions={s.perms.has("sales.export") ? (
          <>
            <a className={buttonVariants({ variant: "secondary", size: "sm" })} href={`/api/exports/transactions?${exportQs}&format=csv`}>Export CSV</a>
            <a className={buttonVariants({ variant: "secondary", size: "sm" })} href={`/api/exports/transactions?${exportQs}&format=xlsx`}>Export Excel</a>
          </>
        ) : null}
      />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <RangeFilter preset={range.preset} fromYmd={range.fromYmd} toYmd={range.toYmd} />
        <ParamSelect name="status" label="Status" value={status} options={[
          { value: "", label: "All statuses" }, { value: "completed", label: "Completed" }, { value: "partially_refunded", label: "Partially refunded" },
          { value: "refunded", label: "Refunded" }, { value: "cancelled", label: "Cancelled" },
        ]} />
        {all ? <ParamSelect name="cashier" label="Cashier" value={cashier} options={[{ value: "", label: "All cashiers" }, ...(staff ?? []).map((u) => ({ value: u.id, label: `${u.full_name} (${u.employee_code})` }))]} /> : null}
        <ParamSelect name="source" label="Source" className="w-36" value={source} options={[{ value: "", label: "Online & offline" }, { value: "online", label: "Online" }, { value: "offline", label: "Offline" }]} />
        <SearchBox value={q} placeholder="Invoice no., customer, phone" />
      </div>
      {range.error ? <Notice tone="warning" className="mb-3">{range.error}</Notice> : null}
      {error ? <Notice tone="danger" className="mb-3">Could not load transactions.</Notice> : null}
      <Card>
        <Table>
          <THead>
            <tr>
              <TH>Invoice</TH><TH>Date & time</TH>{all ? <TH>Cashier</TH> : null}<TH>Customer</TH><TH>Payment</TH>
              <TH className="text-right">Total</TH><TH>Status</TH>
            </tr>
          </THead>
          <tbody>
            {(rows ?? []).length === 0 ? <EmptyRow colSpan={all ? 7 : 6}>No bills in this period.</EmptyRow> : null}
            {(rows ?? []).map((r) => (
              <TR key={r.id}>
                <TD><Link className="num font-medium text-accent hover:underline" href={`/transactions/${r.id}`}>{r.invoice_number}</Link>{r.source === "offline" ? <Badge tone="info" className="ml-2">offline</Badge> : null}</TD>
                <TD className="whitespace-nowrap text-ink-2">{formatDateTime(r.sold_at)}</TD>
                {all ? <TD>{name(r.cashier_id)}</TD> : null}
                <TD className="text-ink-2">{r.customer_name || r.customer_phone || "—"}</TD>
                <TD className="text-ink-2">{[...new Set((r.payments ?? []).map((p) => p.method_code.toUpperCase()))].join(" + ")}</TD>
                <TD className="num text-right font-medium">
                  {formatINR(r.grand_total)}
                  {Number(r.refunded_total) > 0 ? <div className="text-[12px] font-normal text-danger">− {formatINR(r.refunded_total)} refunded</div> : null}
                </TD>
                <TD><StatusBadge status={r.status} /></TD>
              </TR>
            ))}
          </tbody>
        </Table>
      </Card>
      <Pager page={page} hasNext={(count ?? 0) > page * PAGE} total={count} />
    </div>
  );
}
