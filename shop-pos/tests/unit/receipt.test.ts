import { describe, expect, it } from 'vitest';
import { buildReceiptLines, encodeEscPos, receiptToText, columnsFor, receiptToHtml, testPageLines, type ReceiptData } from '../../src/shared/receipt';

const sample: ReceiptData = {
  shop: { name: 'Sri Lakshmi General Stores', address: '12 MG Road, Near Bus Stand\nBengaluru 560001', phone: '9876543210', gstin: '29ABCDE1234F1Z5', footer: 'Thank you! Visit again.' },
  invoiceType: 'tax_invoice',
  billNo: 'INV/26-27/00042',
  createdAt: '2026-12-15T10:30:00.000Z',
  employeeCode: 'E001',
  employeeName: 'Ravi',
  register: 'Counter 1',
  mode: 'itemized',
  items: [
    { name: 'Basmati Rice Premium Long Grain 5kg Bag', hsn: '1006', qtyMilli: 2000, unitPrice: 52500, discount: 5000, taxRateBp: 500, total: 100000 },
    { name: 'Soap', hsn: '3401', qtyMilli: 3000, unitPrice: 4500, discount: 0, taxRateBp: 1800, total: 13500 },
  ],
  subtotal: 118500, discountTotal: 5000, taxableTotal: 106679, cgst: 3411, sgst: 3410, igst: 0, roundOff: 0, total: 113500,
  payments: [{ name: 'Cash', amount: 113500, tendered: 120000, change: 6500 }],
  amountReceived: 120000, change: 6500,
};

describe('receipt layout', () => {
  for (const width of [58, 80] as const) {
    it(`every line fits ${width}mm paper`, () => {
      const lines = buildReceiptLines(sample, width);
      const cols = columnsFor(width);
      for (const l of lines) expect(l.text.length).toBeLessThanOrEqual(l.big ? Math.floor(cols / 2) : cols);
      const text = receiptToText(lines, width);
      for (const row of text.split('\n')) expect(row.length).toBeLessThanOrEqual(cols);
      expect(text).toContain('INV/26-27/00042');
      expect(text).toContain('GSTIN: 29ABCDE1234F1Z5');
      expect(text).toContain('Change returned');
      expect(text).toContain('65.00');
      expect(text).toContain('TAX INVOICE');
      expect(text).not.toContain('₹');
    });
  }
  it('marks duplicates', () => {
    const text = receiptToText(buildReceiptLines({ ...sample, duplicate: true }, 58), 58);
    expect(text).toContain('DUPLICATE');
  });
  it('quick bill omits item lines', () => {
    const t = receiptToText(buildReceiptLines({ ...sample, mode: 'quick', items: [{ name: 'Sale', qtyMilli: 1000, unitPrice: 155000, discount: 0, taxRateBp: 0, total: 155000 }] }, 58), 58);
    expect(t).not.toContain('Basmati');
  });
});

describe('ESC/POS encoding', () => {
  it('starts with init, contains only ASCII text and ends with cut', () => {
    const lines = buildReceiptLines(sample, 58);
    const bytes = encodeEscPos(lines, { width: 58, cut: true });
    expect(Array.from(bytes.slice(0, 2))).toEqual([0x1b, 0x40]);
    expect(Array.from(bytes.slice(-4))).toEqual([0x1d, 0x56, 0x42, 0x00]);
    const asText = Buffer.from(bytes).toString('latin1');
    expect(asText).toContain('INV/26-27/00042');
    expect(asText).toMatch(/TOTAL +1,135\.00/);
    expect(Buffer.from(encodeEscPos(buildReceiptLines(sample, 80), { width: 80, cut: true })).toString('latin1')).toContain('Rs.1,135.00');
  });
  it('drawer kick when requested', () => {
    const bytes = encodeEscPos(testPageLines(80, 'X'), { width: 80, cut: false, openDrawer: true });
    const s = Array.from(bytes).join(',');
    expect(s).toContain([0x1b, 0x70, 0x00, 0x19, 0xfa].join(','));
  });
  it('html output for driver printers', () => {
    const html = receiptToHtml(buildReceiptLines(sample, 80), 80);
    expect(html).toContain('@page { size: 80mm auto');
    expect(html).toContain('INV/26-27/00042');
  });
});

describe('total line is never cut short', () => {
  for (const width of [58, 80] as const) {
    for (const total of [5000, 115500, 1155000, 115500000]) {
      it(`${width} mm, total ${total / 100}`, () => {
        const lines = buildReceiptLines({ ...sample, total }, width);
        const line = lines.find((l) => l.text.startsWith('TOTAL'))!;
        expect(line).toBeTruthy();
        expect(line.text.length).toBeLessThanOrEqual(line.big ? Math.floor(columnsFor(width) / 2) : columnsFor(width));
        expect(line.text.replace(/,/g, '')).toContain((total / 100).toFixed(2));
      });
    }
  }
});

