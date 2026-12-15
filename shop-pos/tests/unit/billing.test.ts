import { describe, expect, it } from 'vitest';
import { calcBill, calcLine, settlePayments, financialYear, BillingError } from '../../src/shared/billing';
import { formatINR, parseRupees, parseQty, formatQty, groupIndian } from '../../src/shared/money';

describe('money', () => {
  it('parses rupee strings into integer paise', () => {
    expect(parseRupees('1550')).toBe(155000);
    expect(parseRupees('1,550.5')).toBe(155050);
    expect(parseRupees('₹ 1,600.05')).toBe(160005);
    expect(parseRupees('0.1')).toBe(10);
    expect(parseRupees('abc')).toBeNull();
    expect(parseRupees('1.234')).toBeNull();
    expect(parseRupees('')).toBeNull();
  });
  it('formats with Indian grouping', () => {
    expect(formatINR(155000)).toBe('₹1,550.00');
    expect(formatINR(12345678900)).toBe('₹12,34,56,789.00');
    expect(formatINR(-5000)).toBe('-₹50.00');
    expect(groupIndian('100000')).toBe('1,00,000');
  });
  it('handles quantities in thousandths', () => {
    expect(parseQty('1.5')).toBe(1500);
    expect(parseQty('2')).toBe(2000);
    expect(formatQty(1500)).toBe('1.5');
    expect(formatQty(2000)).toBe('2');
    expect(formatQty(250)).toBe('0.25');
  });
});

describe('GST line calculation', () => {
  it('inclusive 18% intra-state splits into CGST and SGST', () => {
    const r = calcLine({ name: 'x', unitPrice: 11800, qtyMilli: 1000, discount: 0, taxRateBp: 1800, priceIncludesTax: true }, false);
    expect(r.taxable).toBe(10000);
    expect(r.cgst).toBe(900);
    expect(r.sgst).toBe(900);
    expect(r.igst).toBe(0);
    expect(r.total).toBe(11800);
  });
  it('exclusive 5% inter-state uses IGST', () => {
    const r = calcLine({ name: 'x', unitPrice: 20000, qtyMilli: 2000, discount: 1000, taxRateBp: 500, priceIncludesTax: false }, true);
    expect(r.gross).toBe(40000);
    expect(r.taxable).toBe(39000);
    expect(r.igst).toBe(1950);
    expect(r.total).toBe(40950);
  });
  it('rejects discount larger than the line', () => {
    expect(() => calcLine({ name: 'x', unitPrice: 100, qtyMilli: 1000, discount: 200, taxRateBp: 0, priceIncludesTax: true }, false)).toThrow(BillingError);
  });
  it('rounds the bill to the nearest rupee and records round-off', () => {
    const b = calcBill([{ name: 'a', unitPrice: 10050, qtyMilli: 1000, discount: 0, taxRateBp: 0, priceIncludesTax: true }], { interstate: false, roundToRupee: true });
    expect(b.total).toBe(10100);
    expect(b.roundOff).toBe(50);
  });
  it('fractional quantity', () => {
    const b = calcBill([{ name: 'rice', unitPrice: 6000, qtyMilli: 1250, discount: 0, taxRateBp: 0, priceIncludesTax: true }], { interstate: false, roundToRupee: false });
    expect(b.total).toBe(7500);
  });
});

describe('payments and change', () => {
  it('cash bill ₹1,550 paid ₹1,600 returns ₹50 change', () => {
    const r = settlePayments(155000, [{ method: 'cash', kind: 'cash', amount: 155000, tendered: 160000 }]);
    expect(r.change).toBe(5000);
    expect(r.received).toBe(160000);
  });
  it('split payment UPI + cash with change from cash', () => {
    const r = settlePayments(155000, [
      { method: 'upi', kind: 'upi', amount: 100000 },
      { method: 'cash', kind: 'cash', amount: 55000, tendered: 60000 },
    ]);
    expect(r.change).toBe(5000);
    expect(r.payments[1].change).toBe(5000);
  });
  it('refuses short payment and over-payment by card', () => {
    expect(() => settlePayments(1000, [{ method: 'cash', kind: 'cash', amount: 900 }])).toThrow(/short/);
    expect(() => settlePayments(1000, [{ method: 'card', kind: 'card', amount: 1000, tendered: 1200 }])).toThrow(/Only cash/);
    expect(() => settlePayments(1000, [{ method: 'cash', kind: 'cash', amount: 1000, tendered: 500 }])).toThrow();
  });
  it('financial year label', () => {
    expect(financialYear(new Date(2026, 11, 15))).toBe('26-27');
    expect(financialYear(new Date(2027, 2, 31))).toBe('26-27');
    expect(financialYear(new Date(2027, 3, 1))).toBe('27-28');
  });
});
