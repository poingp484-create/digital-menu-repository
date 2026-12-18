// Bill calculation shared by the POS screen (preview) and the server (authoritative).
// The server ALWAYS recomputes totals from these rules; the client values are never trusted.
import { formatINR, roundHalfUp, type Paise } from './money';

export interface LineInput {
  name: string;
  unitPrice: Paise; // price per unit (inclusive or exclusive of tax per priceIncludesTax)
  qtyMilli: number; // quantity in thousandths
  discount: Paise; // flat discount on the line
  taxRateBp: number; // GST rate in basis points (0 when not applicable)
  priceIncludesTax: boolean;
}

export interface LineResult {
  gross: Paise; // unitPrice × qty
  discount: Paise;
  taxable: Paise;
  tax: Paise;
  cgst: Paise;
  sgst: Paise;
  igst: Paise;
  total: Paise; // amount the customer pays for this line
}

export interface BillResult {
  lines: LineResult[];
  subtotal: Paise; // sum of gross
  discountTotal: Paise;
  taxableTotal: Paise;
  cgst: Paise;
  sgst: Paise;
  igst: Paise;
  taxTotal: Paise;
  roundOff: Paise;
  total: Paise;
}

export class BillingError extends Error {}

export function calcLine(l: LineInput, interstate: boolean): LineResult {
  if (!Number.isInteger(l.unitPrice) || l.unitPrice < 0) throw new BillingError(`Invalid price for ${l.name}`);
  if (!Number.isInteger(l.qtyMilli) || l.qtyMilli <= 0) throw new BillingError(`Invalid quantity for ${l.name}`);
  if (!Number.isInteger(l.discount) || l.discount < 0) throw new BillingError(`Invalid discount for ${l.name}`);
  if (!Number.isInteger(l.taxRateBp) || l.taxRateBp < 0 || l.taxRateBp > 10000) throw new BillingError(`Invalid tax rate for ${l.name}`);
  const gross = roundHalfUp((l.unitPrice * l.qtyMilli) / 1000);
  if (l.discount > gross) throw new BillingError(`Discount is larger than the line amount for ${l.name}`);
  const net = gross - l.discount;
  let taxable: number;
  let tax: number;
  let total: number;
  if (l.taxRateBp === 0) {
    taxable = net;
    tax = 0;
    total = net;
  } else if (l.priceIncludesTax) {
    taxable = roundHalfUp((net * 10000) / (10000 + l.taxRateBp));
    tax = net - taxable;
    total = net;
  } else {
    taxable = net;
    tax = roundHalfUp((net * l.taxRateBp) / 10000);
    total = net + tax;
  }
  let cgst = 0, sgst = 0, igst = 0;
  if (interstate) igst = tax;
  else {
    cgst = roundHalfUp(tax / 2);
    sgst = tax - cgst;
  }
  return { gross, discount: l.discount, taxable, tax, cgst, sgst, igst, total };
}

export function calcBill(lines: LineInput[], opts: { interstate: boolean; roundToRupee: boolean }): BillResult {
  if (lines.length === 0) throw new BillingError('The bill has no items');
  const results = lines.map((l) => calcLine(l, opts.interstate));
  const sum = (k: keyof LineResult) => results.reduce((a, r) => a + r[k], 0);
  const preRound = sum('total');
  const total = opts.roundToRupee ? roundHalfUp(preRound / 100) * 100 : preRound;
  return {
    lines: results,
    subtotal: sum('gross'),
    discountTotal: sum('discount'),
    taxableTotal: sum('taxable'),
    cgst: sum('cgst'),
    sgst: sum('sgst'),
    igst: sum('igst'),
    taxTotal: sum('tax'),
    roundOff: total - preRound,
    total,
  };
}

export type PaymentKind = 'cash' | 'upi' | 'card' | 'other';

export interface PaymentInput {
  method: string; // payment method code
  kind: PaymentKind;
  amount: Paise; // amount applied to the bill
  tendered?: Paise; // cash only: what the customer handed over
  reference?: string;
}

