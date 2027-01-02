// Core business operations: sales, refunds, cash drawer sessions.
import crypto from 'node:crypto';
import { bizDate, nowIso, type Db, type Row, DEFAULT_BILLING, DEFAULT_SHOP, DEFAULT_RECEIPT, DEFAULT_SECURITY, type BillingSettings, type ShopSettings, type ReceiptSettings, type SecuritySettings } from './db';
import { ApiError } from './http';
import { audit, saleHashPayload, sha256 } from './security';
import { BillingError, calcBill, financialYear, settlePayments, spreadBillDiscount, type LineInput, type PaymentInput, type PaymentKind } from '../shared/billing';
import { checkCreditRefund, getCreditor, saleCredit } from './credit';
import { CREDIT_METHOD } from '../shared/credit';
import { hasPermission, isAdminRole } from '../shared/permissions';
import type { AuthUser, Device } from './auth';
import type { ReceiptData } from '../shared/receipt';
import { DEFAULT_UPI, upiPayUrl, validUpiId, type UpiSettings } from '../shared/upi';

export interface Actor {
  user: AuthUser;
  device: Device | null;
  ip: string;
}

function auditBase(a: Actor) {
  return { userId: a.user.id, deviceId: a.device?.id ?? null, ip: a.ip };
}

// ------------------------------------------------------------------ cash sessions

export function openSessionFor(db: Db, registerId: number): Row | undefined {
  return db.get(`SELECT * FROM cash_sessions WHERE register_id = ? AND status = 'open'`, registerId);
}

export interface CashBreakdown {
  openingCash: number;
  cashReceived: number; // cash handed over by customers
  changeReturned: number;
  cashSales: number; // received - change
  cashExpenses: number;
  withdrawals: number;
  deposits: number;
  cashRefunds: number;
  creditCash: number; // cash received for earlier credit bills
  expectedCash: number;
}

/**
 * Expected closing cash = opening + cash received − change returned − cash expenses
 *                         − withdrawals + deposits − cash refunds + cash received for credit bills.
 * Only physical cash is counted: UPI, card and other methods never enter this figure.
 */
export function cashBreakdown(db: Db, sessionId: number): CashBreakdown {
  const s = db.get('SELECT opening_cash FROM cash_sessions WHERE id = ?', sessionId);
  if (!s) throw new ApiError(404, 'Cash session not found');
  const pay = db.get<{ rec: number; chg: number }>(
    `SELECT COALESCE(SUM(p.tendered),0) rec, COALESCE(SUM(p.change),0) chg
       FROM sale_payments p JOIN sales s ON s.id = p.sale_id
      WHERE s.cash_session_id = ? AND p.kind = 'cash'`, sessionId)!;
  const exp = db.get<{ v: number }>(`SELECT COALESCE(SUM(amount),0) v FROM expenses WHERE cash_session_id = ? AND kind = 'cash' AND voided = 0`, sessionId)!.v;
  const mv = db.get<{ w: number; d: number }>(
    `SELECT COALESCE(SUM(CASE WHEN type='withdrawal' THEN amount END),0) w, COALESCE(SUM(CASE WHEN type='deposit' THEN amount END),0) d
       FROM cash_movements WHERE cash_session_id = ?`, sessionId)!;
  const ref = db.get<{ v: number }>(`SELECT COALESCE(SUM(amount),0) v FROM refunds WHERE cash_session_id = ? AND status = 'approved' AND kind = 'cash'`, sessionId)!.v;
  const credit = db.get<{ v: number }>(`SELECT COALESCE(SUM(amount),0) v FROM credit_payments WHERE cash_session_id = ? AND kind = 'cash' AND voided = 0`, sessionId)!.v;
  const expected = s.opening_cash + pay.rec - pay.chg - exp - mv.w + mv.d - ref + credit;
  return {
    openingCash: s.opening_cash,
    cashReceived: pay.rec,
    changeReturned: pay.chg,
    cashSales: pay.rec - pay.chg,
    cashExpenses: exp,
    withdrawals: mv.w,
    deposits: mv.d,
    cashRefunds: ref,
    creditCash: credit,
    expectedCash: expected,
  };
}

