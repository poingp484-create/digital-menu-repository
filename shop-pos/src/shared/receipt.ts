// Receipt layout for thermal printers. One layout feeds three outputs:
//  - ESC/POS bytes for Bluetooth / serial printers
//  - plain text preview
//  - HTML for printers installed in Windows with a driver
import { formatAmount, formatQty, formatRate } from './money';
import { qrMatrix, qrSvg } from './upi';

export type PaperWidth = 58 | 80;

export interface ReceiptItem {
  name: string;
  hsn?: string;
  qtyMilli: number;
  unitPrice: number;
  discount: number;
  taxRateBp: number;
  total: number;
}

export interface ReceiptPayment {
  name: string;
  amount: number;
  tendered: number;
  change: number;
}

export interface ReceiptData {
  shop: { name: string; address: string; phone: string; gstin: string; header?: string; footer: string };
  invoiceType: 'tax_invoice' | 'receipt';
  billNo: string;
  createdAt: string; // ISO
  employeeCode: string;
  employeeName: string;
  register: string;
  customer?: { name?: string; phone?: string; gstin?: string };
  mode: 'quick' | 'itemized';
  items: ReceiptItem[];
  subtotal: number;
  discountTotal: number;
  taxableTotal: number;
  cgst: number;
  sgst: number;
  igst: number;
  roundOff: number;
  total: number;
  payments: ReceiptPayment[];
  amountReceived: number;
  change: number;
  /** Part of the bill the customer pays later. */
  credit?: { amount: number; paidLater: number; due: number };
  duplicate?: boolean;
  refunded?: number;
  /** A bill printed before payment, with a UPI QR code for the amount due. Not yet a recorded sale. */
  pending?: boolean;
  upi?: { url: string; upiId: string; payeeName: string };
}

export interface ReceiptLine {
  text: string;
  align?: 'left' | 'center' | 'right';
  bold?: boolean;
  big?: boolean; // double width + height (halves usable columns)
  qr?: string; // print this text as a QR code instead of a text line
}

export function columnsFor(width: PaperWidth): number {
  return width === 58 ? 32 : 48;
}

/** Thermal printers usually cannot print ₹ or non-Latin text in their default code page. */
export function toPrintable(s: string): string {
  return s
    .replace(/₹/g, 'Rs.')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .normalize('NFKD')
    .replace(/[^\x20-\x7E]/g, '');
}

