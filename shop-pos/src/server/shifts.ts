// Employee shifts: who worked when, the cash they counted at the start and end, and what they sold.
// The expected cash is kept for the owner only; cashiers always count blind.
import type { Db, Row, SecuritySettings } from './db';
import { bizDate, DEFAULT_SECURITY, nowIso } from './db';
import { ApiError } from './http';
import { audit } from './security';
import { cashBreakdown, openSessionFor, openShift, type Actor } from './services';
import { isAdminRole } from '../shared/permissions';

/** A shift from an earlier day with no activity for this long was forgotten, not a shop working past midnight. */
const FORGOTTEN_AFTER_MS = 4 * 3600_000;

export interface ShiftTotals {
  bills: number;
  sales_total: number;
  cash_sales: number;
  upi_sales: number;
  card_sales: number;
  other_sales: number;
  discounts: number;
  refunds: number;
  payouts: number;
}

export function shiftTotals(db: Db, shiftId: number): ShiftTotals {
  const s = db.get('SELECT COUNT(*) n, COALESCE(SUM(total),0) t, COALESCE(SUM(discount_total),0) d FROM sales WHERE shift_id = ?', shiftId)!;
  const by: Record<string, number> = {};
  for (const r of db.all('SELECT p.kind, SUM(p.amount) v FROM sale_payments p JOIN sales s ON s.id = p.sale_id WHERE s.shift_id = ? GROUP BY p.kind', shiftId)) by[r.kind] = r.v;
  return {
    bills: s.n, sales_total: s.t, discounts: s.d,
    cash_sales: by.cash ?? 0, upi_sales: by.upi ?? 0, card_sales: by.card ?? 0, other_sales: by.other ?? 0,
    refunds: db.get(`SELECT COALESCE(SUM(amount),0) v FROM refunds WHERE shift_id = ? AND status = 'approved'`, shiftId)!.v,
    payouts: db.get('SELECT COALESCE(SUM(amount),0) v FROM expenses WHERE shift_id = ? AND voided = 0', shiftId)!.v,
  };
}

/** What the billing screen may know about a shift. Never includes expected cash. */
export function publicShift(s: Row | undefined) {
  return s ? { id: s.id, started_at: s.started_at, opening_done: s.opening_cash !== null || !!s.opening_skipped } : null;
}

/** Last time the employee did anything: used as the end time of a shift nobody ended. */
function lastActivity(db: Db, s: Row): string {
  const sale = db.get<{ t: string | null }>('SELECT MAX(created_at) t FROM sales WHERE shift_id = ?', s.id)!.t;
  const seen = db.get<{ t: string | null }>(`SELECT MAX(last_seen_at) t FROM sessions WHERE user_id = ? AND app = 'pos'`, s.user_id)!.t;
  return [s.started_at, sale, seen].filter(Boolean).sort().pop() as string;
}

/** Returns the employee's open shift, or starts one. A shift forgotten on an earlier day is closed first, for the owner to review. */
export function ensureShift(db: Db, a: Actor): Row {
  return db.tx(() => {
    let s = openShift(db, a.user.id);
    if (s && s.biz_date < bizDate()) {
      const last = lastActivity(db, s);
      if (Date.now() - Date.parse(last) > FORGOTTEN_AFTER_MS) {
        endShift(db, a, s, { reason: 'Not ended by employee', endedAt: last, review: true });
        s = undefined;
      }
    }
    if (s) return s;
    const r = db.run('INSERT INTO shifts(user_id, device_id, register_id, started_at, biz_date, cash_recorded) VALUES (?,?,?,?,?,1)',
      a.user.id, a.device?.id ?? null, a.device?.registerId ?? null, nowIso(), bizDate());
    audit(db, { userId: a.user.id, deviceId: a.device?.id, ip: a.ip, action: 'shift.start', entity: 'shift', entityId: r.lastInsertRowid });
    return db.get('SELECT * FROM shifts WHERE id = ?', r.lastInsertRowid)!;
  });
}

function severityFor(db: Db, diff: number): 'info' | 'warning' | 'alert' {
  const sec = db.getSetting<SecuritySettings>('security', DEFAULT_SECURITY);
  return diff === 0 ? 'info' : Math.abs(diff) >= sec.discrepancyAlertPaise ? 'alert' : 'warning';
}

/** The count at the start of a shift, when the drawer is already open (a shift that opens the drawer uses that amount). */
export function countShiftOpening(db: Db, a: Actor, counted: number | null): Row {
  return db.tx(() => {
    const s = openShift(db, a.user.id);
    if (!s) throw new ApiError(409, 'Your shift has ended. Log in again to start a new one.', 'no_shift');
    if (s.opening_cash !== null || s.opening_skipped) throw new ApiError(409, 'The opening cash of this shift is already recorded');
    if (counted === null) {
      if (!isAdminRole(a.user.role)) throw new ApiError(403, 'Count the drawer to start your shift', 'forbidden');
      db.run('UPDATE shifts SET opening_skipped = 1 WHERE id = ?', s.id);
      audit(db, { userId: a.user.id, deviceId: a.device?.id, ip: a.ip, action: 'shift.opening_skipped', entity: 'shift', entityId: s.id });
    } else {
      const drawer = a.device?.registerId ? openSessionFor(db, a.device.registerId) : undefined;
      if (!drawer) throw new ApiError(409, 'The cash drawer is not open', 'drawer_closed');
      const expected = cashBreakdown(db, drawer.id).expectedCash;
      db.run('UPDATE shifts SET opening_cash = ?, opening_expected = ?, opening_session_id = ? WHERE id = ?', counted, expected, drawer.id, s.id);
      audit(db, {
        userId: a.user.id, deviceId: a.device?.id, ip: a.ip, action: 'shift.opening_count', entity: 'shift', entityId: s.id,
        details: { countedCash: counted, expectedCash: expected, discrepancy: counted - expected }, severity: severityFor(db, counted - expected),
      });
    }
    return db.get('SELECT * FROM shifts WHERE id = ?', s.id)!;
  });
}