export function openCashSession(db: Db, a: Actor, registerId: number, openingCash: number): Row {
  if (!Number.isInteger(openingCash) || openingCash < 0) throw new ApiError(400, 'Opening cash must be zero or more');
  return db.tx(() => {
    const reg = db.get('SELECT * FROM registers WHERE id = ? AND active = 1', registerId);
    if (!reg) throw new ApiError(400, 'Counter not found or inactive');
    if (openSessionFor(db, registerId)) throw new ApiError(409, `The cash drawer for ${reg.name} is already open`);
    const now = nowIso();
    const r = db.run('INSERT INTO cash_sessions(register_id, status, opened_by, opened_at, biz_date, opening_cash) VALUES (?,?,?,?,?,?)',
      registerId, 'open', a.user.id, now, bizDate(), openingCash);
    audit(db, { ...auditBase(a), action: 'cash.session_open', entity: 'cash_session', entityId: r.lastInsertRowid, details: { register: reg.name, openingCash } });
    return db.get('SELECT * FROM cash_sessions WHERE id = ?', r.lastInsertRowid)!;
  });
}

export function closeCashSession(db: Db, a: Actor, sessionId: number, countedCash: number, note: string): Row {
  if (!Number.isInteger(countedCash) || countedCash < 0) throw new ApiError(400, 'Counted cash must be zero or more');
  return db.tx(() => {
    const s = db.get('SELECT * FROM cash_sessions WHERE id = ?', sessionId);
    if (!s) throw new ApiError(404, 'Cash session not found');
    if (s.status !== 'open') throw new ApiError(409, 'This cash drawer is already closed');
    const b = cashBreakdown(db, sessionId);
    const discrepancy = countedCash - b.expectedCash;
    db.run(`UPDATE cash_sessions SET status='closed', closed_by=?, closed_at=?, counted_cash=?, expected_cash=?, discrepancy=?, close_note=? WHERE id = ?`,
      a.user.id, nowIso(), countedCash, b.expectedCash, discrepancy, note.slice(0, 500), sessionId);
    const sec = db.getSetting<SecuritySettings>('security', DEFAULT_SECURITY);
    const alert = Math.abs(discrepancy) >= sec.discrepancyAlertPaise;
    audit(db, {
      ...auditBase(a), action: 'cash.session_close', entity: 'cash_session', entityId: sessionId,
      details: { countedCash, expectedCash: b.expectedCash, discrepancy }, severity: discrepancy === 0 ? 'info' : alert ? 'alert' : 'warning',
    });
    return db.get('SELECT * FROM cash_sessions WHERE id = ?', sessionId)!;
  });
}

export function addCashMovement(db: Db, a: Actor, sessionId: number, type: 'withdrawal' | 'deposit', amount: number, reason: string, approvedBy: number | null): Row {
  if (!Number.isInteger(amount) || amount <= 0) throw new ApiError(400, 'Amount must be more than zero');
  if (!reason.trim()) throw new ApiError(400, 'A reason is required');
  return db.tx(() => {
    const s = db.get('SELECT * FROM cash_sessions WHERE id = ?', sessionId);
    if (!s || s.status !== 'open') throw new ApiError(409, 'The cash drawer must be open');
    if (type === 'withdrawal' && cashBreakdown(db, sessionId).expectedCash < amount) {
      throw new ApiError(400, 'Withdrawal is larger than the cash expected in the drawer');
    }
    const r = db.run('INSERT INTO cash_movements(cash_session_id, type, amount, reason, user_id, approved_by, created_at, biz_date) VALUES (?,?,?,?,?,?,?,?)',
      sessionId, type, amount, reason.slice(0, 300), a.user.id, approvedBy, nowIso(), bizDate());
    audit(db, { ...auditBase(a), action: `cash.${type}`, entity: 'cash_movement', entityId: r.lastInsertRowid, details: { sessionId, amount, reason } });
    return db.get('SELECT * FROM cash_movements WHERE id = ?', r.lastInsertRowid)!;
  });
}

// ------------------------------------------------------------------ sales

export interface SaleLineRequest {
  productId?: number | null;
  name?: string;
  unitPrice?: number;
  qtyMilli: number;
  discount?: number;
  taxRateBp?: number;
  priceIncludesTax?: boolean;
}

export interface SaleRequest {
  idempotencyKey: string;
  mode: 'quick' | 'itemized';
  amount?: number; // quick mode
  items?: SaleLineRequest[];
  billDiscount?: number; // amount off the whole bill (paise), both modes
  payments: { method: string; amount: number; tendered?: number; reference?: string }[];
  creditorId?: number | null; // who owes the part paid by "Credit"
  customer?: { name?: string; phone?: string; gstin?: string };
  interstate?: boolean;
  note?: string;
}

const GSTIN_RE = /^[0-9]{2}[A-Z0-9]{10}[0-9A-Z]{3}$/;