export interface PaymentResult {
  method: string;
  kind: PaymentKind;
  amount: Paise;
  tendered: Paise;
  change: Paise;
  reference: string;
}

/**
 * Validates payments against the bill total and works out change.
 * Rules: payments must cover the bill exactly; only cash can be over-tendered,
 * and change is only ever given from cash.
 */
export function settlePayments(total: Paise, payments: PaymentInput[]): { payments: PaymentResult[]; received: Paise; change: Paise } {
  if (payments.length === 0) throw new BillingError('No payment entered');
  const out: PaymentResult[] = [];
  let applied = 0;
  let received = 0;
  let change = 0;
  for (const p of payments) {
    if (!Number.isInteger(p.amount) || p.amount <= 0) throw new BillingError('Each payment amount must be more than zero');
    let tendered = p.amount;
    if (p.kind === 'cash') {
      tendered = p.tendered ?? p.amount;
      if (!Number.isInteger(tendered) || tendered < p.amount) throw new BillingError('Cash received is less than the cash amount');
    } else if (p.tendered !== undefined && p.tendered !== p.amount) {
      throw new BillingError('Only cash payments can return change');
    }
    const c = tendered - p.amount;
    applied += p.amount;
    received += tendered;
    change += c;
    out.push({ method: p.method, kind: p.kind, amount: p.amount, tendered, change: c, reference: (p.reference ?? '').slice(0, 80) });
  }
  if (applied !== total) {
    throw new BillingError(applied < total ? `Payment is short by ${formatINR(total - applied)}` : `Payments are more than the bill by ${formatINR(applied - total)}`);
  }
  return { payments: out, received, change };
}

/**
 * Helper used by the quick-bill screen: one payment method, customer hands over `paid`.
 * For cash, paid may exceed the bill (change is returned). For other methods paid must equal the bill.
 */
export function quickChange(bill: Paise, paid: Paise): Paise {
  return paid - bill;
}

/** Indian financial year label for a date, e.g. 2026-12-15 -> "26-27". */
export function financialYear(d: Date): string {
  const y = d.getFullYear();
  const start = d.getMonth() >= 3 ? y : y - 1;
  return `${String(start).slice(2)}-${String(start + 1).slice(2)}`;
}

/**
 * Applies a discount on the whole bill (an amount off what the customer pays) by spreading it over the lines
 * in proportion to each line's amount. Each line's own GST is then worked out on its reduced value, which is
 * how GST treats a discount shown on the invoice. Returns new lines; the input is not changed.
 * For lines priced before tax, the share is converted to a pre-tax discount so the customer's total still
 * drops by the amount given (to within a paisa from rounding).
 */
export function spreadBillDiscount(lines: LineInput[], billDiscount: Paise, interstate: boolean): LineInput[] {
  if (!Number.isInteger(billDiscount) || billDiscount < 0) throw new BillingError('Invalid bill discount');
  if (billDiscount === 0) return lines.map((l) => ({ ...l }));
  const before = lines.map((l) => calcLine(l, interstate));
  const base = before.reduce((a, r) => a + r.total, 0);
  if (billDiscount >= base) throw new BillingError(`Discount must be less than the bill (${formatINR(base)})`);
  // Shares in proportion to line totals; the rounding remainder goes to the largest line.
  const shares = before.map((r) => Math.floor((billDiscount * r.total) / base));
  let largest = 0;
  before.forEach((r, i) => { if (r.total > before[largest].total) largest = i; });
  shares[largest] += billDiscount - shares.reduce((a, b) => a + b, 0);
  return lines.map((l, i) => {
    const share = shares[i];
    const extra = l.taxRateBp > 0 && !l.priceIncludesTax ? roundHalfUp((share * 10000) / (10000 + l.taxRateBp)) : share;
    const gross = before[i].gross;
    return { ...l, discount: Math.min(gross, l.discount + extra) };
  });
}
