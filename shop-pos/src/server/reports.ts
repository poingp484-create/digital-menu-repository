// Dashboard figures and reports. Every number is computed from database records.
import type { Db, Row } from './db';
import { bizDate } from './db';
import { ApiError } from './http';
import { cashBreakdown } from './services';
import { listCreditors } from './credit';
import { CREDIT_METHOD } from '../shared/credit';
import type { Column, Report } from './exporters';

export interface Range {
  from: string;
  to: string;
}

export function parseRange(q: URLSearchParams): Range {
  const today = bizDate();
  const from = q.get('from') || today;
  const to = q.get('to') || from;
  const re = /^\d{4}-\d{2}-\d{2}$/;
  if (!re.test(from) || !re.test(to)) throw new ApiError(400, 'Dates must be YYYY-MM-DD');
  if (from > to) throw new ApiError(400, 'The start date is after the end date');
  return { from, to };
}

function days(r: Range): number {
  return Math.round((Date.parse(r.to) - Date.parse(r.from)) / 86400000) + 1;
}

function shift(date: string, d: number): string {
  const t = new Date(date + 'T12:00:00Z');
  t.setUTCDate(t.getUTCDate() + d);
  return t.toISOString().slice(0, 10);
}

export function previousRange(r: Range): Range {
  const n = days(r);
  return { from: shift(r.from, -n), to: shift(r.from, -1) };
}

export function salesTotals(db: Db, r: Range) {
  const s = db.get<Row>(
    `SELECT COUNT(*) bills, COALESCE(SUM(total),0) gross, COALESCE(SUM(discount_total),0) discounts,
            COALESCE(SUM(cgst+sgst+igst),0) tax FROM sales WHERE biz_date BETWEEN ? AND ?`, r.from, r.to)!;
  const refunds = db.get<Row>(`SELECT COUNT(*) n, COALESCE(SUM(amount),0) v FROM refunds WHERE status='approved' AND biz_date BETWEEN ? AND ?`, r.from, r.to)!;
  const methods = db.all<Row>(
    `SELECT CASE WHEN p.method_code = '${CREDIT_METHOD}' THEN 'credit' ELSE p.kind END k, COALESCE(SUM(p.amount),0) amount, COALESCE(SUM(p.tendered),0) tendered, COALESCE(SUM(p.change),0) change, COUNT(*) n
       FROM sale_payments p JOIN sales s ON s.id = p.sale_id WHERE s.biz_date BETWEEN ? AND ? GROUP BY k`, r.from, r.to);
  const byKind = (k: string) => methods.find((m) => m.k === k) ?? { amount: 0, tendered: 0, change: 0, n: 0 };
  const expenses = db.get<Row>(`SELECT COUNT(*) n, COALESCE(SUM(amount),0) v FROM expenses WHERE voided = 0 AND expense_date BETWEEN ? AND ?`, r.from, r.to)!;
  return {
    bills: s.bills as number,
    grossSales: s.gross as number,
    discounts: s.discounts as number,
    tax: s.tax as number,
    refunds: refunds.v as number,
    refundCount: refunds.n as number,
    netSales: (s.gross as number) - (refunds.v as number),
    averageBill: s.bills ? Math.round(s.gross / s.bills) : 0,
    cash: byKind('cash').amount as number,
    cashReceived: byKind('cash').tendered as number,
    changeReturned: byKind('cash').change as number,
    upi: byKind('upi').amount as number,
    card: byKind('card').amount as number,
    other: byKind('other').amount as number,
    credit: byKind('credit').amount as number,
    creditCollected: db.get<{ v: number }>('SELECT COALESCE(SUM(amount),0) v FROM credit_payments WHERE voided = 0 AND biz_date BETWEEN ? AND ?', r.from, r.to)!.v,
    expenses: expenses.v as number,
    expenseCount: expenses.n as number,
  };
}

