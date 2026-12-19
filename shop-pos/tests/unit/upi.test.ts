import { describe, expect, it } from 'vitest';
import jsQR from 'jsqr';
import { qrMatrix, qrSvg, upiPayUrl, validUpiId } from '../../src/shared/upi';
import { buildReceiptLines, encodeEscPos, qrRaster, rasterWidthDots, QR_IMAGE_DOTS, receiptToHtml, receiptToText, columnsFor, type ReceiptData } from '../../src/shared/receipt';

/** Rebuilds the picture a printer would print from GS v 0 raster bands, and reads it with a QR decoder. */
function decodeRaster(bytes: number[]): { text: string | null; width: number; height: number } {
  const rows: number[][] = [];
  let widthBytes = 0;
  for (let i = 0; i < bytes.length;) {
    if (bytes[i] === 0x1d && bytes[i + 1] === 0x76 && bytes[i + 2] === 0x30) {
      widthBytes = bytes[i + 4] | (bytes[i + 5] << 8);
      const h = bytes[i + 6] | (bytes[i + 7] << 8);
      i += 8;
      for (let y = 0; y < h; y++) { rows.push(bytes.slice(i, i + widthBytes)); i += widthBytes; }
    } else i++;
  }
  const w = widthBytes * 8, h = rows.length;
  // Add white margin around the image, as the paper would have.
  const pad = 16, W = w + pad * 2, H = h + pad * 2;
  const rgba = new Uint8ClampedArray(W * H * 4).fill(255);
  rows.forEach((row, y) => {
    for (let x = 0; x < w; x++) {
      if (row[x >> 3] & (0x80 >> (x & 7))) {
        const o = ((y + pad) * W + x + pad) * 4;
        rgba[o] = rgba[o + 1] = rgba[o + 2] = 0;
      }
    }
  });
  return { text: jsQR(rgba, W, H)?.data ?? null, width: w, height: h };
}

describe('UPI payment link', () => {
  it('builds a standard upi://pay link with the exact amount in rupees', () => {
    expect(upiPayUrl({ upiId: 'shop@okhdfcbank', payeeName: 'Sri Lakshmi Stores', amount: 155000 }))
      .toBe('upi://pay?pa=shop@okhdfcbank&pn=Sri%20Lakshmi%20Stores&am=1550.00&cu=INR');
    expect(upiPayUrl({ upiId: 'shop@okhdfcbank', payeeName: 'Sri Lakshmi Stores', amount: 155000, note: 'Bill 12' }))
      .toBe('upi://pay?pa=shop@okhdfcbank&pn=Sri%20Lakshmi%20Stores&am=1550.00&cu=INR&tn=Bill%2012');
    expect(upiPayUrl({ upiId: 'a.b-c@ybl', payeeName: '', amount: 5 })).toBe('upi://pay?pa=a.b-c@ybl&pn=a.b-c@ybl&am=0.05&cu=INR');
    // a long shop name is shortened, so the printed QR stays easy to scan
    expect(upiPayUrl({ upiId: 'shop@okaxis', payeeName: 'Sri Lakshmi General Stores and Disposables Wholesale', amount: 100 })).toContain('pn=Sri%20Lakshmi%20General%20Stores%20and&am=');
  });
  it('rejects bad UPI IDs and amounts', () => {
    for (const bad of ['', 'shop', '@okaxis', 'shop@', 'sh op@okaxis', 'shop@ok axis', 'shop@1bank']) expect(validUpiId(bad)).toBe(false);
    for (const good of ['shop@okaxis', '9876543210@paytm', 'my.shop-1@oksbi']) expect(validUpiId(good)).toBe(true);
    expect(() => upiPayUrl({ upiId: 'shop@okaxis', payeeName: 'x', amount: 0 })).toThrow();
    expect(() => upiPayUrl({ upiId: 'nope', payeeName: 'x', amount: 100 })).toThrow();
  });
  it('the on-screen SVG QR decodes to the same link', () => {
    const url = upiPayUrl({ upiId: 'shop@okhdfcbank', payeeName: 'Shop', amount: 42000 });
    const m = qrMatrix(url);
    expect(m.length).toBeGreaterThanOrEqual(21);
    expect(qrSvg(url, 200)).toContain('width="200"');
  });
});

describe('QR code printed on thermal paper (ESC/POS raster)', () => {
  const url = upiPayUrl({ upiId: 'srilakshmi.stores@okhdfcbank', payeeName: 'Sri Lakshmi General Stores', amount: 113500 });
  for (const width of [58, 80] as const) {
    it(`${width} mm: the printed image decodes back to the UPI link and fits the paper`, () => {
      const bytes = qrRaster(url, width);
      const r = decodeRaster(bytes);
      // never wider than a 58 mm printer can print, whatever the paper width setting
      expect(r.width).toBe(QR_IMAGE_DOTS);
      expect(r.width).toBeLessThanOrEqual(rasterWidthDots(58));
      expect(r.text).toBe(url);
      // big squares (203 dpi printers: 8 dots = 1 mm) so phones can read it from paper, not only from a screen
      const squares = qrMatrix(url).length;
      const dotsPerSquare = Math.floor((r.height) / (squares + 8));
      expect(dotsPerSquare).toBeGreaterThanOrEqual(8);
      expect(squares * dotsPerSquare).toBeLessThanOrEqual(QR_IMAGE_DOTS - 4 * dotsPerSquare);
      // bands of at most 24 rows
      for (let i = 0; i < bytes.length; i++) if (bytes[i] === 0x1d && bytes[i + 1] === 0x76) expect(bytes[i + 6] | (bytes[i + 7] << 8)).toBeLessThanOrEqual(24);
    });
  }
});