export function validGstin(g: string): boolean {
  return GSTIN_RE.test(g.toUpperCase());
}

type PricedLine = LineInput & { productId: number | null; sku: string; hsn: string; unitCost: number; trackStock: boolean };

/**
 * Validates the bill's lines and works out totals and GST, without saving anything.
 * Used for the sale itself and for a bill printed before payment, so both always agree.
 */
export function priceSale(db: Db, a: Actor, req: Omit<SaleRequest, 'idempotencyKey' | 'payments'>) {
  {
    if (req.mode !== 'quick' && req.mode !== 'itemized') throw new ApiError(400, 'Invalid billing mode');
    const shop = db.getSetting<ShopSettings>('shop', DEFAULT_SHOP);
    const billing = db.getSetting<BillingSettings>('billing', DEFAULT_BILLING);
    const gst = shop.gstRegistered;
    const isAdmin = isAdminRole(a.user.role);

    type Line = PricedLine;
    const lines: Line[] = [];
    if (req.mode === 'quick') {
      const amount = Number(req.amount);
      if (!Number.isSafeInteger(amount) || amount <= 0) throw new ApiError(400, 'Enter the bill amount');
      if (amount > 1_00_00_000_00) throw new ApiError(400, 'Bill amount is too large');
      lines.push({
        name: billing.quickItemName || 'Sale', unitPrice: amount, qtyMilli: 1000, discount: 0,
        taxRateBp: gst ? billing.quickTaxRateBp : 0, priceIncludesTax: true,
        productId: null, sku: '', hsn: billing.quickHsn, unitCost: 0, trackStock: false,
      });
      // A quick bill amount is what the customer pays; GST (if configured) is always treated as included.
    } else {
      if (!hasPermission(a.user.role, a.user.permissions, 'pos.itemized')) throw new ApiError(403, 'You are not allowed to use itemised billing');
      if (!Array.isArray(req.items) || req.items.length === 0) throw new ApiError(400, 'Add at least one item');
      if (req.items.length > 300) throw new ApiError(400, 'Too many items on one bill');
      for (const it of req.items) {
        const qty = Number(it.qtyMilli);
        if (!Number.isSafeInteger(qty) || qty <= 0 || qty > 1_000_000_000) throw new ApiError(400, 'Invalid quantity');
        const discount = it.discount === undefined ? 0 : Number(it.discount);
        if (!Number.isSafeInteger(discount) || discount < 0) throw new ApiError(400, 'Invalid discount');
        if (discount > 0 && !hasPermission(a.user.role, a.user.permissions, 'pos.discount')) throw new ApiError(403, 'You are not allowed to give discounts');
        let line: Line;
        if (it.productId) {
          const p = db.get('SELECT * FROM products WHERE id = ? AND active = 1', Number(it.productId));
          if (!p) throw new ApiError(400, 'A product on this bill no longer exists');
          let unitPrice = p.selling_price;
          if (it.unitPrice !== undefined && Number(it.unitPrice) !== p.selling_price) {
            if (!isAdmin) throw new ApiError(403, 'Only the owner or an administrator can change a product price on a bill');
            unitPrice = Number(it.unitPrice);
            if (!Number.isSafeInteger(unitPrice) || unitPrice < 0) throw new ApiError(400, 'Invalid price');
          }
          // Price 0 = "price not set yet" (e.g. imported from a product list without prices): never billed for free by mistake.
          if (unitPrice <= 0) throw new ApiError(400, `"${p.name}" has no selling price yet. The owner can set it in Inventory → Fill in prices & stock.`);
          line = {
            name: p.name, unitPrice, qtyMilli: qty, discount,
            taxRateBp: gst ? p.tax_rate_bp : 0, priceIncludesTax: !!p.price_includes_tax,
            productId: p.id, sku: p.sku, hsn: p.hsn, unitCost: p.purchase_price, trackStock: !!p.track_stock,
          };
        } else {
          const name = String(it.name ?? '').trim().slice(0, 120);
          if (!name) throw new ApiError(400, 'Item name is required');
          const unitPrice = Number(it.unitPrice);
          if (!Number.isSafeInteger(unitPrice) || unitPrice <= 0) throw new ApiError(400, `Enter a price for ${name}`);
          const rate = it.taxRateBp === undefined ? billing.quickTaxRateBp : Number(it.taxRateBp);
          line = {
            name, unitPrice, qtyMilli: qty, discount,
            taxRateBp: gst ? rate : 0, priceIncludesTax: it.priceIncludesTax === undefined ? true : !!it.priceIncludesTax,
            productId: null, sku: '', hsn: '', unitCost: 0, trackStock: false,
          };
        }
        lines.push(line);
      }
    }

    const interstate = gst && !!req.interstate;
    const billDiscount = req.billDiscount === undefined || req.billDiscount === null ? 0 : Number(req.billDiscount);
    if (!Number.isSafeInteger(billDiscount) || billDiscount < 0) throw new ApiError(400, 'Invalid discount');
    if (billDiscount > 0) {
      if (!hasPermission(a.user.role, a.user.permissions, 'pos.discount')) throw new ApiError(403, 'You are not allowed to give discounts');
      try {
        const spread = spreadBillDiscount(lines, billDiscount, interstate);
        spread.forEach((l, i) => { lines[i].discount = l.discount; });
      } catch (e) {
        if (e instanceof BillingError) throw new ApiError(400, e.message);
        throw e;
      }
    }
    let bill: ReturnType<typeof calcBill>;
    try {
      // A quick-bill amount is final as typed; rounding applies only to itemised bills.
      bill = calcBill(lines, { interstate, roundToRupee: req.mode === 'itemized' && billing.roundToRupee });
    } catch (e) {
      if (e instanceof BillingError) throw new ApiError(400, e.message);
      throw e;
    }
    // Cashier discount cap.
    if (!isAdmin && bill.discountTotal > 0 && bill.subtotal > 0) {
      const pct = (bill.discountTotal * 100) / bill.subtotal;
      if (pct > billing.maxCashierDiscountPct) throw new ApiError(403, `Discount is above the ${billing.maxCashierDiscountPct}% limit. Ask the owner.`);
    }
    return { shop, billing, gst, lines, bill, interstate };
  }
}

