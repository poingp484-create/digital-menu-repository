import Link from "next/link";
import { notFound } from "next/navigation";
import { formatDateTime, formatINR } from "@pos-suite/shared";
import { requirePagePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page";
import { StatusBadge } from "@/components/ui/badge";
import { EmptyRow, Table, TD, TH, THead, TR } from "@/components/ui/table";
import { buttonVariants } from "@/components/ui/button";
import { CashBreakdown, ShiftHeaderStats, type ShiftSummaryData } from "@/components/shifts/shift-summary";
import { CashActions } from "@/components/shifts/cash-actions";

export const metadata = { title: "Shift" };

export default async function ShiftDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePagePermission("shifts.view_all");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc("shift_summary", { p_shift_id: id });
  if (error || !data) notFound();
  const sum = data as unknown as ShiftSummaryData;
  const [{ data: bills }, { data: moves }, { data: expenses }] = await Promise.all([
    supabase.from("sales").select("id, invoice_number, sold_at, grand_total, status, source").eq("shift_id", id).order("sold_at", { ascending: false }).limit(500),
    supabase.from("cash_movements").select("id, type, amount, reason, created_at").eq("shift_id", id).order("created_at"),
    supabase.from("expenses").select("id, title, amount, paid_from_drawer, status, created_at").eq("shift_id", id).order("created_at"),
  ]);
  const open = sum.shift.status === "open";
  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <PageHeader
        title={`Shift · ${sum.user.full_name}`}
        description={`${sum.user.employee_code}${sum.register ? ` · ${sum.register.name}` : ""}`}
        actions={<Link className={buttonVariants({ variant: "ghost", size: "sm" })} href="/shifts">Back</Link>}
      />
      <ShiftHeaderStats s={sum} showSales />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader><CardTitle>Cash drawer</CardTitle></CardHeader>
          <CardBody className="space-y-4">
            <CashBreakdown s={sum} showExpected />
            {open && s.perms.has("cash.manage") ? <CashActions shiftId={id} employee={sum.user.full_name} expected={Number(sum.figures.expected_cash)} allowClose /> : null}
            {sum.reconciliation?.explanation ? <p className="text-sm"><span className="text-muted">Explanation:</span> {sum.reconciliation.explanation}</p> : null}
            {sum.shift.closing_note ? <p className="text-sm"><span className="text-muted">Note:</span> {sum.shift.closing_note}</p> : null}
          </CardBody>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>Bills ({(bills ?? []).length})</CardTitle></CardHeader>
          <div className="max-h-[420px] overflow-y-auto">
            <Table>
              <THead><tr><TH>Invoice</TH><TH>Time</TH><TH className="text-right">Total</TH><TH>Status</TH></tr></THead>
              <tbody>
                {(bills ?? []).length === 0 ? <EmptyRow colSpan={4}>No bills.</EmptyRow> : null}
                {(bills ?? []).map((b) => (
                  <TR key={b.id}>
                    <TD><Link className="num text-accent hover:underline" href={`/transactions/${b.id}`}>{b.invoice_number}</Link></TD>
                    <TD className="text-ink-2">{formatDateTime(b.sold_at)}</TD>
                    <TD className="num text-right">{formatINR(b.grand_total)}</TD>
                    <TD><StatusBadge status={b.status} /></TD>
                  </TR>
                ))}
              </tbody>
            </Table>
          </div>
        </Card>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Withdrawals & deposits</CardTitle></CardHeader>
          <ul className="divide-y divide-line text-sm">
            {(moves ?? []).length === 0 ? <li className="px-4 py-6 text-center text-muted">None.</li> : null}
            {(moves ?? []).map((m) => (
              <li key={m.id} className="flex justify-between px-4 py-2">
                <span>{m.type === "withdrawal" ? "Withdrawal" : "Deposit"} · <span className="text-muted">{m.reason}</span><div className="text-[12px] text-muted">{formatDateTime(m.created_at)}</div></span>
                <span className="num">{m.type === "withdrawal" ? "−" : "+"}{formatINR(m.amount)}</span>
              </li>
            ))}
          </ul>
        </Card>
        <Card>
          <CardHeader><CardTitle>Expenses in this shift</CardTitle></CardHeader>
          <ul className="divide-y divide-line text-sm">
            {(expenses ?? []).length === 0 ? <li className="px-4 py-6 text-center text-muted">None.</li> : null}
            {(expenses ?? []).map((e) => (
              <li key={e.id} className="flex justify-between px-4 py-2">
                <span>{e.title}<div className="text-[12px] text-muted">{formatDateTime(e.created_at)}{e.paid_from_drawer ? " · from drawer" : ""}{e.status !== "active" ? ` · ${e.status}` : ""}</div></span>
                <span className="num">{formatINR(e.amount)}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}
