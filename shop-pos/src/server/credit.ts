// Customers who buy on credit: what each bill still owes, and the payments they make later.
// Nothing is stored as a running balance; every figure is worked out from bills, refunds and payments.
import type { Db, Row } from './db';
import { bizDate, nowIso } from './db';
import { ApiError } from './http';
import { audit } from './security';
import { openSessionFor, type Actor } from './services';
import { CREDIT_METHOD } from '../shared/credit';
import { formatINR } from '../shared/money';

const CREDIT_BILLS = `
  SELECT s.id, s.bill_no, s.created_at, s.biz_date, s.total, s.creditor_id,
         (SELECT COALESCE(SUM(amount),0) FROM sale_payments p WHERE p.sale_id = s.id AND p.method_code = '${CREDIT_METHOD}') credit,
         (SELECT COALESCE(SUM(amount),0) FROM refunds f WHERE f.sale_id = s.id AND f.status = 'approved' AND f.method_code = '${CREDIT_METHOD}') credit_refunded,
         (SELECT COALESCE(SUM(a.amount),0) FROM credit_allocations a JOIN credit_payments cp ON cp.id = a.payment_id WHERE a.sale_id = s.id AND cp.voided = 0) paid
    FROM sales s WHERE s.creditor_id IS NOT NULL`;

const withPending = (r: Row): Row => ({ ...r, pending: r.credit - r.credit_refunded - r.paid });

/** Every credit bill of one customer, oldest first. */
export function creditBills(db: Db, creditorId: number): Row[] {
  return db.all(`${CREDIT_BILLS} AND s.creditor_id = ? ORDER BY s.id`, creditorId).map(withPending);
}

export function saleCredit(db: Db, saleId: number): Row | null {
  const r = db.get(`${CREDIT_BILLS} AND s.id = ?`, saleId);
  return r ? withPending(r) : null;
}

export function listCreditors(db: Db, q = ''): Row[] {
  const rows = db.all(
    `SELECT c.*, COUNT(b.id) bills, COALESCE(SUM(b.credit - b.credit_refunded),0) credit_total, COALESCE(SUM(b.paid),0) paid_total,
            COALESCE(SUM(b.credit - b.credit_refunded - b.paid),0) pending,
            COALESCE(SUM(b.credit - b.credit_refunded - b.paid > 0),0) unpaid_bills,
            MIN(CASE WHEN b.credit - b.credit_refunded - b.paid > 0 THEN b.created_at END) oldest_unpaid,
            (SELECT MAX(created_at) FROM credit_payments cp WHERE cp.creditor_id = c.id AND cp.voided = 0) last_payment
       FROM creditors c LEFT JOIN (${CREDIT_BILLS}) b ON b.creditor_id = c.id
      WHERE ?1 = '' OR instr(lower(c.name), lower(?1)) > 0 OR instr(c.phone, ?1) > 0
      GROUP BY c.id ORDER BY pending DESC, c.name COLLATE NOCASE`, q);
  return rows;
}

export function getCreditor(db: Db, id: number): Row {
  const c = db.get('SELECT * FROM creditors WHERE id = ?', id);
  if (!c) throw new ApiError(404, 'Credit customer not found');
  return c;
}

export function creditorDetail(db: Db, id: number): Row {
  const c = getCreditor(db, id);
  const bills = creditBills(db, id);
  const payments = db.all(
    `SELECT cp.*, u.full_name received_by, (SELECT GROUP_CONCAT(s.bill_no || ' ' || printf('%.2f', a.amount/100.0), ', ') FROM credit_allocations a JOIN sales s ON s.id = a.sale_id WHERE a.payment_id = cp.id) bills
       FROM credit_payments cp JOIN users u ON u.id = cp.user_id WHERE cp.creditor_id = ? ORDER BY cp.id DESC`, id);
  return { ...c, pending: bills.reduce((a, b) => a + b.pending, 0), bills, payments };
}