export function createSale(db: Db, a: Actor, req: SaleRequest): { sale: Row; duplicate: boolean } {
  const key = String(req.idempotencyKey ?? '').trim();
  if (!/^[\w-]{8,80}$/.test(key)) throw new ApiError(400, 'Missing or invalid transaction key');
  if (req.mode !== 'quick' && req.mode !== 'itemized') throw new ApiError(400, 'Invalid billing mode');
  if (!a.device?.registerId) throw new ApiError(400, 'This device is not assigned to a counter. Ask the owner to assign one.');

  return db.tx(() => {
    // Duplicate submission (double-click, network retry): return the already-saved bill.
    const existing = db.get('SELECT * FROM sales WHERE idempotency_key = ?', key);
    if (existing) {
      if (existing.user_id !== a.user.id) throw new ApiError(409, 'Transaction key already used');
      return { sale: existing, duplicate: true };
    }
    const session = openSessionFor(db, a.device!.registerId!);
    if (!session) throw new ApiError(409, 'The cash drawer is not open. Open the drawer before billing.', 'drawer_closed');
    const { shop, billing, gst, lines, bill, interstate } = priceSale(db, a, req);

    // Payments.
    if (!Array.isArray(req.payments) || req.payments.length === 0 || req.payments.length > 6) throw new ApiError(400, 'Enter the payment');
    const methods = new Map(db.all('SELECT * FROM payment_methods WHERE active = 1').map((m) => [m.code, m]));
    const payIn: (PaymentInput & { name: string })[] = req.payments.map((p) => {
      const m = methods.get(String(p.method));
      if (!m) throw new ApiError(400, `Payment method "${p.method}" is not available`);
      const amount = Number(p.amount);
      const tendered = p.tendered === undefined || p.tendered === null ? undefined : Number(p.tendered);
      if (!Number.isSafeInteger(amount) || (tendered !== undefined && !Number.isSafeInteger(tendered))) throw new ApiError(400, 'Invalid payment amount');
      return { method: m.code, name: m.name, kind: m.kind as PaymentKind, amount, tendered, reference: p.reference ? String(p.reference) : '' };
    });
    let settled;
    try {
      settled = settlePayments(bill.total, payIn);
    } catch (e) {
      if (e instanceof BillingError) throw new ApiError(400, e.message);
      throw e;
    }

    // Sold on credit: that part is owed, not received.
    const creditAmount = settled.payments.filter((p) => p.method === CREDIT_METHOD).reduce((t, p) => t + p.amount, 0);
    let creditor: Row | null = null;
    if (creditAmount > 0) {
      if (!hasPermission(a.user.role, a.user.permissions, 'pos.credit')) throw new ApiError(403, 'You are not allowed to sell on credit. Ask the owner.');
      if (!req.creditorId) throw new ApiError(400, 'Choose the customer who is buying on credit');
      creditor = getCreditor(db, Number(req.creditorId));
    }

    const customer = { ...(req.customer ?? {}) };
    if (creditor && !String(customer.name ?? '').trim()) Object.assign(customer, { name: creditor.name, phone: customer.phone || creditor.phone });
    const custGstin = String(customer.gstin ?? '').trim().toUpperCase();
    if (custGstin && !validGstin(custGstin)) throw new ApiError(400, 'Customer GSTIN is not valid');

    const now = new Date();
    const fy = financialYear(now);
    const seq = db.nextCounter(`bill:${fy}`);
    const prefix = (billing.billPrefix || 'INV').replace(/[^\w-]/g, '').slice(0, 10) || 'INV';
    const billNo = `${prefix}/${fy}/${String(seq).padStart(5, '0')}`;
    const prevHash = db.get<{ hash: string }>('SELECT hash FROM sales ORDER BY id DESC LIMIT 1')?.hash ?? 'GENESIS';
    const row = {
      bill_no: billNo, idempotency_key: key, mode: req.mode,
      invoice_type: gst && shop.gstin ? 'tax_invoice' : 'receipt',
      user_id: a.user.id, register_id: a.device!.registerId!, device_id: a.device!.id, cash_session_id: session.id,
      customer_name: String(customer.name ?? '').trim().slice(0, 100), customer_phone: String(customer.phone ?? '').trim().slice(0, 20), customer_gstin: custGstin,
      interstate: interstate ? 1 : 0,
      subtotal: bill.subtotal, discount_total: bill.discountTotal, taxable_total: bill.taxableTotal,
      cgst: bill.cgst, sgst: bill.sgst, igst: bill.igst, round_off: bill.roundOff, total: bill.total,
      amount_received: settled.received - creditAmount, change_returned: settled.change,
      note: String(req.note ?? '').slice(0, 300), created_at: now.toISOString(), biz_date: bizDate(now),
    };
    const hash = sha256(prevHash + '|' + saleHashPayload(row));
    const ins = db.run(
      `INSERT INTO sales(bill_no, idempotency_key, mode, invoice_type, user_id, register_id, device_id, cash_session_id, customer_name, customer_phone, customer_gstin,
         interstate, subtotal, discount_total, taxable_total, cgst, sgst, igst, round_off, total, amount_received, change_returned, note, created_at, biz_date, prev_hash, hash, creditor_id)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      row.bill_no, row.idempotency_key, row.mode, row.invoice_type, row.user_id, row.register_id, row.device_id, row.cash_session_id,
      row.customer_name, row.customer_phone, row.customer_gstin, row.interstate, row.subtotal, row.discount_total, row.taxable_total,
      row.cgst, row.sgst, row.igst, row.round_off, row.total, row.amount_received, row.change_returned, row.note, row.created_at, row.biz_date, prevHash, hash, creditor?.id ?? null,
    );
    const saleId = ins.lastInsertRowid;
    lines.forEach((l, i) => {
      const r = bill.lines[i];
      const itemId = db.run(
        `INSERT INTO sale_items(sale_id, product_id, name, sku, hsn, qty_milli, unit_price, unit_cost, discount, tax_rate_bp, price_includes_tax, taxable, cgst, sgst, igst, line_total)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        saleId, l.productId, l.name, l.sku, l.hsn, l.qtyMilli, l.unitPrice, l.unitCost, l.discount, l.taxRateBp, l.priceIncludesTax ? 1 : 0,
        r.taxable, r.cgst, r.sgst, r.igst, r.total,
      ).lastInsertRowid;
      if (l.productId && l.trackStock) moveStock(db, a.user.id, l.productId, 'sale', -l.qtyMilli, 'sale_item', itemId, billNo);
    });
    for (const p of settled.payments) {
      db.run('INSERT INTO sale_payments(sale_id, method_code, method_name, kind, amount, tendered, change, reference) VALUES (?,?,?,?,?,?,?,?)',
        saleId, p.method, methods.get(p.method)!.name, p.kind, p.amount, p.tendered, p.change, p.reference);
    }
    audit(db, { ...auditBase(a), action: 'sale.create', entity: 'sale', entityId: billNo, details: { total: bill.total, received: row.amount_received, change: settled.change, ...(creditor ? { credit: creditAmount, creditor: creditor.name } : {}), mode: req.mode, methods: settled.payments.map((p) => p.method) } });
    return { sale: db.get('SELECT * FROM sales WHERE id = ?', saleId)!, duplicate: false };
  });
}

