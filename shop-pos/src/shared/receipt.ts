// Receipt layout for thermal printers. One layout feeds three outputs:
//  - ESC/POS bytes for Bluetooth / serial printers
//  - plain text preview
//  - HTML for printers installed in Windows with a driver
import { formatAmount, formatQty, formatRate } from './money';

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
  duplicate?: boolean;
  refunded?: number;
}

export interface ReceiptLine {
  text: string;
  align?: 'left' | 'center' | 'right';
  bold?: boolean;
  big?: boolean; // double width + height (halves usable columns)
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
  add(r.invoiceType === 'tax_invoice' ? 'TAX INVOICE' : 'RECEIPT', { align: 'center', bold: true });
  if (r.duplicate) add('** DUPLICATE COPY **', { align: 'center', bold: true });
  add(lr(`Bill: ${r.billNo}`, '', cols).trimEnd());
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
  if (r.cgst + r.sgst + r.igst > 0) {
    add(lr('Taxable value', formatAmount(r.taxableTotal), cols));
    if (r.cgst) add(lr('CGST', formatAmount(r.cgst), cols));
    if (r.sgst) add(lr('SGST', formatAmount(r.sgst), cols));
    if (r.igst) add(lr('IGST', formatAmount(r.igst), cols));
  }
  if (r.roundOff !== 0) add(lr('Round off', (r.roundOff > 0 ? '+' : '') + formatAmount(r.roundOff), cols));
  add(lr('TOTAL', 'Rs.' + formatAmount(r.total), Math.floor(cols / 2)), { bold: true, big: true });
  add(rule);
  for (const p of r.payments) add(lr(`Paid by ${p.name}`, formatAmount(p.amount), cols));
  add(lr('Amount received', formatAmount(r.amountReceived), cols));
  add(lr('Change returned', formatAmount(r.change), cols), { bold: true });
  if (r.refunded && r.refunded > 0) add(lr('Refunded', '-' + formatAmount(r.refunded), cols), { bold: true });
  add(rule);
  for (const part of (r.shop.footer || '').split(/\n/)) for (const l of wrap(t(part), cols)) if (l) add(l, { align: 'center' });
  return out;
}

export function receiptToText(lines: ReceiptLine[], width: PaperWidth): string {
  const cols = columnsFor(width);
  return lines
    .map((l) => {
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
    { text: 'If every line above fits', align: 'center' },
    { text: 'the width is correct.', align: 'center' },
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
      const style = [`text-align:${l.align ?? 'left'}`, l.bold ? 'font-weight:700' : '', l.big ? 'font-size:1.6em' : ''].filter(Boolean).join(';');
      return `<div style="${style}">${escapeHtml(l.text).replace(/ /g, '&nbsp;') || '&nbsp;'}</div>`;
    })
    .join('');
  return `<!doctype html><html><head><meta charset="utf-8"><style>
@page { size: ${width}mm auto; margin: 0; }
html,body{margin:0;padding:0;}
body{width:${mm}mm;padding:2mm ${(width - mm) / 2}mm;font-family:'Courier New',monospace;font-size:${width === 58 ? 8.4 : 8.6}pt;line-height:1.25;color:#000;}
div{white-space:pre;overflow:hidden;}
</style></head><body>${body}</body></html>`;
}