/** Adds empty buckets so the chart shows the whole period (shop hours, every day, every month). */
function fillTrend(rows: Row[], unit: 'hour' | 'day' | 'month', r: Range): Row[] {
  const by = new Map(rows.map((x) => [String(x.bucket), x]));
  const keys: (string | number)[] = [];
  if (unit === 'hour') {
    const hours = rows.map((x) => Number(x.bucket));
    const lo = Math.min(8, ...hours);
    const hi = Math.max(21, ...hours);
    for (let h = lo; h <= hi; h++) keys.push(h);
  } else {
    const d = new Date(r.from + 'T00:00:00Z');
    const end = new Date(r.to + 'T00:00:00Z');
    while (d <= end) {
      const k = d.toISOString().slice(0, unit === 'day' ? 10 : 7);
      if (keys[keys.length - 1] !== k) keys.push(k);
      d.setUTCDate(d.getUTCDate() + 1);
    }
  }
  return keys.map((k) => by.get(String(k)) ?? { bucket: k, bills: 0, total: 0 });
}

export function dashboard(db: Db, r: Range) {
  const cur = salesTotals(db, r);
  const prevRange = previousRange(r);
  const prev = salesTotals(db, prevRange);
  const n = days(r);
  let trend: Row[];
  if (n === 1) {
    trend = db.all(`SELECT CAST(strftime('%H', created_at, 'localtime') AS INTEGER) bucket, COUNT(*) bills, SUM(total) total FROM sales WHERE biz_date = ? GROUP BY bucket ORDER BY bucket`, r.from);
  } else if (n <= 62) {
    trend = db.all(`SELECT biz_date bucket, COUNT(*) bills, SUM(total) total FROM sales WHERE biz_date BETWEEN ? AND ? GROUP BY biz_date ORDER BY biz_date`, r.from, r.to);
  } else {
    trend = db.all(`SELECT substr(biz_date,1,7) bucket, COUNT(*) bills, SUM(total) total FROM sales WHERE biz_date BETWEEN ? AND ? GROUP BY bucket ORDER BY bucket`, r.from, r.to);
  }
  const trendUnit = n === 1 ? 'hour' : n <= 62 ? 'day' : 'month';
  trend = fillTrend(trend, trendUnit, r);

  // Cash: sessions opened in range.
  const sessions = db.all(
    `SELECT cs.*, rg.name register_name, ou.full_name opened_by_name, cu.full_name closed_by_name FROM cash_sessions cs
       JOIN registers rg ON rg.id = cs.register_id JOIN users ou ON ou.id = cs.opened_by LEFT JOIN users cu ON cu.id = cs.closed_by
      WHERE cs.biz_date BETWEEN ? AND ? OR cs.status = 'open' ORDER BY cs.id DESC`, r.from, r.to);
  let opening = 0, expected = 0, actual = 0, discrepancy = 0, closedCount = 0;
  const sessionRows = sessions.map((s) => {
    const b = cashBreakdown(db, s.id);
    const inRange = s.biz_date >= r.from && s.biz_date <= r.to;
    if (inRange) {
      opening += s.opening_cash;
      expected += s.status === 'closed' ? s.expected_cash : b.expectedCash;
      if (s.status === 'closed') { actual += s.counted_cash; discrepancy += s.discrepancy; closedCount++; }
    }
    return { ...s, breakdown: b, liveExpected: s.status === 'closed' ? s.expected_cash : b.expectedCash, inRange };
  });

  const employees = db.all(
    `SELECT u.id, u.full_name, u.employee_code, u.role,
            (SELECT COUNT(*) FROM sales s WHERE s.user_id = u.id AND s.biz_date BETWEEN ?1 AND ?2) bills,
            (SELECT COALESCE(SUM(total),0) FROM sales s WHERE s.user_id = u.id AND s.biz_date BETWEEN ?1 AND ?2) total,
            (SELECT COUNT(*) FROM refunds f WHERE f.requested_by = u.id AND substr(f.requested_at,1,10) BETWEEN ?1 AND ?2) refund_requests,
            (SELECT MAX(started_at) FROM shifts sh WHERE sh.user_id = u.id) last_shift_start,
            (SELECT COUNT(*) FROM shifts sh WHERE sh.user_id = u.id AND sh.ended_at IS NULL) on_shift
       FROM users u WHERE u.active = 1 ORDER BY total DESC, u.full_name`, r.from, r.to);

  const alerts: { level: 'alert' | 'warning' | 'info'; text: string; link?: string }[] = [];
  const pending = db.get<{ n: number }>(`SELECT COUNT(*) n FROM refunds WHERE status = 'pending'`)!.n;
  if (pending) alerts.push({ level: 'warning', text: `${pending} refund/cancellation request${pending > 1 ? 's' : ''} waiting for approval`, link: 'approvals' });
  const low = db.get<{ n: number }>(`SELECT COUNT(*) n FROM products WHERE active = 1 AND track_stock = 1 AND stock_milli <= low_stock_milli`)!.n;
  if (low) alerts.push({ level: 'info', text: `${low} product${low > 1 ? 's are' : ' is'} low on stock`, link: 'inventory' });
  const disc = db.all(`SELECT cs.id, cs.discrepancy, rg.name FROM cash_sessions cs JOIN registers rg ON rg.id = cs.register_id WHERE cs.status='closed' AND cs.discrepancy <> 0 AND cs.biz_date BETWEEN ? AND ?`, r.from, r.to);
  for (const d of disc) alerts.push({ level: Math.abs(d.discrepancy) >= 10000 ? 'alert' : 'warning', text: `Cash ${d.discrepancy < 0 ? 'short' : 'over'} by ₹${(Math.abs(d.discrepancy) / 100).toFixed(2)} at ${d.name} (session #${d.id})`, link: 'cash' });
  const failedLogins = db.get<{ n: number }>(`SELECT COUNT(*) n FROM audit_log WHERE action = 'auth.login_failed' AND substr(ts,1,10) >= ?`, shift(bizDate(), -1))!.n;
  if (failedLogins >= 5) alerts.push({ level: 'warning', text: `${failedLogins} failed login attempts in the last 2 days`, link: 'audit' });

  return {
    range: r,
    previousRange: prevRange,
    current: cur,
    previous: prev,
    cash: { opening, expected, actual, discrepancy, closedCount, sessions: sessionRows },
    trend,
    trendUnit,
    employees,
    alerts,
    recent: db.all(
      `SELECT s.id, s.bill_no, s.total, s.created_at, s.mode, u.full_name employee, rg.name register,
              (SELECT GROUP_CONCAT(method_name, ' + ') FROM sale_payments p WHERE p.sale_id = s.id) methods
         FROM sales s JOIN users u ON u.id = s.user_id JOIN registers rg ON rg.id = s.register_id ORDER BY s.id DESC LIMIT 8`),
  };
}