function checkName(db: Db, name: string, exceptId = 0): string {
  const n = name.trim().replace(/\s+/g, ' ');
  if (!n || n.length > 80) throw new ApiError(400, 'Enter the customer\'s name (up to 80 letters)');
  if (db.get('SELECT 1 x FROM creditors WHERE name = ? COLLATE NOCASE AND id <> ?', n, exceptId)) {
    throw new ApiError(409, `There is already a credit customer called "${n}". Add something to tell them apart, e.g. "${n} (tailor)".`);
  }
  return n;
}

export function createCreditor(db: Db, a: Actor, name: string, phone: string, note: string): Row {
  return db.tx(() => {
    const n = checkName(db, name);
    const r = db.run('INSERT INTO creditors(name, phone, note, created_by, created_at) VALUES (?,?,?,?,?)', n, phone, note, a.user.id, nowIso());
    audit(db, { userId: a.user.id, deviceId: a.device?.id, ip: a.ip, action: 'creditor.create', entity: 'creditor', entityId: r.lastInsertRowid, details: { name: n } });
    return getCreditor(db, r.lastInsertRowid);
  });
}

export function updateCreditor(db: Db, a: Actor, id: number, name: string, phone: string, note: string): Row {
  return db.tx(() => {
    const old = getCreditor(db, id);
    const n = checkName(db, name, id);
    db.run('UPDATE creditors SET name = ?, phone = ?, note = ? WHERE id = ?', n, phone, note, id);
    audit(db, { userId: a.user.id, deviceId: a.device?.id, ip: a.ip, action: 'creditor.update', entity: 'creditor', entityId: id, details: { from: old.name, to: n, phone } });
    return getCreditor(db, id);
  });
}

/** Only a customer who never bought on credit (e.g. added by mistake) can be removed. */
export function deleteCreditor(db: Db, a: Actor, id: number): void {
  db.tx(() => {
    const c = getCreditor(db, id);
    if (db.get('SELECT 1 x FROM sales WHERE creditor_id = ?', id)) throw new ApiError(409, `${c.name} has credit bills, which must be kept. You can change the name instead.`);
    db.run('DELETE FROM creditors WHERE id = ?', id);
    audit(db, { userId: a.user.id, deviceId: a.device?.id, ip: a.ip, action: 'creditor.delete', entity: 'creditor', entityId: id, details: { name: c.name } });
  });
}

export interface CreditPaymentRequest {
  idempotencyKey: string;
  amount: number;
  method: string;
  /** One particular bill; otherwise the oldest unpaid bills are settled first. */
  saleId?: number | null;
  /** Cash only: the counter whose drawer the money goes into, or null when it is kept outside the drawers. */
  registerId: number | null;
  note?: string;
}