/**
 * A bill printed before payment, with a UPI QR code for the exact amount due.
 * Nothing is saved as a sale: the sale (and its bill number) is recorded only when the cashier
 * confirms the payment arrived and presses Complete. Every such print is written to the audit log.
 */
export function upiBill(db: Db, a: Actor, req: Omit<SaleRequest, 'idempotencyKey' | 'payments'>): ReceiptData {
  if (!a.device?.registerId) throw new ApiError(400, 'This device is not assigned to a counter. Ask the owner to assign one.');
  if (!openSessionFor(db, a.device.registerId)) throw new ApiError(409, 'The cash drawer is not open. Open the drawer before billing.', 'drawer_closed');
  const upi = db.getSetting<UpiSettings>('upi', DEFAULT_UPI);
  if (!upi.qrOnBill) throw new ApiError(403, 'Printing UPI QR bills is turned off in Settings');
  if (!validUpiId(upi.upiId)) throw new ApiError(400, 'The shop UPI ID is not set. The owner can add it in Settings → UPI QR.');
  const { shop, gst, bill, lines } = priceSale(db, a, req);
  const rc = db.getSetting<ReceiptSettings>('receipt', DEFAULT_RECEIPT);
  const reg = db.get('SELECT name FROM registers WHERE id = ?', a.device.registerId);
  const customer = req.customer ?? {};
  const url = upiPayUrl({ upiId: upi.upiId, payeeName: upi.payeeName || shop.name, amount: bill.total });
  audit(db, { ...auditBase(a), action: 'bill.upi_qr_printed', entity: 'bill', details: { total: bill.total, mode: req.mode } });
  return {
    shop: { name: shop.name, address: shop.address, phone: shop.phone, gstin: gst ? shop.gstin : '', header: rc.header, footer: rc.footer },
    invoiceType: gst && shop.gstin ? 'tax_invoice' : 'receipt',
    billNo: '',
    createdAt: nowIso(),
    employeeCode: a.user.employeeCode,
    employeeName: a.user.fullName,
    register: reg?.name ?? '',
    customer: { name: String(customer.name ?? '').trim().slice(0, 100), phone: String(customer.phone ?? '').trim().slice(0, 20), gstin: String(customer.gstin ?? '').trim().toUpperCase() },
    mode: req.mode,
    items: lines.map((l, i) => ({ name: l.name, hsn: l.hsn, qtyMilli: l.qtyMilli, unitPrice: l.unitPrice, discount: l.discount, taxRateBp: l.taxRateBp, total: bill.lines[i].total })),
    subtotal: bill.subtotal, discountTotal: bill.discountTotal, taxableTotal: bill.taxableTotal,
    cgst: bill.cgst, sgst: bill.sgst, igst: bill.igst, roundOff: bill.roundOff, total: bill.total,
    payments: [], amountReceived: 0, change: 0,
    pending: true,
    upi: { url, upiId: upi.upiId, payeeName: upi.payeeName || shop.name },
  };
}