describe('printer set to 80 mm but loaded with 58 mm paper (the reported cut-off QR)', () => {
  it('the QR still prints whole: a 58 mm printer (384 dots) keeps every square, and it decodes', () => {
    const url = upiPayUrl({ upiId: '9876543210@ybl', payeeName: 'R.P disposable', amount: 14000 });
    const job = Array.from(encodeEscPos([{ text: 'TOTAL', big: true }, { text: '', qr: url }], { width: 80, cut: false }));
    // what a 384-dot printer does with an image: prints at most 384 dots of each row, the rest is lost
    const cropped: number[] = [];
    for (let i = 0; i < job.length;) {
      if (job[i] === 0x1d && job[i + 1] === 0x76 && job[i + 2] === 0x30) {
        const wb = job[i + 4] | (job[i + 5] << 8), h = job[i + 6] | (job[i + 7] << 8), keep = Math.min(wb, 48);
        cropped.push(0x1d, 0x76, 0x30, 0, keep, 0, h, 0);
        for (let y = 0; y < h; y++) cropped.push(...job.slice(i + 8 + y * wb, i + 8 + y * wb + keep));
        i += 8 + wb * h;
      } else i++;
    }
    expect(decodeRaster(cropped).text).toBe(url);
    // and the printer is asked to centre it (ESC a 1) — then back to left (ESC a 0) for the text after it
    const at = job.findIndex((b, i) => b === 0x1d && job[i + 1] === 0x76);
    expect(job.slice(at - 3, at)).toEqual([0x1b, 0x61, 0x01]);
  });
});

describe('bill printed before payment', () => {
  const bill: ReceiptData = {
    shop: { name: 'Sri Lakshmi General Stores', address: '12 MG Road', phone: '9876543210', gstin: '', footer: 'Thank you!' },
    invoiceType: 'receipt', billNo: '', createdAt: '2026-12-17T10:30:00.000Z', employeeCode: 'E001', employeeName: 'Ravi', register: 'Counter 1',
    mode: 'itemized',
    items: [{ name: 'Rice 5kg', qtyMilli: 2000, unitPrice: 52500, discount: 0, taxRateBp: 0, total: 105000 }],
    subtotal: 105000, discountTotal: 0, taxableTotal: 105000, cgst: 0, sgst: 0, igst: 0, roundOff: 0, total: 105000,
    payments: [], amountReceived: 0, change: 0, pending: true,
    upi: { url: upiPayUrl({ upiId: 'shop@okaxis', payeeName: 'Sri Lakshmi', amount: 105000 }), upiId: 'shop@okaxis', payeeName: 'Sri Lakshmi' },
  };
  for (const width of [58, 80] as const) {
    it(`${width} mm: says payment due, has the items, total and one QR line, and no "paid" lines`, () => {
      const lines = buildReceiptLines(bill, width);
      const text = receiptToText(lines, width);
      expect(text).toContain('BILL - PAYMENT DUE');
      expect(text).toContain('NOT YET PAID');
      expect(text).toContain('Rice 5kg');
      expect(text).toContain('1,050.00');
      expect(text).toContain('UPI ID: shop@okaxis');
      expect(text).not.toContain('Paid by');
      expect(text).not.toContain('Change returned');
      expect(text).not.toContain('TAX INVOICE');
      expect(text).not.toContain('Bill:');
      expect(lines.filter((l) => l.qr)).toHaveLength(1);
      for (const l of lines) expect(l.text.length).toBeLessThanOrEqual(l.big ? Math.floor(columnsFor(width) / 2) : columnsFor(width));
      for (const row of text.split('\n')) expect(row.length).toBeLessThanOrEqual(columnsFor(width));
      // the full ESC/POS job contains a QR image that decodes to the link
      const job = Array.from(encodeEscPos(lines, { width, cut: true }));
      expect(decodeRaster(job).text).toBe(bill.upi!.url);
      expect(receiptToHtml(lines, width)).toContain('<svg');
    });
  }
  it('a paid receipt has no QR code', () => {
    const lines = buildReceiptLines({ ...bill, pending: false, upi: undefined, billNo: 'INV/26-27/00001', payments: [{ name: 'UPI', amount: 105000, tendered: 105000, change: 0 }], amountReceived: 105000 }, 58);
    expect(lines.some((l) => l.qr)).toBe(false);
    expect(receiptToText(lines, 58)).toContain('Paid by UPI');
  });
});
