// Importing the shop's existing stock from a spreadsheet (Excel, CSV, or rows pasted from Excel).
// Step 1 (check): every row is validated and matched to existing products; nothing is saved.
// Only the product name is required: products can come in without a selling price or stock (for example a
// product list made before prices are decided). They are created with price 0 = "price not set", which billing
// refuses until the owner fills it in (Inventory → Fill in prices & stock).
// Step 2 (import): only allowed when no row has a problem; everything is saved in one transaction,
// with a stock movement per product (opening stock / adjustment), so stock history stays complete.
import { nowIso, type Db, type Row } from './db';
import { ApiError } from './http';
import { audit } from './security';
import { moveStock } from './services';
import { readStockSheet, type StockRow } from '../shared/stockImport';

export type ExistingMode = 'add' | 'set';

export interface ImportResultRow {
  line: number;
  name: string;
  sku: string;
  action: 'create' | 'add' | 'set' | 'unchanged' | 'skip' | 'error';
  currentMilli: number | null;
  newMilli: number | null;
  message: string;
  /** A new product created without a selling price: it cannot be billed until the price is set. */
  noPrice?: boolean;
}

export interface ImportResult {
  ok: boolean;
  applied: boolean;
  rows: ImportResultRow[];
  counts: { create: number; add: number; set: number; unchanged: number; skip: number; error: number };
  /** New products that will have no selling price yet. */
  noPrice: number;
  ignoredHeadings: string[];
  error?: string;
}

const MAX_ROWS = 5000;