export function moveStock(db: Db, userId: number, productId: number, type: 'opening' | 'purchase' | 'sale' | 'refund' | 'adjustment', qtyMilli: number, refType: string, refId: number | null, reason: string): number {
  db.run('UPDATE products SET stock_milli = stock_milli + ?, updated_at = ? WHERE id = ?', qtyMilli, nowIso(), productId);
  const bal = db.get<{ s: number }>('SELECT stock_milli s FROM products WHERE id = ?', productId)!.s;
  db.run('INSERT INTO stock_movements(product_id, type, qty_milli, balance_after, ref_type, ref_id, reason, user_id, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
    productId, type, qtyMilli, bal, refType, refId, reason.slice(0, 300), userId, nowIso());
  return bal;
}

export function saleDetail(db: Db, saleId: number): Row {
  const s = db.get(
    `SELECT s.*, u.full_name AS employee_name, u.employee_code, r.name AS register_name
       FROM sales s JOIN users u ON u.id = s.user_id JOIN registers r ON r.id = s.register_id WHERE s.id = ?`, saleId);
  if (!s) throw new ApiError(404, 'Bill not found');
  s.items = db.all('SELECT * FROM sale_items WHERE sale_id = ? ORDER BY id', saleId);
  s.payments = db.all('SELECT * FROM sale_payments WHERE sale_id = ? ORDER BY id', saleId);
  s.refunds = db.all(
    `SELECT f.*, ru.full_name AS requested_by_name, du.full_name AS decided_by_name FROM refunds f
       JOIN users ru ON ru.id = f.requested_by LEFT JOIN users du ON du.id = f.decided_by WHERE f.sale_id = ? ORDER BY f.id`, saleId);
  s.refunded = s.refunds.filter((f: Row) => f.status === 'approved').reduce((a: number, f: Row) => a + f.amount, 0);
  s.credit = s.creditor_id ? { ...saleCredit(db, saleId), creditor_name: getCreditor(db, s.creditor_id).name } : null;
  s.prints = db.all('SELECT kind, status, printer, created_at FROM receipt_prints WHERE sale_id = ? ORDER BY id', saleId);
  return s;
}