export interface EndShiftOptions {
  reason: string;
  /** Cash counted in the open drawer. Without it, the count from closing the drawer (if any) is kept. */
  counted?: number | null;
  note?: string;
  endedAt?: string;
  /** Always ask the owner to look at this shift (forgotten or ended by somebody else). */
  review?: boolean;
}

/** Ends a shift, saves its totals, and signs the employee out of every billing screen. */
export function endShift(db: Db, a: Actor, shift: Row, o: EndShiftOptions): Row {
  return db.tx(() => {
    let { closing_cash: closing, closing_expected: expected, closing_session_id: sessionId } = shift;
    if (o.counted !== undefined && o.counted !== null) {
      const drawer = a.device?.registerId ? openSessionFor(db, a.device.registerId) : undefined;
      if (!drawer) throw new ApiError(409, 'The cash drawer is not open', 'drawer_closed');
      closing = o.counted;
      expected = cashBreakdown(db, drawer.id).expectedCash;
      sessionId = drawer.id;
    }
    const uncounted = closing === null;
    const selfAdmin = isAdminRole(a.user.role) && a.user.id === shift.user_id;
    const review = o.review || (uncounted && !selfAdmin);
    const t = shiftTotals(db, shift.id);
    db.run(
      `UPDATE shifts SET ended_at = ?, end_reason = ?, closing_cash = ?, closing_expected = ?, closing_session_id = ?, close_note = ?, needs_review = ?,
         bills = ?, sales_total = ?, cash_sales = ?, upi_sales = ?, card_sales = ?, other_sales = ?, discounts = ?, refunds = ?, payouts = ? WHERE id = ?`,
      o.endedAt ?? nowIso(), o.reason, closing, expected, sessionId, (o.note ?? '').slice(0, 500), review ? 1 : 0,
      t.bills, t.sales_total, t.cash_sales, t.upi_sales, t.card_sales, t.other_sales, t.discounts, t.refunds, t.payouts, shift.id);
    db.run(`UPDATE sessions SET revoked = 1 WHERE user_id = ? AND app = 'pos'`, shift.user_id);
    const diff = uncounted ? 0 : closing - expected;
    audit(db, {
      userId: a.user.id, deviceId: a.device?.id, ip: a.ip, action: 'shift.end', entity: 'shift', entityId: shift.id,
      details: { reason: o.reason, bills: t.bills, sales: t.sales_total, countedCash: closing, expectedCash: expected, ...(uncounted ? {} : { discrepancy: diff }) },
      severity: uncounted ? (review ? 'warning' : 'info') : severityFor(db, diff),
    });
    return db.get('SELECT * FROM shifts WHERE id = ?', shift.id)!;
  });
}

/** The employee's own summary after the shift has ended. Expected cash only for the owner and administrators. */
export function shiftSummary(s: Row, withExpected: boolean) {
  const { bills, sales_total, cash_sales, upi_sales, card_sales, other_sales, discounts, refunds, payouts, started_at, ended_at, opening_cash, closing_cash } = s;
  return {
    bills, sales_total, cash_sales, upi_sales, card_sales, other_sales, discounts, refunds, payouts, started_at, ended_at, opening_cash, closing_cash,
    ...(withExpected ? { closing_expected: s.closing_expected, closing_difference: closing_cash === null ? null : closing_cash - s.closing_expected } : {}),
  };
}

/** Shifts for the owner, newest first. Running shifts show their totals so far; shifts from before cash was recorded show none. */
export function listShifts(db: Db, from: string, to: string): Row[] {
  const rows = db.all(
    `SELECT sh.*, u.full_name, u.employee_code, COALESCE(rg.name,'') register, ru.full_name reviewed_by_name
       FROM shifts sh JOIN users u ON u.id = sh.user_id LEFT JOIN registers rg ON rg.id = sh.register_id LEFT JOIN users ru ON ru.id = sh.reviewed_by
      WHERE sh.biz_date BETWEEN ? AND ? ORDER BY sh.id DESC`, from, to);
  for (const r of rows) {
    if (r.cash_recorded && !r.ended_at) Object.assign(r, shiftTotals(db, r.id));
    r.opening_difference = r.opening_cash === null ? null : r.opening_cash - r.opening_expected;
    r.closing_difference = r.closing_cash === null ? null : r.closing_cash - r.closing_expected;
    r.status = !r.ended_at ? 'On shift' : !r.cash_recorded ? 'Not recorded' : r.needs_review && !r.reviewed_at ? 'Needs review' : r.closing_cash === null ? 'Not counted' : 'Ended';
  }
  return rows;
}
