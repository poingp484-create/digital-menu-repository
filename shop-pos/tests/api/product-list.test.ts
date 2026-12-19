// Importing a product list without prices (names + SKUs only), then filling in prices and stock in the app.
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCashier, key, posLogin, setupShop, startTestServer, type Client } from '../helpers';
import type { ShopServer } from '../../src/server/server';

let srv: ShopServer & { dataDir: string };
let owner: Client;
let cashier: Client;

const LIST = 'SKU\tProduct name\tCost price\tSelling price\tStock\n01\tPaper plate 10 inch\t\t\t\n02\t7" plain bagasse\t\t\t\n03\tGo soft tissue – 1 goni (25 packets)\t\t\t\n';
const id = (sku: string) => srv.db.get<{ id: number }>('SELECT id FROM products WHERE sku = ?', sku)!.id;
const sale = (productId: number, amount: number) => cashier.call('POST', '/api/pos/sales', {
  idempotencyKey: key(), mode: 'itemized', items: [{ productId, qtyMilli: 1000 }], payments: [{ method: 'cash', amount }],
});

beforeAll(async () => {
  srv = await startTestServer();
  owner = await setupShop(srv.url);
  await createCashier(owner, 'E001', '4826', ['pos.itemized', 'pos.drawer_open', 'pos.stock_view']);
  cashier = await posLogin(srv.url, 'E001', '4826');
  await cashier.call('POST', '/api/pos/drawer/open', { openingCash: 100000 });
});
afterAll(async () => srv.close());

describe('a product list without prices', () => {
  it('imports: every product created with its SKU, no price and no stock', async () => {
    const c = await owner.call('POST', '/api/admin/products/import', { text: LIST, existing: 'add' });
    expect(c.status).toBe(200);
    expect(c.data).toMatchObject({ ok: true, noPrice: 3, counts: { create: 3, error: 0 } });
    expect(c.data.rows[0].message).toMatch(/selling price and stock not given/);
    const a = await owner.call('POST', '/api/admin/products/import', { text: LIST, existing: 'add', apply: true });
    expect(a.status).toBe(200);
    const rows = srv.db.all('SELECT sku, name, selling_price, purchase_price, stock_milli, active, track_stock FROM products ORDER BY sku');
    expect(rows).toEqual([
      { sku: '01', name: 'Paper plate 10 inch', selling_price: 0, purchase_price: 0, stock_milli: 0, active: 1, track_stock: 1 },
      { sku: '02', name: '7" plain bagasse', selling_price: 0, purchase_price: 0, stock_milli: 0, active: 1, track_stock: 1 },
      { sku: '03', name: 'Go soft tissue – 1 goni (25 packets)', selling_price: 0, purchase_price: 0, stock_milli: 0, active: 1, track_stock: 1 },
    ]);
  });

  it('importing the same list again changes nothing', async () => {
    const c = await owner.call('POST', '/api/admin/products/import', { text: LIST, existing: 'add', apply: true });
    expect(c.status).toBe(200);
    expect(c.data.counts).toMatchObject({ create: 0, unchanged: 3, error: 0 });
    expect(srv.db.get<{ n: number }>('SELECT COUNT(*) n FROM products')!.n).toBe(3);
  });

  it('a product without a price cannot be billed (not even by the owner at 0)', async () => {
    const r = await sale(id('01'), 0);
    expect(r.status).toBe(400);
    expect(r.data.error).toMatch(/no selling price yet/);
    expect(srv.db.get<{ n: number }>('SELECT COUNT(*) n FROM sales')!.n).toBe(0);
  });

  it('a cashier cannot fill in prices', async () => {
    expect((await cashier.call('POST', `/api/admin/products/${id('01')}/fill`, { sellingPrice: 100 })).status).toBe(403);
  });

  it('fill in: cost, selling price and stock saved; first stock is opening stock, later changes are adjustments', async () => {
    const r = await owner.call('POST', `/api/admin/products/${id('01')}/fill`, { purchasePrice: 4500, sellingPrice: 6000, stockMilli: 40000 });
    expect(r.status).toBe(200);
    expect(r.data.product).toMatchObject({ purchase_price: 4500, selling_price: 6000, stock_milli: 40000 });
    expect(srv.db.all('SELECT type, qty_milli, balance_after FROM stock_movements WHERE product_id = ?', id('01'))).toEqual([{ type: 'opening', qty_milli: 40000, balance_after: 40000 }]);
    // only the selling price; cost and stock untouched
    expect((await owner.call('POST', `/api/admin/products/${id('02')}/fill`, { sellingPrice: 250 })).status).toBe(200);
    expect(srv.db.get('SELECT purchase_price, selling_price, stock_milli FROM products WHERE sku = ?', '02')).toEqual({ purchase_price: 0, selling_price: 250, stock_milli: 0 });
    // later stock count → adjustment
    expect((await owner.call('POST', `/api/admin/products/${id('01')}/fill`, { stockMilli: 38000 })).status).toBe(200);
    expect(srv.db.all('SELECT type, qty_milli FROM stock_movements WHERE product_id = ? ORDER BY id', id('01'))).toEqual([{ type: 'opening', qty_milli: 40000 }, { type: 'adjustment', qty_milli: -2000 }]);
    // audit
    expect(srv.db.all("SELECT action FROM audit_log WHERE action IN ('product.update','stock.adjust') ORDER BY id").map((x: any) => x.action))
      .toEqual(['product.update', 'stock.adjust', 'product.update', 'stock.adjust']);
  });

  it('refuses a zero selling price, a bad stock value, an empty request and deleted products', async () => {
    expect((await owner.call('POST', `/api/admin/products/${id('03')}/fill`, { sellingPrice: 0 })).status).toBe(400);
    expect((await owner.call('POST', `/api/admin/products/${id('03')}/fill`, { stockMilli: -5 })).status).toBe(400);
    expect((await owner.call('POST', `/api/admin/products/${id('03')}/fill`, {})).status).toBe(400);
    const p3 = id('03');
    await owner.call('POST', `/api/admin/products/${p3}/delete`);
    expect((await owner.call('POST', `/api/admin/products/${p3}/fill`, { sellingPrice: 100 })).status).toBe(409);
    expect(srv.db.get('SELECT selling_price FROM products WHERE id = ?', p3)).toEqual({ selling_price: 0 });
  });

  it('once priced, the product is billed normally and stock goes down', async () => {
    const r = await sale(id('01'), 6000);
    expect(r.status).toBe(200);
    expect(r.data.sale.total).toBe(6000);
    expect(srv.db.get('SELECT stock_milli FROM products WHERE sku = ?', '01')).toEqual({ stock_milli: 37000 });
  });
});