export function receiptData(db: Db, saleId: number, duplicate: boolean): ReceiptData {
  const s = saleDetail(db, saleId);
  const shop = db.getSetting<ShopSettings>('shop', DEFAULT_SHOP);
  const rc = db.getSetting<ReceiptSettings>('receipt', DEFAULT_RECEIPT);
  return {
    shop: { name: shop.name, address: shop.address, phone: shop.phone, gstin: shop.gstRegistered ? shop.gstin : '', header: rc.header, footer: rc.footer },
    invoiceType: s.invoice_type,
    billNo: s.bill_no,
    createdAt: s.created_at,
    employeeCode: s.employee_code,
    employeeName: s.employee_name,
    register: s.register_name,
    customer: { name: s.customer_name, phone: s.customer_phone, gstin: s.customer_gstin },
    mode: s.mode,
    items: s.items.map((i: Row) => ({ name: i.name, hsn: i.hsn, qtyMilli: i.qty_milli, unitPrice: i.unit_price, discount: i.discount, taxRateBp: i.tax_rate_bp, total: i.line_total })),
    subtotal: s.subtotal,
    discountTotal: s.discount_total,
    taxableTotal: s.taxable_total,
    cgst: s.cgst,
    sgst: s.sgst,
    igst: s.igst,
    roundOff: s.round_off,
    total: s.total,
    payments: s.payments.filter((p: Row) => p.method_code !== CREDIT_METHOD).map((p: Row) => ({ name: p.method_name, amount: p.amount, tendered: p.tendered, change: p.change })),
    amountReceived: s.amount_received,
    change: s.change_returned,
    ...(s.credit ? { credit: { amount: s.credit.credit, paidLater: s.credit.paid, due: s.credit.pending } } : {}),
    duplicate,
    refunded: s.refunded,
  };
}

// ------------------------------------------------------------------ refunds and cancellations

export interface RefundRequest {
  idempotencyKey: string;
  saleId: number;
  type: 'refund' | 'cancellation';
  amount?: number;
  method: string;
  reason: string;
  restock?: boolean;
  items?: { saleItemId: number; qtyMilli: number }[];
}

export function refundableAmount(db: Db, saleId: number): number {
  const s = db.get('SELECT total FROM sales WHERE id = ?', saleId);
  if (!s) throw new ApiError(404, 'Bill not found');
  const used = db.get<{ v: number }>(`SELECT COALESCE(SUM(amount),0) v FROM refunds WHERE sale_id = ? AND status IN ('approved','pending')`, saleId)!.v;
  return s.total - used;
}