export function receiveCreditPayment(db: Db, a: Actor, creditorId: number, r: CreditPaymentRequest): Row {
  if (!/^[\w-]{8,80}$/.test(r.idempotencyKey)) throw new ApiError(400, 'Missing or invalid request key');
  return db.tx(() => {
    const existing = db.get('SELECT * FROM credit_payments WHERE idempotency_key = ?', r.idempotencyKey);
    if (existing) return existing;
    const c = getCreditor(db, creditorId);
    const m = db.get('SELECT * FROM payment_methods WHERE code = ? AND active = 1', r.method);
    if (!m || m.code === CREDIT_METHOD) throw new ApiError(400, 'Choose how the customer paid');
    let bills = creditBills(db, creditorId).filter((b) => b.pending > 0);
    if (r.saleId) {
      bills = bills.filter((b) => b.id === r.saleId);
      if (!bills.length) throw new ApiError(400, 'Nothing is pending on that bill');
    }
    const pending = bills.reduce((t, b) => t + b.pending, 0);
    if (r.amount > pending) throw new ApiError(400, pending ? `${r.saleId ? 'This bill' : c.name} owes only ${formatINR(pending)}` : `${c.name} has nothing pending`);
    let sessionId: number | null = null;
    if (m.kind === 'cash' && r.registerId) {
      const s = openSessionFor(db, r.registerId);
      if (!s) throw new ApiError(409, 'The cash drawer is not open', 'drawer_closed');
      sessionId = s.id;
    }
    const id = db.run(
      `INSERT INTO credit_payments(idempotency_key, creditor_id, amount, method_code, method_name, kind, note, user_id, device_id, cash_session_id, created_at, biz_date) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      r.idempotencyKey, creditorId, r.amount, m.code, m.name, m.kind, (r.note ?? '').slice(0, 300), a.user.id, a.device?.id ?? null, sessionId, nowIso(), bizDate()).lastInsertRowid;
    let left = r.amount;
    for (const b of bills) {
      if (left <= 0) break;
      const part = Math.min(left, b.pending);
      db.run('INSERT INTO credit_allocations(payment_id, sale_id, amount) VALUES (?,?,?)', id, b.id, part);
      left -= part;
    }
    audit(db, { userId: a.user.id, deviceId: a.device?.id, ip: a.ip, action: 'credit.payment', entity: 'creditor', entityId: creditorId, details: { name: c.name, amount: r.amount, method: m.code, stillOwes: creditBills(db, creditorId).reduce((t, b) => t + b.pending, 0) } });
    return db.get('SELECT * FROM credit_payments WHERE id = ?', id)!;
  });
}

export function voidCreditPayment(db: Db, a: Actor, paymentId: number, reason: string): void {
  db.tx(() => {
    const p = db.get('SELECT * FROM credit_payments WHERE id = ?', paymentId);
    if (!p) throw new ApiError(404, 'Payment not found');
    if (p.voided) throw new ApiError(409, 'This payment is already cancelled');
    if (p.cash_session_id && db.get('SELECT status FROM cash_sessions WHERE id = ?', p.cash_session_id)?.status === 'closed') {
      throw new ApiError(409, 'This cash went into a drawer that is already closed and counted, so the payment cannot be cancelled.');
    }
    db.run('UPDATE credit_payments SET voided = 1, void_reason = ?, voided_by = ?, voided_at = ? WHERE id = ?', reason, a.user.id, nowIso(), paymentId);
    audit(db, { userId: a.user.id, deviceId: a.device?.id, ip: a.ip, action: 'credit.payment_void', entity: 'creditor', entityId: p.creditor_id, details: { amount: p.amount, reason }, severity: 'warning' });
  });
}

/**
 * A refund on a credit bill either lowers the debt (method Credit, up to what is pending)
 * or gives money back (any other method, up to what the customer has really paid).
 */
export function checkCreditRefund(db: Db, saleId: number, methodCode: string, amount: number, exceptRefundId = 0): void {
  const s = saleCredit(db, saleId);
  if (!s) {
    if (methodCode === CREDIT_METHOD) throw new ApiError(400, 'This bill was not sold on credit. Choose how the money is returned.');
    return;
  }
  const other = (credit: boolean) => db.get<{ v: number }>(
    `SELECT COALESCE(SUM(amount),0) v FROM refunds WHERE sale_id = ? AND id <> ? AND (method_code = '${CREDIT_METHOD}') = ? AND status IN (${credit ? `'pending'` : `'pending','approved'`})`,
    saleId, exceptRefundId, credit ? 1 : 0)!.v;
  const owed = Math.max(0, s.pending - other(true));
  const paid = Math.max(0, s.total - s.credit + s.paid - other(false));
  if (methodCode === CREDIT_METHOD ? amount > owed : amount > paid) {
    throw new ApiError(400, `On this credit bill ${formatINR(owed)} is still owed and ${formatINR(paid)} has been paid. Take back up to ${formatINR(owed)} with "Credit" (lowers what the customer owes), and return up to ${formatINR(paid)} as money. Use two partial refunds if you need both.`);
  }
}
