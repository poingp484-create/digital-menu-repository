import { formatDateTime, formatINR } from "@pos-suite/shared";
import { StatusBadge } from "@/components/ui/badge";
import { Stat } from "@/components/ui/page";

export interface ShiftSummaryData {
  shift: { id: string; status: string; opening_cash: number; opened_at: string; closed_at: string | null; closing_note: string | null };
  user: { id: string; full_name: string; employee_code: string };
  register: { id: string; name: string } | null;
  figures: {
    opening_cash: number; cash_sales: number; non_cash_sales: number; cash_refunds: number; cash_expenses: number;
    withdrawals: number; deposits: number; expected_cash: number; bill_count: number; sales_total: number;
  };
  reconciliation: {
    id: string; expected_cash: number; counted_cash: number; difference: number; explanation: string; status: string;
    opening_cash: number; cash_sales: number; cash_refunds: number; cash_expenses: number; withdrawals: number; deposits: number;
  } | null;
  duration_minutes: number;
}

function duration(min: number) {
  const h = Math.floor(min / 60);
  return h ? `${h} h ${min % 60} min` : `${min} min`;
}

/** Cash-drawer arithmetic for a shift, using the frozen reconciliation when closed. */
export function CashBreakdown({ s, showExpected }: { s: ShiftSummaryData; showExpected: boolean }) {
  const f = s.reconciliation ?? s.figures;
  const rows: [string, number, string][] = [
    ["Opening cash", f.opening_cash, ""],
    ["Cash sales", f.cash_sales, "+"],
    ["Cash refunds", f.cash_refunds, "−"],
    ["Expenses paid from drawer", f.cash_expenses, "−"],
    ["Withdrawals", f.withdrawals, "−"],
    ["Deposits", f.deposits, "+"],
  ];
  return (
    <dl className="num divide-y divide-line text-sm">
      {rows.map(([l, v, sign]) => (
        <div key={l} className="flex justify-between py-1.5">
          <dt className="text-ink-2">{sign ? <span className="mr-1 inline-block w-3 text-muted">{sign}</span> : <span className="mr-1 inline-block w-3" />}{l}</dt>
          <dd>{formatINR(v)}</dd>
        </div>
      ))}
      {showExpected || s.reconciliation ? (
        <div className="flex justify-between py-1.5 font-semibold"><dt>Expected cash</dt><dd>{formatINR(f.expected_cash)}</dd></div>
      ) : null}
      {s.reconciliation ? (
        <>
          <div className="flex justify-between py-1.5"><dt>Counted cash</dt><dd>{formatINR(s.reconciliation.counted_cash)}</dd></div>
          <div className={`flex justify-between py-1.5 font-semibold ${Number(s.reconciliation.difference) < 0 ? "text-danger" : Number(s.reconciliation.difference) > 0 ? "text-warning" : "text-success"}`}>
            <dt>Difference {Number(s.reconciliation.difference) < 0 ? "(short)" : Number(s.reconciliation.difference) > 0 ? "(excess)" : ""}</dt>
            <dd>{Number(s.reconciliation.difference) > 0 ? "+" : ""}{formatINR(s.reconciliation.difference)}</dd>
          </div>
        </>
      ) : null}
    </dl>
  );
}

export function ShiftHeaderStats({ s, showSales }: { s: ShiftSummaryData; showSales: boolean }) {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Stat label="Opened" value={<span className="text-base">{formatDateTime(s.shift.opened_at)}</span>} sub={`${duration(s.duration_minutes)}${s.register ? ` · ${s.register.name}` : ""}`} />
      <Stat label="Bills" value={s.figures.bill_count} />
      {showSales ? <Stat label="Sales" value={formatINR(s.figures.sales_total)} sub={`Non-cash ${formatINR(s.figures.non_cash_sales)}`} /> : null}
      <Stat label="Status" value={<StatusBadge status={s.reconciliation?.status ?? s.shift.status} />} sub={s.shift.closed_at ? `Closed ${formatDateTime(s.shift.closed_at)}` : undefined} />
    </div>
  );
}