// ---------------------------------------------------------------- reports

export const REPORT_TYPES: Record<string, string> = {
  'sales-summary': 'Sales summary',
  transactions: 'Transactions',
  employees: 'Employee performance',
  payments: 'Payment methods',
  expenses: 'Expenses',
  cash: 'Cash reconciliation',
  inventory: 'Inventory & stock value',
  'stock-movements': 'Stock movements',
  refunds: 'Refunds & cancellations',
  creditors: 'Credit customers',
  'credit-payments': 'Credit payments received',
  gst: 'GST summary',
  attendance: 'Attendance',
  audit: 'Audit log',
};

const c = (key: string, label: string, type: Column['type'] = 'text'): Column => ({ key, label, type });

export function buildReport(db: Db, type: string, r: Range, q: URLSearchParams): Report {
  const subtitle = r.from === r.to ? r.from : `${r.from} to ${r.to}`;
  const base = { title: REPORT_TYPES[type] ?? 'Report', subtitle };
  switch (type) {
    case 'sales-summary': {
      const g = q.get('groupBy') || 'day';
      const expr = g === 'year' ? `substr(biz_date,1,4)` : g === 'month' ? `substr(biz_date,1,7)` : g === 'week' ? `strftime('%Y-W%W', biz_date)` : 'biz_date';
      const rows = db.all(
        `SELECT ${expr} period, COUNT(*) bills, SUM(subtotal) subtotal, SUM(discount_total) discounts, SUM(cgst+sgst+igst) tax, SUM(total) gross,
                (SELECT COALESCE(SUM(p.amount),0) FROM sale_payments p JOIN sales x ON x.id=p.sale_id WHERE ${expr.replace(/biz_date/g, 'x.biz_date')} = ${expr} AND x.biz_date BETWEEN ?1 AND ?2 AND p.kind='cash') cash,
                (SELECT COALESCE(SUM(p.amount),0) FROM sale_payments p JOIN sales x ON x.id=p.sale_id WHERE ${expr.replace(/biz_date/g, 'x.biz_date')} = ${expr} AND x.biz_date BETWEEN ?1 AND ?2 AND p.kind='upi') upi,
                (SELECT COALESCE(SUM(p.amount),0) FROM sale_payments p JOIN sales x ON x.id=p.sale_id WHERE ${expr.replace(/biz_date/g, 'x.biz_date')} = ${expr} AND x.biz_date BETWEEN ?1 AND ?2 AND p.kind='card') card,
                (SELECT COALESCE(SUM(p.amount),0) FROM sale_payments p JOIN sales x ON x.id=p.sale_id WHERE ${expr.replace(/biz_date/g, 'x.biz_date')} = ${expr} AND x.biz_date BETWEEN ?1 AND ?2 AND p.kind='other' AND p.method_code <> '${CREDIT_METHOD}') other,
                (SELECT COALESCE(SUM(p.amount),0) FROM sale_payments p JOIN sales x ON x.id=p.sale_id WHERE ${expr.replace(/biz_date/g, 'x.biz_date')} = ${expr} AND x.biz_date BETWEEN ?1 AND ?2 AND p.method_code = '${CREDIT_METHOD}') credit,
                (SELECT COALESCE(SUM(f.amount),0) FROM refunds f WHERE f.status='approved' AND ${expr.replace(/biz_date/g, 'f.biz_date')} = ${expr} AND f.biz_date BETWEEN ?1 AND ?2) refunds
           FROM sales WHERE biz_date BETWEEN ?1 AND ?2 GROUP BY period ORDER BY period`, r.from, r.to);
      rows.forEach((x) => (x.net = x.gross - x.refunds));
      const t = salesTotals(db, r);
      return {
        ...base, title: `Sales summary (${g === 'day' ? 'daily' : g + 'ly'})`,
        columns: [c('period', 'Period'), c('bills', 'Bills', 'number'), c('subtotal', 'Subtotal', 'money'), c('discounts', 'Discounts', 'money'), c('tax', 'GST', 'money'), c('gross', 'Gross sales', 'money'), c('refunds', 'Refunds', 'money'), c('net', 'Net sales', 'money'), c('cash', 'Cash', 'money'), c('upi', 'UPI', 'money'), c('card', 'Card', 'money'), c('other', 'Other', 'money'), c('credit', 'On credit', 'money')],
        rows,
        summary: [
          { label: 'Bills', value: t.bills, type: 'number' }, { label: 'Gross sales', value: t.grossSales, type: 'money' },
          { label: 'Refunds', value: t.refunds, type: 'money' }, { label: 'Net sales', value: t.netSales, type: 'money' },
          { label: 'Average bill', value: t.averageBill, type: 'money' }, { label: 'Expenses', value: t.expenses, type: 'money' },
        ],
      };
    }
    case 'transactions': {
      const emp = q.get('employee');
      const rows = db.all(
        `SELECT s.id, s.bill_no, s.created_at, u.employee_code, u.full_name employee, rg.name register, s.mode, s.invoice_type, s.customer_name,
                s.subtotal, s.discount_total, (s.cgst+s.sgst+s.igst) tax, s.total, s.amount_received, s.change_returned,
                (SELECT GROUP_CONCAT(method_name || ' ' || printf('%.2f', amount/100.0), ' + ') FROM sale_payments p WHERE p.sale_id = s.id) methods,
                (SELECT COALESCE(SUM(amount),0) FROM refunds f WHERE f.sale_id = s.id AND f.status='approved') refunded
           FROM sales s JOIN users u ON u.id = s.user_id JOIN registers rg ON rg.id = s.register_id
          WHERE s.biz_date BETWEEN ?1 AND ?2 AND (?3 = 0 OR s.user_id = ?3) ORDER BY s.id`, r.from, r.to, Number(emp) || 0);
      return {
        ...base,
        columns: [c('bill_no', 'Bill no'), c('created_at', 'Date & time', 'datetime'), c('employee_code', 'Emp'), c('register', 'Counter'), c('mode', 'Mode'), c('methods', 'Payment'), c('total', 'Total', 'money'), c('amount_received', 'Received', 'money'), c('change_returned', 'Change', 'money'), c('tax', 'GST', 'money'), c('refunded', 'Refunded', 'money')],
        rows,
        summary: [{ label: 'Bills', value: rows.length, type: 'number' }, { label: 'Total', value: rows.reduce((a, x) => a + x.total, 0), type: 'money' }],
      };
    }
    case 'employees': {
      const rows = db.all(
        `SELECT u.employee_code, u.full_name, u.role,
           (SELECT COUNT(*) FROM sales s WHERE s.user_id=u.id AND s.biz_date BETWEEN ?1 AND ?2) bills,
           (SELECT COALESCE(SUM(total),0) FROM sales s WHERE s.user_id=u.id AND s.biz_date BETWEEN ?1 AND ?2) total,
           (SELECT COALESCE(SUM(discount_total),0) FROM sales s WHERE s.user_id=u.id AND s.biz_date BETWEEN ?1 AND ?2) discounts,
           (SELECT COUNT(*) FROM refunds f WHERE f.requested_by=u.id AND substr(f.requested_at,1,10) BETWEEN ?1 AND ?2) refund_requests,
           (SELECT COALESCE(SUM(amount),0) FROM refunds f WHERE f.requested_by=u.id AND f.status='approved' AND f.biz_date BETWEEN ?1 AND ?2) refunds,
           (SELECT COALESCE(SUM(discrepancy),0) FROM cash_sessions cs WHERE cs.closed_by=u.id AND cs.biz_date BETWEEN ?1 AND ?2) discrepancy,
           (SELECT COALESCE(SUM((julianday(COALESCE(ended_at, strftime('%Y-%m-%dT%H:%M:%fZ','now'))) - julianday(started_at))*24),0) FROM shifts sh WHERE sh.user_id=u.id AND sh.biz_date BETWEEN ?1 AND ?2) hours
         FROM users u ORDER BY total DESC`, r.from, r.to);
      rows.forEach((x) => { x.average = x.bills ? Math.round(x.total / x.bills) : 0; x.hours = Math.round(x.hours * 100) / 100; });
      return {
        ...base,
        columns: [c('employee_code', 'Emp code'), c('full_name', 'Name'), c('role', 'Role'), c('bills', 'Bills', 'number'), c('total', 'Sales', 'money'), c('average', 'Avg bill', 'money'), c('discounts', 'Discounts', 'money'), c('refund_requests', 'Refund req.', 'number'), c('refunds', 'Refunded', 'money'), c('discrepancy', 'Cash diff.', 'money'), c('hours', 'Hours', 'number')],
        rows, summary: [],
      };
    }
    case 'payments': {
      const rows = db.all(
        `SELECT p.method_code, p.method_name, p.kind, COUNT(*) n, SUM(p.amount) amount, SUM(p.tendered) tendered, SUM(p.change) change
           FROM sale_payments p JOIN sales s ON s.id = p.sale_id WHERE s.biz_date BETWEEN ? AND ? GROUP BY p.method_code ORDER BY amount DESC`, r.from, r.to);
      const total = rows.reduce((a, x) => a + x.amount, 0);
      const credit = rows.filter((x) => x.method_code === CREDIT_METHOD).reduce((a, x) => a + x.amount, 0);
      rows.forEach((x) => { if (x.method_code === CREDIT_METHOD) x.tendered = 0; });
      rows.forEach((x) => (x.share = total ? (x.amount * 100) / total : 0));
      return {
        ...base,
        columns: [c('method_name', 'Method'), c('kind', 'Type'), c('n', 'Payments', 'number'), c('amount', 'Amount', 'money'), c('share', 'Share', 'percent'), c('tendered', 'Received', 'money'), c('change', 'Change', 'money')],
        rows, summary: [{ label: 'Total collected', value: total - credit, type: 'money' }, ...(credit ? [{ label: 'Sold on credit (not collected)', value: credit, type: 'money' as const }] : []),
          ...((v) => (v ? [{ label: 'Collected for earlier credit bills', value: v, type: 'money' as const }] : []))(salesTotals(db, r).creditCollected)],
      };
    }
    case 'expenses': {
      const rows = db.all(
        `SELECT e.id, e.expense_date, ec.name category, e.description, e.method_code, e.amount, e.responsible, u.full_name recorded_by,
                CASE WHEN e.cash_session_id IS NOT NULL THEN 'Yes' ELSE 'No' END from_drawer,
                CASE WHEN e.voided = 1 THEN 'Voided: ' || COALESCE(e.void_reason,'') ELSE 'Active' END status
           FROM expenses e JOIN expense_categories ec ON ec.id = e.category_id JOIN users u ON u.id = e.recorded_by
          WHERE e.expense_date BETWEEN ? AND ? ORDER BY e.expense_date, e.id`, r.from, r.to);
      const byCat = db.all(`SELECT ec.name, SUM(e.amount) v FROM expenses e JOIN expense_categories ec ON ec.id=e.category_id WHERE e.voided=0 AND e.expense_date BETWEEN ? AND ? GROUP BY ec.name ORDER BY v DESC`, r.from, r.to);
      return {
        ...base,
        columns: [c('expense_date', 'Date'), c('category', 'Category'), c('description', 'Description'), c('method_code', 'Paid by'), c('amount', 'Amount', 'money'), c('responsible', 'Responsible'), c('recorded_by', 'Recorded by'), c('from_drawer', 'From drawer'), c('status', 'Status')],
        rows,
        summary: [{ label: 'Total (active)', value: rows.filter((x) => x.status === 'Active').reduce((a, x) => a + x.amount, 0), type: 'money' }, ...byCat.map((b) => ({ label: b.name, value: b.v, type: 'money' as const }))],
      };
    }
    case 'cash': {
      const sessions = db.all(
        `SELECT cs.*, rg.name register, ou.full_name opened_by_name, cu.full_name closed_by_name FROM cash_sessions cs JOIN registers rg ON rg.id=cs.register_id
           JOIN users ou ON ou.id = cs.opened_by LEFT JOIN users cu ON cu.id = cs.closed_by WHERE cs.biz_date BETWEEN ? AND ? ORDER BY cs.id`, r.from, r.to);
      const rows = sessions.map((s) => {
        const b = cashBreakdown(db, s.id);
        return {
          id: s.id, register: s.register, opened_at: s.opened_at, opened_by: s.opened_by_name, opening: s.opening_cash, cash_received: b.cashReceived,
          change: b.changeReturned, expenses: b.cashExpenses, withdrawals: b.withdrawals, deposits: b.deposits, refunds: b.cashRefunds, credit: b.creditCash,
          expected: s.status === 'closed' ? s.expected_cash : b.expectedCash, counted: s.counted_cash, discrepancy: s.discrepancy, status: s.status, closed_by: s.closed_by_name ?? '',
        };
      });
      return {
        ...base,
        columns: [c('id', 'Session', 'number'), c('register', 'Counter'), c('opened_at', 'Opened', 'datetime'), c('opening', 'Opening', 'money'), c('cash_received', 'Cash recd', 'money'), c('change', 'Change', 'money'), c('expenses', 'Expenses', 'money'), c('withdrawals', 'Withdrawn', 'money'), c('deposits', 'Deposited', 'money'), c('refunds', 'Refunds', 'money'), c('credit', 'Credit recd', 'money'), c('expected', 'Expected', 'money'), c('counted', 'Counted', 'money'), c('discrepancy', 'Difference', 'money'), c('status', 'Status')],
        rows,
        summary: [{ label: 'Total difference (closed sessions)', value: rows.reduce((a, x) => a + (x.discrepancy ?? 0), 0), type: 'money' }],
      };
    }
    case 'creditors': {
      const rows = listCreditors(db);
      return {
        ...base, subtitle: `As of ${new Date().toLocaleString('en-IN')}`,
        columns: [c('name', 'Customer'), c('phone', 'Phone'), c('bills', 'Credit bills', 'number'), c('unpaid_bills', 'Unpaid bills', 'number'), c('credit_total', 'Given on credit', 'money'), c('paid_total', 'Paid', 'money'), c('pending', 'Pending', 'money'), c('oldest_unpaid', 'Oldest unpaid', 'datetime'), c('last_payment', 'Last payment', 'datetime')],
        rows, summary: [{ label: 'Total pending', value: rows.reduce((a, x) => a + x.pending, 0), type: 'money' }, { label: 'Customers who owe', value: rows.filter((x) => x.pending > 0).length, type: 'number' }],
      };
    }
    case 'credit-payments': {
      const rows = db.all(
        `SELECT cp.created_at, cr.name, cp.amount, cp.method_name, u.full_name received_by, cp.note, CASE WHEN cp.voided = 1 THEN 'Cancelled: ' || COALESCE(cp.void_reason,'') ELSE 'Received' END status, cp.voided
           FROM credit_payments cp JOIN creditors cr ON cr.id = cp.creditor_id JOIN users u ON u.id = cp.user_id WHERE cp.biz_date BETWEEN ? AND ? ORDER BY cp.id`, r.from, r.to);
      return {
        ...base,
        columns: [c('created_at', 'Date & time', 'datetime'), c('name', 'Customer'), c('amount', 'Amount', 'money'), c('method_name', 'Paid by'), c('received_by', 'Received by'), c('note', 'Note'), c('status', 'Status')],
        rows, summary: [{ label: 'Total received', value: rows.filter((x) => !x.voided).reduce((a, x) => a + x.amount, 0), type: 'money' }],
      };
    }
    case 'inventory': {
      const rows = db.all(
        `SELECT p.sku, p.name, COALESCE(c.name,'') category, p.stock_milli, p.unit, p.low_stock_milli, p.purchase_price, p.selling_price,
                CAST(ROUND(p.purchase_price * p.stock_milli / 1000.0) AS INTEGER) stock_value,
                CASE WHEN p.track_stock = 0 THEN 'Not tracked' WHEN p.stock_milli <= 0 THEN 'Out of stock' WHEN p.stock_milli <= p.low_stock_milli THEN 'Low' ELSE 'OK' END status
           FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.active = 1 ORDER BY p.name`);
      return {
        ...base, subtitle: `Stock as of ${new Date().toLocaleString('en-IN')}`,
        columns: [c('sku', 'SKU'), c('name', 'Product'), c('category', 'Category'), c('stock_milli', 'Stock', 'qty'), c('unit', 'Unit'), c('low_stock_milli', 'Low at', 'qty'), c('purchase_price', 'Cost', 'money'), c('selling_price', 'Price', 'money'), c('stock_value', 'Stock value', 'money'), c('status', 'Status')],
        rows,
        summary: [{ label: 'Products', value: rows.length, type: 'number' }, { label: 'Stock value (at cost)', value: rows.reduce((a, x) => a + Math.max(0, x.stock_value), 0), type: 'money' }, { label: 'Low / out of stock', value: rows.filter((x) => x.status === 'Low' || x.status === 'Out of stock').length, type: 'number' }],
      };
    }
    case 'stock-movements': {
      const rows = db.all(
        `SELECT m.created_at, COALESCE(p.deleted_sku, p.sku) sku, p.name || CASE WHEN p.deleted_at IS NOT NULL THEN ' (deleted)' ELSE '' END name, m.type, m.qty_milli, m.balance_after, m.reason, u.full_name user FROM stock_movements m
           JOIN products p ON p.id = m.product_id JOIN users u ON u.id = m.user_id WHERE substr(m.created_at,1,10) BETWEEN ? AND ? ORDER BY m.id`, r.from, r.to);
      return { ...base, columns: [c('created_at', 'Date & time', 'datetime'), c('sku', 'SKU'), c('name', 'Product'), c('type', 'Type'), c('qty_milli', 'Qty', 'qty'), c('balance_after', 'Balance', 'qty'), c('reason', 'Reference / reason'), c('user', 'By')], rows, summary: [] };
    }
    case 'refunds': {
      const rows = db.all(
        `SELECT f.refund_no, s.bill_no, f.type, f.amount, f.method_code, f.reason, f.status, ru.full_name requested_by, f.requested_at, COALESCE(du.full_name,'') decided_by, f.decided_at, f.decision_note
           FROM refunds f JOIN sales s ON s.id = f.sale_id JOIN users ru ON ru.id = f.requested_by LEFT JOIN users du ON du.id = f.decided_by
          WHERE substr(f.requested_at,1,10) BETWEEN ? AND ? ORDER BY f.id`, r.from, r.to);
      return {
        ...base,
        columns: [c('refund_no', 'Refund no'), c('bill_no', 'Bill no'), c('type', 'Type'), c('amount', 'Amount', 'money'), c('method_code', 'Paid back by'), c('reason', 'Reason'), c('status', 'Status'), c('requested_by', 'Requested by'), c('requested_at', 'Requested', 'datetime'), c('decided_by', 'Decided by')],
        rows,
        summary: [{ label: 'Approved total', value: rows.filter((x) => x.status === 'approved').reduce((a, x) => a + x.amount, 0), type: 'money' }],
      };
    }
    case 'gst': {
      const rows = db.all(
        `SELECT i.hsn, i.tax_rate_bp, SUM(i.taxable) taxable, SUM(i.cgst) cgst, SUM(i.sgst) sgst, SUM(i.igst) igst, SUM(i.line_total) total
           FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE s.biz_date BETWEEN ? AND ? GROUP BY i.hsn, i.tax_rate_bp ORDER BY i.tax_rate_bp, i.hsn`, r.from, r.to);
      rows.forEach((x) => { x.rate = x.tax_rate_bp / 100; x.tax = x.cgst + x.sgst + x.igst; });
      const sum = (k: string) => rows.reduce((a, x) => a + x[k], 0);
      return {
        ...base,
        columns: [c('hsn', 'HSN/SAC'), c('rate', 'Rate %', 'number'), c('taxable', 'Taxable value', 'money'), c('cgst', 'CGST', 'money'), c('sgst', 'SGST', 'money'), c('igst', 'IGST', 'money'), c('tax', 'Total tax', 'money'), c('total', 'Invoice value', 'money')],
        rows,
        summary: [{ label: 'Taxable value', value: sum('taxable'), type: 'money' }, { label: 'CGST', value: sum('cgst'), type: 'money' }, { label: 'SGST', value: sum('sgst'), type: 'money' }, { label: 'IGST', value: sum('igst'), type: 'money' }, { label: 'Note', value: 'Refunds are not deducted here; see the refunds report for credit notes.' }],
      };
    }
    case 'attendance': {
      const rows = db.all(
        `SELECT u.employee_code, u.full_name, sh.biz_date, sh.started_at, sh.ended_at, COALESCE(rg.name,'') register,
                ROUND((julianday(COALESCE(sh.ended_at, strftime('%Y-%m-%dT%H:%M:%fZ','now'))) - julianday(sh.started_at))*24, 2) hours, COALESCE(sh.end_reason, 'On shift') end_reason
           FROM shifts sh JOIN users u ON u.id = sh.user_id LEFT JOIN registers rg ON rg.id = sh.register_id WHERE sh.biz_date BETWEEN ? AND ? ORDER BY sh.started_at`, r.from, r.to);
      return { ...base, columns: [c('biz_date', 'Date'), c('employee_code', 'Emp'), c('full_name', 'Name'), c('register', 'Counter'), c('started_at', 'Start', 'datetime'), c('ended_at', 'End', 'datetime'), c('hours', 'Hours', 'number'), c('end_reason', 'Ended')], rows, summary: [] };
    }
    case 'audit': {
      const rows = db.all(
        `SELECT a.ts, COALESCE(u.full_name, '') user, a.action, a.entity, a.entity_id, a.details, a.severity, a.ip, COALESCE(d.name,'') device
           FROM audit_log a LEFT JOIN users u ON u.id = a.user_id LEFT JOIN devices d ON d.id = a.device_id WHERE substr(a.ts,1,10) BETWEEN ? AND ? ORDER BY a.id`, r.from, r.to);
      return { ...base, columns: [c('ts', 'Time', 'datetime'), c('user', 'User'), c('action', 'Action'), c('entity_id', 'Record'), c('details', 'Details'), c('severity', 'Level'), c('device', 'Device'), c('ip', 'IP')], rows, summary: [] };
    }
    default:
      throw new ApiError(404, 'Unknown report');
  }
}