describe('an Excel product list split over several sheets, with same-name products at different prices', () => {
  const file = () => ({ fileName: 'multi-sheet-list.xlsx', fileBase64: fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'multi-sheet-list.xlsx')).toString('base64'), existing: 'add' });

  it('reads every sheet (not just the first), says which sheet and row, and skips a sheet without product headings', async () => {
    const c = await owner.call('POST', '/api/admin/products/import', file());
    expect(c.status).toBe(200);
    expect(c.data).toMatchObject({ ok: true, counts: { create: 6, error: 0 }, noPrice: 1 });
    expect(c.data.rows.map((r: any) => `${r.where}|${r.sku}`)).toEqual([
      'Page 1, row 2|901', 'Page 1, row 3|902', 'Page 1, row 4|903', 'Page 2, row 2|904', 'Page 2, row 3|905', 'Page 3, row 2|906',
    ]);
    expect(c.data.skippedSheets).toHaveLength(1);
    expect(c.data.skippedSheets[0]).toMatch(/^Notes: /);
    expect(c.data.ignoredHeadings).toEqual([]); // "Stock amount" and "SKU code" are understood
    expect(c.data.rows[1].message).toMatch(/same name as SKU 901, kept as a separate product/);
  });

  it('imports them: same name, own SKU and price each; "Stock amount" and cost are used', async () => {
    const a = await owner.call('POST', '/api/admin/products/import', { ...file(), apply: true });
    expect(a.status).toBe(200);
    const rows = srv.db.all("SELECT sku, name, selling_price, purchase_price, stock_milli FROM products WHERE sku BETWEEN '901' AND '906' ORDER BY sku");
    expect(rows).toEqual([
      { sku: '901', name: 'Birthday cap', selling_price: 3000, purchase_price: 0, stock_milli: 0 },
      { sku: '902', name: 'Birthday cap', selling_price: 4000, purchase_price: 0, stock_milli: 5000 },
      { sku: '903', name: 'Number candle 1', selling_price: 2500, purchase_price: 0, stock_milli: 0 },
      { sku: '904', name: 'Beco Handwash', selling_price: 0, purchase_price: 0, stock_milli: 0 },
      { sku: '905', name: 'Welcome baby', selling_price: 6000, purchase_price: 1250, stock_milli: 3000 },
      { sku: '906', name: 'Welcome baby', selling_price: 8000, purchase_price: 0, stock_milli: 0 },
    ]);
    // billing search lists same-name products by price, each with its own SKU
    const s = (await cashier.call('GET', '/api/pos/products?q=Birthday%20cap')).data;
    expect(s.map((p: any) => [p.sku, p.selling_price])).toEqual([['901', 3000], ['902', 4000]]);
  });

  it('same name WITHOUT SKUs is still a problem (they could not be told apart)', async () => {
    const c = await owner.call('POST', '/api/admin/products/import', { text: 'Product name,Selling price\nParty hat,30\nParty hat,40\n', existing: 'add' });
    expect(c.data.ok).toBe(false);
    expect(c.data.rows[1].message).toMatch(/Same product name as row 2; give each its own SKU/);
  });
});