function wrap(text: string, cols: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (let w of words) {
    while (w.length > cols) {
      if (cur) { lines.push(cur); cur = ''; }
      lines.push(w.slice(0, cols));
      w = w.slice(cols);
    }
    if (!cur) cur = w;
    else if (cur.length + 1 + w.length <= cols) cur += ' ' + w;
    else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [''];
}

function lr(left: string, right: string, cols: number): string {
  const space = cols - left.length - right.length;
  if (space >= 1) return left + ' '.repeat(space) + right;
  return (left.slice(0, Math.max(0, cols - right.length - 1)) + ' ' + right).slice(0, cols);
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}-${p(d.getMonth() + 1)}-${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Builds the receipt as a list of lines, each at most `cols` characters (big lines at most cols/2). */
export function buildReceiptLines(r: ReceiptData, width: PaperWidth): ReceiptLine[] {
  const cols = columnsFor(width);
  const out: ReceiptLine[] = [];
  const t = (s: string) => toPrintable(s);
  const rule = '-'.repeat(cols);
  const add = (text: string, o: Omit<ReceiptLine, 'text'> = {}) => out.push({ text: t(text), ...o });

  for (const l of wrap(t(r.shop.name), Math.floor(cols / 2))) add(l, { align: 'center', bold: true, big: true });
  if (r.shop.header) for (const l of wrap(t(r.shop.header), cols)) add(l, { align: 'center' });
  for (const part of r.shop.address.split(/\n/)) for (const l of wrap(t(part), cols)) if (l) add(l, { align: 'center' });
  if (r.shop.phone) add(`Ph: ${r.shop.phone}`, { align: 'center' });
  if (r.shop.gstin) add(`GSTIN: ${r.shop.gstin}`, { align: 'center' });
  add(rule);
  if (r.pending) add('BILL - PAYMENT DUE', { align: 'center', bold: true });
  else add(r.invoiceType === 'tax_invoice' ? 'TAX INVOICE' : 'RECEIPT', { align: 'center', bold: true });
  if (r.duplicate) add('** DUPLICATE COPY **', { align: 'center', bold: true });
  if (r.billNo) add(lr(`Bill: ${r.billNo}`, '', cols).trimEnd());
  add(`Date: ${formatDate(r.createdAt)}`);
  add(lr(`Staff: ${r.employeeCode}`, r.register, cols));
  if (r.customer?.name) add(`Customer: ${r.customer.name}`);
  if (r.customer?.phone) add(`Phone: ${r.customer.phone}`);
  if (r.customer?.gstin) add(`Cust GSTIN: ${r.customer.gstin}`);
  add(rule);

  if (r.mode === 'itemized') {
    // Item block: name on its own line(s), then "qty x price ... amount".
    add(lr('Item', 'Amount', cols), { bold: true });
    for (const it of r.items) {
      for (const l of wrap(t(it.name), cols)) add(l);
      const left = `  ${formatQty(it.qtyMilli)} x ${formatAmount(it.unitPrice)}${it.taxRateBp ? ' @' + formatRate(it.taxRateBp) : ''}`;
      add(lr(left, formatAmount(it.total), cols));
      if (it.discount > 0) add(lr('  Discount', '-' + formatAmount(it.discount), cols));
      if (it.hsn && r.invoiceType === 'tax_invoice') add(`  HSN: ${it.hsn}`);
    }
    add(rule);
    add(lr('Subtotal', formatAmount(r.subtotal), cols));
    if (r.discountTotal > 0) add(lr('Discount', '-' + formatAmount(r.discountTotal), cols));
  }
  if (r.mode === 'quick' && r.discountTotal > 0) {
    add(lr('Bill amount', formatAmount(r.subtotal), cols));
    add(lr('Discount', '-' + formatAmount(r.discountTotal), cols));
  }
  if (r.cgst + r.sgst + r.igst > 0) {
    add(lr('Taxable value', formatAmount(r.taxableTotal), cols));
    if (r.cgst) add(lr('CGST', formatAmount(r.cgst), cols));
    if (r.sgst) add(lr('SGST', formatAmount(r.sgst), cols));
    if (r.igst) add(lr('IGST', formatAmount(r.igst), cols));
  }
  if (r.roundOff !== 0) add(lr('Round off', (r.roundOff > 0 ? '+' : '') + formatAmount(r.roundOff), cols));
  // Double-size total when it fits in half the columns; otherwise a normal-size bold line (never truncated).
  const half = Math.floor(cols / 2);
  const amt = formatAmount(r.total);
  if (`TOTAL Rs.${amt}`.length <= half) add(lr('TOTAL', 'Rs.' + amt, half), { bold: true, big: true });
  else if (`TOTAL ${amt}`.length <= half) add(lr('TOTAL', amt, half), { bold: true, big: true });
  else add(lr('TOTAL', 'Rs.' + amt, cols), { bold: true });
  add(rule);
  if (r.pending) {
    add('NOT YET PAID', { align: 'center', bold: true });
    if (r.upi) {
      add('Scan with any UPI app to pay', { align: 'center' });
      out.push({ text: '', qr: r.upi.url });
      for (const l of wrap(t(`Rs.${formatAmount(r.total)} to ${r.upi.payeeName || r.upi.upiId}`), cols)) add(l, { align: 'center', bold: true });
      for (const l of wrap(t(`UPI ID: ${r.upi.upiId}`), cols)) add(l, { align: 'center' });
    }
    add('Show the payment on your phone', { align: 'center' });
    add('at the counter.', { align: 'center' });
  } else {
    for (const p of r.payments) add(lr(`Paid by ${p.name}`, formatAmount(p.amount), cols));
    add(lr('Amount received', formatAmount(r.amountReceived), cols));
    add(lr('Change returned', formatAmount(r.change), cols), { bold: true });
    if (r.credit) {
      add(lr('Sold on credit', formatAmount(r.credit.amount), cols));
      if (r.credit.paidLater > 0) add(lr('Paid later', '-' + formatAmount(r.credit.paidLater), cols));
    }
    if (r.refunded && r.refunded > 0) add(lr('Refunded', '-' + formatAmount(r.refunded), cols), { bold: true });
    if (r.credit) add(lr('BALANCE DUE', 'Rs.' + formatAmount(r.credit.due), cols), { bold: true });
  }
  add(rule);
  for (const part of (r.shop.footer || '').split(/\n/)) for (const l of wrap(t(part), cols)) if (l) add(l, { align: 'center' });
  return out;
}

export function receiptToText(lines: ReceiptLine[], width: PaperWidth): string {
  const cols = columnsFor(width);
  return lines
    .map((l) => {
      if (l.qr) { const b = '[ UPI QR CODE ]'; return ' '.repeat(Math.floor((cols - b.length) / 2)) + b; }
      const c = l.big ? Math.floor(cols / 2) : cols;
      const s = l.text.slice(0, c);
      const pad = c - s.length;
      let txt = s;
      if (l.align === 'center') txt = ' '.repeat(Math.floor(pad / 2)) + s;
      else if (l.align === 'right') txt = ' '.repeat(pad) + s;
      return l.big ? txt.split('').join(' ') : txt;
    })
    .join('\n');
}

// ---------------------------------------------------------------- ESC/POS

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

export interface EscPosOptions {
  width: PaperWidth;
  cut: boolean;
  openDrawer?: boolean;
  feedLines?: number;
}

function ascii(s: string): number[] {
  const out: number[] = [];
  for (const ch of toPrintable(s)) out.push(ch.charCodeAt(0));
  return out;
}

/** Encodes receipt lines as standard ESC/POS commands (supported by Epson-compatible thermal printers). */
export function encodeEscPos(lines: ReceiptLine[], o: EscPosOptions): Uint8Array {
  const b: number[] = [];
  b.push(ESC, 0x40); // initialise
  b.push(ESC, 0x74, 0x00); // code page PC437 (plain ASCII is safe on all printers)
  const cols = columnsFor(o.width);
  for (const l of lines) {
    // Centred by the printer itself (ESC a 1) inside its own printable width; the image is never wider than 58 mm.
    if (l.qr) { b.push(ESC, 0x61, 0x01, ...qrRaster(l.qr, o.width), ESC, 0x61, 0x00); continue; }
    b.push(ESC, 0x61, l.align === 'center' ? 1 : l.align === 'right' ? 2 : 0);
    b.push(ESC, 0x45, l.bold ? 1 : 0);
    b.push(GS, 0x21, l.big ? 0x11 : 0x00);
    b.push(...ascii(l.text.slice(0, l.big ? Math.floor(cols / 2) : cols)), LF);
  }
  b.push(GS, 0x21, 0x00, ESC, 0x45, 0x00, ESC, 0x61, 0x00);
  const feed = o.feedLines ?? 4;
  b.push(ESC, 0x64, Math.max(0, Math.min(10, feed)));
  if (o.openDrawer) b.push(ESC, 0x70, 0x00, 0x19, 0xfa);
  if (o.cut) b.push(GS, 0x56, 0x42, 0x00); // feed and partial cut (ignored by printers without a cutter)
  return Uint8Array.from(b);
}

/** Printable dots per line used for images: 384 on 58 mm printers, 512 on 80 mm (fits both 512- and 576-dot models). */
export function rasterWidthDots(width: PaperWidth): number {
  return width === 58 ? 384 : 512;
}
/** Width of the printed QR image: fits every 58 mm and 80 mm printer. */
export const QR_IMAGE_DOTS = 384;

/**
 * Prints a QR code as a raster image (GS v 0). Every ESC/POS thermal printer that can print
 * pictures supports this, unlike the printer's own QR command, which many cheap 58 mm printers lack.
 * The image is centred in the bitmap itself and sent in bands of 24 rows to suit small printer buffers.
 * Squares are made as large as the paper allows (1 mm or more on 58 mm paper for a typical UPI link).
 */
export function qrRaster(text: string, _width: PaperWidth): number[] {
  const m = qrMatrix(text);
  // Always the 58 mm printable width (384 dots), even when the printer is set to 80 mm: a QR cut off at the
  // side can never be scanned, and if the paper width setting is wrong (80 mm chosen for 2-inch paper) the
  // QR must still come out whole. On 80 mm printers it is centred by the printer (ESC a 1).
  const dots = QR_IMAGE_DOTS;
  // As big as that allows: large squares survive ink bleed, curled paper and phone cameras far better.
  // Width budget: the code plus 2 white squares each side (the paper's own unprinted margin adds more).
  // Top and bottom keep the standard 4-square quiet zone.
  const scale = Math.max(2, Math.min(9, Math.floor(dots / (m.length + 4))));
  const quietY = 4;
  const size = (m.length + 2 * quietY) * scale;
  const left = Math.floor((dots - m.length * scale) / 2);
  const bytesPerRow = dots / 8;
  // Thermal dots spread a little (mobile printers especially), which fills in the thin white gaps. So each
  // black square is printed 1 dot smaller on every side that touches a white square ("ink spread" compensation).
  const trim = scale >= 5 ? 1 : 0;
  const on = (x: number, y: number) => x >= 0 && y >= 0 && y < m.length && x < m.length && m[y][x];
  const dark = (px: number, py: number) => {
    if (px < left) return false;
    const x = Math.floor((px - left) / scale);
    const y = Math.floor(py / scale) - quietY;
    if (!on(x, y)) return false;
    const ox = px - left - x * scale;
    const oy = py - (y + quietY) * scale;
    if (ox < trim && !on(x - 1, y)) return false;
    if (ox >= scale - trim && !on(x + 1, y)) return false;
    if (oy < trim && !on(x, y - 1)) return false;
    if (oy >= scale - trim && !on(x, y + 1)) return false;
    return true;
  };
  const out: number[] = [];
  for (let band = 0; band < size; band += 24) {
    const h = Math.min(24, size - band);
    out.push(GS, 0x76, 0x30, 0x00, bytesPerRow & 0xff, bytesPerRow >> 8, h & 0xff, h >> 8);
    for (let y = band; y < band + h; y++) {
      for (let bx = 0; bx < bytesPerRow; bx++) {
        let v = 0;
        for (let bit = 0; bit < 8; bit++) if (dark(bx * 8 + bit, y)) v |= 0x80 >> bit;
        out.push(v);
      }
    }
  }
  out.push(LF);
  return out;
}

export function testPageLines(width: PaperWidth, printerName: string): ReceiptLine[] {
  const cols = columnsFor(width);
  return [
    { text: 'ShopPOS', align: 'center', bold: true, big: true },
    { text: 'PRINTER TEST', align: 'center', bold: true },
    { text: '-'.repeat(cols) },
    { text: toPrintable(`Printer: ${printerName}`).slice(0, cols) },
    { text: `Paper: ${width}mm (${cols} characters per line)` .slice(0, cols)},
    { text: '0123456789'.repeat(5).slice(0, cols) },
    { text: lr('Left', 'Right', cols) },
    { text: 'Centered text', align: 'center' },
    { text: 'Bold text', bold: true },
    { text: 'PAPER WIDTH CHECK:', align: 'center', bold: true },
    { text: lr('|<', '>|', cols) },
    { text: '|<  and  >|  must be on', align: 'center' },
    { text: 'ONE line. If not, change the', align: 'center' },
    { text: `paper width (now ${width} mm).`, align: 'center' },
    { text: '-'.repeat(cols) },
    { text: 'QR code test (UPI bills):', align: 'center' },
    { text: '', qr: 'ShopPOS printer test - QR code OK' },
    { text: 'Scan it with a phone camera.', align: 'center' },
    { text: 'If it reads "QR code OK",', align: 'center' },
    { text: 'UPI QR bills will work.', align: 'center' },
    { text: '-'.repeat(cols) },
    { text: new Date().toLocaleString('en-IN').slice(0, cols), align: 'center' },
  ];
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** HTML version of the receipt for printers installed in Windows (driver-based printing). */
export function receiptToHtml(lines: ReceiptLine[], width: PaperWidth): string {
  const mm = width === 58 ? 48 : 72; // printable width
  const body = lines
    .map((l) => {
      if (l.qr) return `<div class="qr">${qrSvg(l.qr)}</div>`;
      const style = [`text-align:${l.align ?? 'left'}`, l.bold ? 'font-weight:700' : '', l.big ? 'font-size:1.6em' : ''].filter(Boolean).join(';');
      return `<div style="${style}">${escapeHtml(l.text).replace(/ /g, '&nbsp;') || '&nbsp;'}</div>`;
    })
    .join('');
  return `<!doctype html><html><head><meta charset="utf-8"><style>
@page { size: ${width}mm auto; margin: 0; }
html,body{margin:0;padding:0;}
body{width:${mm}mm;padding:2mm ${(width - mm) / 2}mm;font-family:'Courier New',Courier,monospace;font-size:${((mm / (columnsFor(width) * 0.6)) * 72 / 25.4 * 0.98).toFixed(2)}pt;line-height:1.25;color:#000;}
div{white-space:pre;overflow:hidden;}
.qr{text-align:center;padding:1mm 0;}
.qr svg{width:${width === 58 ? 36 : 46}mm;height:${width === 58 ? 36 : 46}mm;}
</style></head><body>${body}</body></html>`;
}
