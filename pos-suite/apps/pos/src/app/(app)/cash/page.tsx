import Link from "next/link";
import { formatDateTime, formatINR } from "@pos-suite/shared";
import { requirePagePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Notice, PageHeader, Stat } from "@/components/ui/page";
import type { ShiftSummaryData } from "@/components/shifts/shift-summary";
import { CashActions } from "@/components/shifts/cash-actions";

export const metadata = { title: "Cash Management" };

export default async function CashPage() {
  const s = await requirePagePermission("cash.manage");
  const supabase = await supabaseServer();
  const { data: open } = await supabase.from("shifts").select("id").eq("status", "open").order("opened_at");
  const summaries = (await Promise.all((open ?? []).map((o) => supabase.rpc("shift_summary", { p_shift_id: o.id }))))
    .map((r) => r.data as unknown as ShiftSummaryData | null).filter((x): x is ShiftSummaryData => !!x);
  const { data: moves } = await supabase.from("cash_movements").select("id, shift_id, type, amount, reason, created_at, created_by").order("created_at", { ascending: false }).limit(30);
  const { data: staff } = await supabase.from("staff_directory").select("id, full_name");
  const who = (id: string) => staff?.find((u) => u.id === id)?.full_name ?? "";
  const totalExpected = summaries.reduce((a, x) => a + Number(x.figures.expected_cash), 0);
  return (
    <div className="space-y-5">
      <PageHeader title="Cash Management" description="Cash in open drawers, withdrawals to the safe or bank, and float top-ups." />
      {!s.perms.has("shifts.view_all") ? <Notice tone="warning">Seeing other employees’ drawers also needs the “view all shifts” permission.</Notice> : null}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Open drawers" value={summaries.length} />
        <Stat label="Expected cash in drawers" value={formatINR(totalExpected)} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {summaries.length === 0 ? <Card><CardBody className="text-sm text-muted">No shift is open right now.</CardBody></Card> : null}
        {summaries.map((x) => (
          <Card key={x.shift.id}>
            <CardHeader>
              <CardTitle><Link className="hover:underline" href={`/shifts/${x.shift.id}`}>{x.user.full_name}</Link> <span className="font-normal text-muted">· {x.register?.name ?? ""} · since {formatDateTime(x.shift.opened_at)}</span></CardTitle>
            </CardHeader>
            <CardBody className="space-y-3">
              <dl className="num grid grid-cols-2 gap-x-6 gap-y-1 text-sm">
                <dt className="text-muted">Opening</dt><dd className="text-right">{formatINR(x.figures.opening_cash)}</dd>
                <dt className="text-muted">Cash sales</dt><dd className="text-right">{formatINR(x.figures.cash_sales)}</dd>
                <dt className="text-muted">Cash refunds</dt><dd className="text-right">− {formatINR(x.figures.cash_refunds)}</dd>
                <dt className="text-muted">Drawer expenses</dt><dd className="text-right">− {formatINR(x.figures.cash_expenses)}</dd>
                <dt className="text-muted">Withdrawals</dt><dd className="text-right">− {formatINR(x.figures.withdrawals)}</dd>
                <dt className="text-muted">Deposits</dt><dd className="text-right">+ {formatINR(x.figures.deposits)}</dd>
                <dt className="font-semibold">Expected now</dt><dd className="text-right font-semibold">{formatINR(x.figures.expected_cash)}</dd>
              </dl>
              <CashActions shiftId={x.shift.id} employee={x.user.full_name} expected={Number(x.figures.expected_cash)} allowClose={x.user.id !== s.user.id} />
            </CardBody>
          </Card>
        ))}
      </div>
      <Card>
        <CardHeader><CardTitle>Recent withdrawals & deposits</CardTitle></CardHeader>
        <ul className="divide-y divide-line text-sm">
          {(moves ?? []).length === 0 ? <li className="px-4 py-6 text-center text-muted">None yet.</li> : null}
          {(moves ?? []).map((m) => (
            <li key={m.id} className="flex justify-between px-4 py-2">
              <span>{m.type === "withdrawal" ? "Withdrawal" : "Deposit"} · {m.reason}<div className="text-[12px] text-muted">{formatDateTime(m.created_at)} · by {who(m.created_by)} · <Link className="underline" href={`/shifts/${m.shift_id}`}>shift</Link></div></span>
              <span className="num">{m.type === "withdrawal" ? "−" : "+"}{formatINR(m.amount)}</span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