export function importStock(db: Db, user: { id: number }, ip: string, cells: string[][], opts: { existing: ExistingMode; apply: boolean }): ImportResult {
  const sheet = readStockSheet(cells);
  const counts = { create: 0, add: 0, set: 0, unchanged: 0, skip: 0, error: 0 };
  const noPrice = 0;
  if (sheet.error) return { ok: false, applied: false, rows: [], counts, noPrice, ignoredHeadings: sheet.ignoredHeadings, error: sheet.error };
  if (sheet.rows.length === 0) return { ok: false, applied: false, rows: [], counts, noPrice, ignoredHeadings: sheet.ignoredHeadings, error: 'There are no product rows under the headings.' };
  if (sheet.rows.length > MAX_ROWS) return { ok: false, applied: false, rows: [], counts, noPrice, ignoredHeadings: sheet.ignoredHeadings, error: `At most ${MAX_ROWS} products can be imported at once. Split the file.` };

  const plan: { r: StockRow; res: ImportResultRow; product: Row | null }[] = [];
  const seen = new Map<number | string, number>(); // product id or new key -> line
  const newSkus = new Set<string>();
  const newBarcodes = new Set<string>();

  for (const r of sheet.rows) {
    const res: ImportResultRow = { line: r.line, name: r.name, sku: r.sku, action: 'error', currentMilli: null, newMilli: null, message: '' };
    plan.push({ r, res, product: null });
    if (r.example) { res.action = 'skip'; res.message = 'Example row from the template (not imported)'; continue; }
    const errs = [...r.errors];
    // Match an existing product: SKU first, then barcode, then exact name.
    let p: Row | undefined;
    if (r.sku) p = db.get('SELECT * FROM products WHERE sku = ? COLLATE NOCASE AND deleted_at IS NULL', r.sku);
    if (!p && r.barcode) p = db.get('SELECT * FROM products WHERE barcode = ? AND deleted_at IS NULL', r.barcode);
    if (!p && !r.sku && r.name) {
      const byName = db.all('SELECT * FROM products WHERE name = ? COLLATE NOCASE AND deleted_at IS NULL', r.name);
      if (byName.length > 1) errs.push('More than one product has this name; add the SKU column to say which one');
      else p = byName[0];
    }
    if (p) {
      const key = p.id as number;
      if (seen.has(key)) errs.push(`Same product as row ${seen.get(key)}`);
      else seen.set(key, r.line);
      if (r.barcode && p.barcode && r.barcode !== p.barcode) errs.push(`Barcode differs from the saved product (${p.barcode})`);
      if (!p.track_stock) errs.push('Stock tracking is off for this product (turn it on in Edit first)');
      res.sku = p.sku;
      res.currentMilli = p.stock_milli;
      if (errs.length === 0 && r.stockMilli === null) {
        res.action = 'unchanged';
        res.message = 'Already in ShopPOS (no stock given, nothing changed)';
      } else if (errs.length === 0 && r.stockMilli !== null) {
        const target = opts.existing === 'add' ? p.stock_milli + r.stockMilli : r.stockMilli;
        res.newMilli = target;
        res.action = target === p.stock_milli ? 'unchanged' : opts.existing;
        res.message = res.action === 'unchanged' ? 'Already has this stock' : opts.existing === 'add' ? 'Existing product: stock added (prices not changed)' : 'Existing product: stock replaced with the counted quantity (prices not changed)';
      }
    } else {
      const nameKey = 'name:' + r.name.toLowerCase();
      if (seen.has(nameKey)) errs.push(`Same product name as row ${seen.get(nameKey)}`);
      else seen.set(nameKey, r.line);
      if (r.sku) {
        if (newSkus.has(r.sku.toLowerCase())) errs.push('SKU used twice in the file');
        newSkus.add(r.sku.toLowerCase());
      }
      if (r.barcode) {
        if (newBarcodes.has(r.barcode)) errs.push('Barcode used twice in the file');
        newBarcodes.add(r.barcode);
      }
      res.currentMilli = null;
      res.newMilli = r.stockMilli ?? 0;
      if (errs.length === 0) {
        res.action = 'create';
        const missing = [r.sellingPrice === null ? 'selling price' : '', r.stockMilli === null ? 'stock' : ''].filter(Boolean);
        res.message = missing.length ? `New product (${missing.join(' and ')} not given yet, fill in later)` : 'New product';
        if (r.sellingPrice === null) res.noPrice = true;
      }
    }
    plan[plan.length - 1].product = p ?? null;
    if (errs.length) { res.action = 'error'; res.message = errs.join('; '); }
  }
  for (const { res } of plan) counts[res.action]++;
  const ok = counts.error === 0 && counts.create + counts.add + counts.set + counts.unchanged > 0;
  const base = { ok, rows: plan.map((x) => x.res), counts, noPrice: plan.filter((x) => x.res.noPrice).length, ignoredHeadings: sheet.ignoredHeadings };
  if (!opts.apply) return { ...base, applied: false };
  if (!ok) throw new ApiError(400, counts.error ? `Fix the ${counts.error} row(s) with problems first; nothing was imported.` : 'Nothing to import');

  db.tx(() => {
    const now = nowIso();
    const catId = (name: string): number | null => {
      if (!name) return null;
      const c = db.get('SELECT id FROM categories WHERE name = ? COLLATE NOCASE', name);
      return c ? c.id : db.run('INSERT INTO categories(name) VALUES (?)', name).lastInsertRowid;
    };
    const nextSku = () => {
      for (let n = (db.get<{ n: number }>('SELECT COUNT(*) n FROM products')!.n) + 1; ; n++) {
        const sku = 'P' + String(n).padStart(5, '0');
        if (!newSkus.has(sku.toLowerCase()) && !db.get('SELECT 1 x FROM products WHERE sku = ? COLLATE NOCASE', sku)) return sku;
      }
    };
    for (const { r, res, product } of plan) {
      if (res.action === 'create') {
        const sku = r.sku || nextSku();
        const id = db.run(
          `INSERT INTO products(sku, barcode, name, category_id, supplier_id, hsn, unit, purchase_price, selling_price, tax_rate_bp, price_includes_tax, track_stock, low_stock_milli, active, stock_milli, created_at, updated_at)
           VALUES (?,?,?,?,NULL,?,?,?,?,?,?,1,?,1,0,?,?)`,
          sku, r.barcode || null, r.name, catId(r.category), r.hsn, r.unit || 'pcs', r.purchasePrice ?? 0, r.sellingPrice ?? 0, r.taxRateBp ?? 0,
          r.priceIncludesTax === false ? 0 : 1, r.lowStockMilli ?? 0, now, now,
        ).lastInsertRowid;
        res.sku = sku;
        if ((r.stockMilli ?? 0) > 0) moveStock(db, user.id, id, 'opening', r.stockMilli!, 'import', null, 'Opening stock (imported)');
      } else if ((res.action === 'add' || res.action === 'set') && product) {
        moveStock(db, user.id, product.id, 'adjustment', res.newMilli! - product.stock_milli, 'import', null,
          res.action === 'add' ? 'Stock added (import)' : 'Stock count (import)');
      }
    }
    audit(db, { userId: user.id, ip, action: 'stock.import', entity: 'product', details: { ...counts, noPrice: base.noPrice, existing: opts.existing }, severity: counts.set ? 'warning' : 'info' });
  });
  return { ...base, applied: true };
}