export function requestRefund(db: Db, a: Actor, r: RefundRequest): Row {
  const key = String(r.idempotencyKey ?? '');
  if (!/^[\w-]{8,80}$/.test(key)) throw new ApiError(400, 'Missing or invalid request key');
  if (r.type !== 'refund' && r.type !== 'cancellation') throw new ApiError(400, 'Invalid type');
  const reason = String(r.reason ?? '').trim();
  if (reason.length < 3) throw new ApiError(400, 'Please enter a reason');
  return db.tx(() => {
    const existing = db.get('SELECT * FROM refunds WHERE idempotency_key = ?', key);
    if (existing) return existing;
    const sale = db.get('SELECT * FROM sales WHERE id = ?', Number(r.saleId));
    if (!sale) throw new ApiError(404, 'Bill not found');
    const remaining = refundableAmount(db, sale.id);
    const amount = r.type === 'cancellation' ? remaining : Number(r.amount);
    if (!Number.isSafeInteger(amount) || amount <= 0) throw new ApiError(400, remaining <= 0 ? 'This bill has already been fully refunded (or a request is pending)' : 'Enter the refund amount');
    if (amount > remaining) throw new ApiError(400, `Refund cannot exceed the remaining refundable amount`);
    const m = db.get('SELECT * FROM payment_methods WHERE code = ?', String(r.method));
    if (!m) throw new ApiError(400, 'Choose how the money is returned');
    checkCreditRefund(db, sale.id, m.code, amount);
    const items = Array.isArray(r.items) ? r.items.map((i) => ({ saleItemId: Number(i.saleItemId), qtyMilli: Number(i.qtyMilli) })) : [];
    for (const i of items) {
      const si = db.get('SELECT * FROM sale_items WHERE id = ? AND sale_id = ?', i.saleItemId, sale.id);
      if (!si || !Number.isSafeInteger(i.qtyMilli) || i.qtyMilli <= 0 || i.qtyMilli > si.qty_milli) throw new ApiError(400, 'Invalid items to return');
    }
    const ins = db.run(
      `INSERT INTO refunds(idempotency_key, sale_id, type, amount, method_code, kind, reason, restock, items_json, status, requested_by, requested_at, register_id)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      key, sale.id, r.type, amount, m.code, m.kind, reason.slice(0, 300), r.restock ? 1 : 0, JSON.stringify(items), 'pending', a.user.id, nowIso(), a.device?.registerId ?? sale.register_id,
    );
    audit(db, { ...auditBase(a), action: `${r.type}.request`, entity: 'sale', entityId: sale.bill_no, details: { amount, method: m.code, reason }, severity: 'warning' });
    return db.get('SELECT * FROM refunds WHERE id = ?', ins.lastInsertRowid)!;
  });
}

export function decideRefund(db: Db, a: Actor, refundId: number, approve: boolean, note: string): Row {
  if (!isAdminRole(a.user.role)) throw new ApiError(403, 'Only the owner or an administrator can approve refunds');
  return db.tx(() => {
    const f = db.get('SELECT * FROM refunds WHERE id = ?', refundId);
    if (!f) throw new ApiError(404, 'Refund request not found');
    if (f.status !== 'pending') throw new ApiError(409, 'This request has already been decided');
    const sale = db.get('SELECT * FROM sales WHERE id = ?', f.sale_id)!;
    if (!approve) {
      db.run(`UPDATE refunds SET status='rejected', decided_by=?, decided_at=?, decision_note=? WHERE id = ?`, a.user.id, nowIso(), note.slice(0, 300), refundId);
      audit(db, { ...auditBase(a), action: `${f.type}.reject`, entity: 'sale', entityId: sale.bill_no, details: { refundId, amount: f.amount, note } });
      return db.get('SELECT * FROM refunds WHERE id = ?', refundId)!;
    }
    checkCreditRefund(db, f.sale_id, f.method_code, f.amount, refundId);
    let sessionId: number | null = null;
    if (f.kind === 'cash') {
      const regId = f.register_id ?? sale.register_id;
      const s = openSessionFor(db, regId);
      if (!s) throw new ApiError(409, 'Cash refunds are paid from the counter drawer: open that drawer first.');
      if (cashBreakdown(db, s.id).expectedCash < f.amount) throw new ApiError(409, 'Not enough cash expected in the drawer for this refund');
      sessionId = s.id;
    }
    const fy = financialYear(new Date());
    const seq = db.nextCounter(`refund:${fy}`);
    const refundNo = `RF/${fy}/${String(seq).padStart(5, '0')}`;
    db.run(`UPDATE refunds SET status='approved', refund_no=?, decided_by=?, decided_at=?, decision_note=?, cash_session_id=?, biz_date=? WHERE id = ?`,
      refundNo, a.user.id, nowIso(), note.slice(0, 300), sessionId, bizDate(), refundId);
    if (f.restock) {
      const items: { saleItemId: number; qtyMilli: number }[] = JSON.parse(f.items_json || '[]');
      for (const i of items) {
        const si = db.get('SELECT * FROM sale_items WHERE id = ?', i.saleItemId);
        if (si?.product_id) {
          const p = db.get('SELECT track_stock FROM products WHERE id = ?', si.product_id);
          if (p?.track_stock) moveStock(db, a.user.id, si.product_id, 'refund', i.qtyMilli, 'refund', refundId, refundNo);
        }
      }
    }
    audit(db, { ...auditBase(a), action: `${f.type}.approve`, entity: 'sale', entityId: sale.bill_no, details: { refundNo, amount: f.amount, method: f.method_code }, severity: 'warning' });
    return db.get('SELECT * FROM refunds WHERE id = ?', refundId)!;
  });
}

export function newKey(): string {
  return crypto.randomUUID();
}
