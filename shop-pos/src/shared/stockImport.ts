// Reading a stock list (products with the quantity in the shop now) from a spreadsheet.
// The same rules are used to check the file and to import it, so what the owner sees in the
// preview is exactly what is saved.
import { parseQty, parseRupees } from './money';

export type ImportField =
  | 'name' | 'sku' | 'barcode' | 'category' | 'unit' | 'sellingPrice' | 'purchasePrice'
  | 'gst' | 'hsn' | 'includesGst' | 'stock' | 'lowStock';

/** Column headings ShopPOS recognises (lower case, without punctuation). The first name is the template heading. */
export const FIELD_HEADINGS: Record<ImportField, string[]> = {
  name: ['product name', 'name', 'product', 'item', 'item name', 'description', 'particulars'],
  sku: ['sku', 'code', 'item code', 'product code', 'sku code'],
  barcode: ['barcode', 'bar code', 'ean', 'upc'],
  category: ['category', 'group', 'department'],
  unit: ['unit', 'uom', 'units'],
  sellingPrice: ['selling price', 'price', 'sale price', 'mrp', 'rate', 'selling rate', 'sp', 'selling price rs', 'price rs', 'mrp rs'],
  purchasePrice: ['purchase price', 'cost', 'cost price', 'buying price', 'purchase rate', 'cp', 'cost price rs', 'purchase price rs'],
  gst: ['gst', 'gst rate', 'tax', 'tax rate', 'gst percent'],
  hsn: ['hsn', 'hsn code', 'hsn sac', 'sac'],
  includesGst: ['price includes gst', 'includes gst', 'inclusive of gst', 'incl gst', 'tax inclusive'],
  stock: ['stock', 'quantity', 'qty', 'current stock', 'opening stock', 'closing stock', 'stock qty', 'quantity in stock', 'in stock', 'stock amount', 'stock quantity', 'available stock', 'qty in stock', 'stock in hand', 'available qty'],
  lowStock: ['low stock alert', 'low stock', 'reorder level', 'min stock', 'minimum stock', 'reorder qty'],
};

export const TEMPLATE_FIELDS: ImportField[] = ['name', 'sku', 'barcode', 'category', 'unit', 'sellingPrice', 'purchasePrice', 'gst', 'hsn', 'includesGst', 'stock', 'lowStock'];
export const TEMPLATE_HEADINGS: Record<ImportField, string> = {
  name: 'Product name', sku: 'SKU', barcode: 'Barcode', category: 'Category', unit: 'Unit', sellingPrice: 'Selling price',
  purchasePrice: 'Purchase price', gst: 'GST %', hsn: 'HSN', includesGst: 'Price includes GST', stock: 'Stock', lowStock: 'Low stock alert',
};
export const EXAMPLE_PREFIX = 'example:';

export function normHeading(h: string): string {
  return h.toLowerCase().replace(/\(.*?\)/g, ' ').replace(/%/g, ' percent ').replace(/[^a-z0-9]+/g, ' ').trim()
    .replace(/ percent$/, '');
}

function fieldFor(heading: string): ImportField | null {
  const h = normHeading(heading);
  if (!h) return null;
  for (const [f, names] of Object.entries(FIELD_HEADINGS) as [ImportField, string[]][]) {
    if (names.includes(h)) return f;
  }
  return null;
}

/** Splits CSV / tab-separated text (as copied from Excel) into rows of cells. Handles quoted cells. */
export function parseDelimited(text: string): string[][] {
  const t = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  // Look at the first lines (a title row may sit above the headings): tabs mean "copied from Excel".
  const head = t.split('\n').filter((l) => l.trim()).slice(0, 20).join('\n');
  const count = (c: string) => head.split(c).length - 1;
  const delim = count('\t') > 0 ? '\t' : count(';') > count(',') ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (quoted) {
      if (ch === '"' && t[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

export interface StockRow {
  line: number; // row number in the file (1-based), for messages
  name: string;
  sku: string;
  barcode: string;
  category: string;
  unit: string;
  sellingPrice: number | null; // paise; null = not given (a new product is then created without a price)
  purchasePrice: number | null;
  taxRateBp: number | null;
  hsn: string;
  priceIncludesTax: boolean | null;
  stockMilli: number | null; // null = not given
  lowStockMilli: number | null;
  errors: string[];
  example: boolean;
}

export interface ParsedSheet {
  rows: StockRow[];
  columns: ImportField[]; // recognised columns, in file order
  ignoredHeadings: string[];
  error?: string;
}

const YES = ['yes', 'y', 'true', '1', 'inclusive', 'incl', 'included'];
const NO = ['no', 'n', 'false', '0', 'exclusive', 'excl', 'extra', 'excluded'];

/**
 * Finds the heading row (the first row with at least two recognised headings, so title rows above it
 * are fine), then reads every product row below it.
 */
export function readStockSheet(cells: string[][]): ParsedSheet {
  let headerIdx = -1;
  let map: (ImportField | null)[] = [];
  for (let i = 0; i < Math.min(cells.length, 30); i++) {
    const m = cells[i].map((h) => fieldFor(String(h ?? '')));
    if (m.filter(Boolean).length >= 2) { headerIdx = i; map = m; break; }
  }
  if (headerIdx < 0) return { rows: [], columns: [], ignoredHeadings: [], error: 'No heading row found. The first row should have column names such as "Product name" and "Stock".' };
  const columns = map.filter((f): f is ImportField => !!f);
  if (!columns.includes('name')) return { rows: [], columns, ignoredHeadings: [], error: 'A "Product name" column is needed.' };
  const dup = columns.find((c, i) => columns.indexOf(c) !== i);
  if (dup) return { rows: [], columns, ignoredHeadings: [], error: `Two columns mean the same thing (${TEMPLATE_HEADINGS[dup]}). Keep only one.` };
  const ignoredHeadings = cells[headerIdx].filter((h, i) => !map[i] && String(h ?? '').trim()).map(String);

  const rows: StockRow[] = [];
  for (let i = headerIdx + 1; i < cells.length; i++) {
    const get = (f: ImportField) => {
      const idx = map.indexOf(f);
      return idx < 0 ? '' : String(cells[i][idx] ?? '').trim();
    };
    if (cells[i].every((c) => !String(c ?? '').trim())) continue; // blank line
    const errors: string[] = [];
    const name = get('name').replace(/\s+/g, ' ');
    const example = name.toLowerCase().startsWith(EXAMPLE_PREFIX);
    if (!name) errors.push('Product name is empty');
    else if (name.length > 120) errors.push('Product name is longer than 120 characters');

    const money = (f: ImportField, label: string): number | null => {
      const v = get(f);
      if (!v) return null;
      const p = parseRupees(v);
      if (p === null || p < 0) { errors.push(`${label} "${v}" is not an amount`); return null; }
      return p;
    };
    const qty = (f: ImportField, label: string): number | null => {
      const v = get(f).replace(/,/g, '');
      if (!v) return null;
      const n = parseQty(v);
      if (n === null) { errors.push(`${label} "${get(f)}" is not a quantity (use numbers like 12 or 2.5; no minus)`); return null; }
      return n;
    };
    let taxRateBp: number | null = null;
    const g = get('gst').replace('%', '').trim();
    if (g) {
      const n = Number(g);
      // Excel may store 18% as 0.18
      const pct = n > 0 && n < 1 ? n * 100 : n;
      if (!Number.isFinite(pct) || pct < 0 || pct > 100) errors.push(`GST "${get('gst')}" is not a percentage`);
      else taxRateBp = Math.round(pct * 100);
    }
    let priceIncludesTax: boolean | null = null;
    const inc = get('includesGst').toLowerCase();
    if (inc) {
      if (YES.includes(inc)) priceIncludesTax = true;
      else if (NO.includes(inc)) priceIncludesTax = false;
      else errors.push(`"Price includes GST" should be Yes or No, not "${get('includesGst')}"`);
    }
    // Blank stock (or no Stock column): a new product starts with 0; an existing product's stock is left as it is.
    const stockMilli = qty('stock', 'Stock');
    rows.push({
      line: i + 1, name, sku: get('sku').slice(0, 40), barcode: get('barcode').slice(0, 60), category: get('category').slice(0, 60),
      unit: get('unit').slice(0, 10), sellingPrice: money('sellingPrice', 'Selling price'), purchasePrice: money('purchasePrice', 'Purchase price'),
      taxRateBp, hsn: get('hsn').slice(0, 10), priceIncludesTax, stockMilli, lowStockMilli: qty('lowStock', 'Low stock alert'), errors, example,
    });
  }
  return { rows, columns, ignoredHeadings };
}
