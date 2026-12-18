import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCashier, key, posLogin, setupShop, startTestServer, type Client } from '../helpers';
import type { ShopServer } from '../../src/server/server';
import { calcBill, spreadBillDiscount } from '../../src/shared/billing';

let srv: ShopServer & { dataDir: string };
let owner: Client;
let cashier: Client;   // may give discounts
let noDisc: Client;    // may not

beforeAll(async () => {
  srv = await startTestServer();
  owner = await setupShop(srv.url);
  // GST-registered shop, so the GST part of discounted bills is checked too
  const shop = (await owner.call('GET', '/api/admin/settings')).data.shop;
  expect((await owner.call('PUT', '/api/admin/settings/shop', { ...shop, gstRegistered: true, gstin: '29ABCDE1234F1Z5' })).status).toBe(200);
  await createCashier(owner, 'E001', '4826', ['pos.itemized', 'pos.discount', 'pos.drawer_open']);
  await createCashier(owner, 'E002', '6153', ['pos.itemized']);
  cashier = await posLogin(srv.url, 'E001', '4826');
  expect((await cashier.call('POST', '/api/pos/drawer/open', { openingCash: 1000000 })).status).toBe(200);
  noDisc = await posLogin(srv.url, 'E002', '6153');
});
afterAll(async () => srv.close());

const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

describe('discounts are saved and add up in the tally', () => {
  it('quick bill ₹1,550 with ₹50 discount: customer pays ₹1,500, cash change worked out on ₹1,500', async () => {
    const r = await cashier.call('POST', '/api/pos/sales', { idempotencyKey: key(), mode: 'quick', amount: 155000, billDiscount: 5000, payments: [{ method: 'cash', amount: 150000, tendered: 200000 }] });
    expect(r.status).toBe(200);
    expect(r.data.sale.subtotal).toBe(155000);
    expect(r.data.sale.discount_total).toBe(5000);
    expect(r.data.sale.total).toBe(150000);
    expect(r.data.sale.change_returned).toBe(50000);
    expect(r.data.receipt.discountTotal).toBe(5000);
  });
  it('paying the undiscounted amount by card is refused (payment must match the discounted total)', async () => {
    const r = await cashier.call('POST', '/api/pos/sales', { idempotencyKey: key(), mode: 'quick', amount: 10000, billDiscount: 1000, payments: [{ method: 'card', amount: 10000 }] });
    expect(r.status).toBe(400);
  });
  it('a cashier without discount permission is refused; the owner limit applies', async () => {
    expect((await noDisc.call('POST', '/api/pos/sales', { idempotencyKey: key(), mode: 'quick', amount: 10000, billDiscount: 100, payments: [{ method: 'upi', amount: 9900 }] })).status).toBe(403);
    // default cashier limit 20%
    const over = await cashier.call('POST', '/api/pos/sales', { idempotencyKey: key(), mode: 'quick', amount: 10000, billDiscount: 2500, payments: [{ method: 'upi', amount: 7500 }] });
    expect(over.status).toBe(403);
    expect(over.data.error).toMatch(/20%/);
    expect((await cashier.call('POST', '/api/pos/sales', { idempotencyKey: key(), mode: 'quick', amount: 10000, billDiscount: 10000, payments: [{ method: 'upi', amount: 1 }] })).status).toBe(400);
  });
  it('itemised bill with a bill discount: server total equals the screen calculation, GST on reduced value', async () => {
    const p = await owner.call('POST', '/api/admin/products', { sku: 'OIL1', name: 'Oil 1L', sellingPrice: 18000, taxRateBp: 500, priceIncludesTax: true, openingStockMilli: 50000 });
    const items = [{ productId: p.data.id, qtyMilli: 2000 }, { name: 'Loose item', unitPrice: 9950, qtyMilli: 1000, taxRateBp: 0, priceIncludesTax: true }];
    const screen = calcBill(spreadBillDiscount([
      { name: 'Oil 1L', unitPrice: 18000, qtyMilli: 2000, discount: 0, taxRateBp: 500, priceIncludesTax: true },
      { name: 'Loose item', unitPrice: 9950, qtyMilli: 1000, discount: 0, taxRateBp: 0, priceIncludesTax: true },
    ], 4595, false), { interstate: false, roundToRupee: true });
    const pre = await cashier.call('POST', '/api/pos/upi-bill', { mode: 'itemized', items, billDiscount: 4595 });
    // UPI is not set up in this shop, so the QR bill is refused — the sale itself is what matters here
    expect(pre.status).toBe(400);
    const r = await cashier.call('POST', '/api/pos/sales', { idempotencyKey: key(), mode: 'itemized', items, billDiscount: 4595, payments: [{ method: 'upi', amount: screen.total }] });
    expect(r.status).toBe(200);
    expect(r.data.sale.total).toBe(screen.total);
    expect(r.data.sale.discount_total).toBe(screen.discountTotal);
    expect(r.data.sale.cgst + r.data.sale.sgst).toBe(screen.cgst + screen.sgst);
    expect(screen.cgst + screen.sgst).toBeGreaterThan(0);
  });
  it('dashboard and sales report show the discounts given; collections equal what customers paid', async () => {
    const d = (await owner.call('GET', `/api/admin/dashboard?from=${today()}&to=${today()}`)).data;
    const sales = srv.db.get<{ g: number; dsc: number }>('SELECT SUM(total) g, SUM(discount_total) dsc FROM sales')!;
    const pays = srv.db.get<{ p: number }>('SELECT SUM(amount) p FROM sale_payments')!;
    expect(d.current.discounts).toBe(sales.dsc);
    expect(d.current.discounts).toBeGreaterThanOrEqual(5000 + 4595);
    expect(d.current.grossSales).toBe(sales.g);
    expect(pays.p).toBe(sales.g); // the tally: money collected = bill totals after discount
    expect(d.current.cash + d.current.upi + d.current.card + (d.current.other ?? 0)).toBe(sales.g);
  });
});

describe('import existing stock', () => {
  const imp = (body: Record<string, unknown>) => owner.call('POST', '/api/admin/products/import', body);
  it('check shows the plan and saves nothing', async () => {
    const before = srv.db.get<{ n: number }>('SELECT COUNT(*) n FROM products')!.n;
    const r = await imp({ text: 'Item\tMRP\tQty\tCategory\nRice 5kg\t525\t12\tGrocery\nOil 1L\t180\t10\t\nExample: Tea\t1\t1\t\n', existing: 'add' });
    expect(r.status).toBe(200);
    expect(r.data.ok).toBe(true);
    expect(r.data.applied).toBe(false);
    expect(r.data.counts).toMatchObject({ create: 1, add: 1, skip: 1, error: 0 });
    const oil = r.data.rows.find((x: any) => x.name === 'Oil 1L');
    expect(oil).toMatchObject({ action: 'add', sku: 'OIL1', newMilli: oil.currentMilli + 10000 });
    expect(srv.db.get<{ n: number }>('SELECT COUNT(*) n FROM products')!.n).toBe(before);
  });
  it('import creates new products with opening stock and adds to existing ones, with stock history', async () => {
    const oilBefore = srv.db.get<{ s: number }>("SELECT stock_milli s FROM products WHERE sku='OIL1'")!.s;
    const r = await imp({ text: 'Item\tMRP\tQty\tCategory\tGST %\nRice 5kg\t525\t12\tGrocery\t5\nOil 1L\t180\t10\t\t\n', existing: 'add', apply: true });
    expect(r.status).toBe(200);
    expect(r.data.applied).toBe(true);
    const rice = srv.db.get("SELECT p.*, c.name cat FROM products p LEFT JOIN categories c ON c.id=p.category_id WHERE p.name='Rice 5kg'")!;
    expect(rice).toMatchObject({ selling_price: 52500, stock_milli: 12000, tax_rate_bp: 500, cat: 'Grocery', track_stock: 1 });
    expect(rice.sku).toMatch(/^P\d{5}$/);
    expect(srv.db.get<{ s: number }>("SELECT stock_milli s FROM products WHERE sku='OIL1'")!.s).toBe(oilBefore + 10000);
    expect(srv.db.get('SELECT * FROM stock_movements WHERE product_id = ? AND type = ?', rice.id, 'opening')).toMatchObject({ qty_milli: 12000 });
    expect(srv.db.get("SELECT 1 x FROM audit_log WHERE action='stock.import'")).toBeTruthy();
  });
  it('"replace with counted quantity" sets the stock', async () => {
    const r = await imp({ text: 'SKU,Product name,Stock\nOIL1,Oil 1L,7\n', existing: 'set', apply: true });
    expect(r.status).toBe(200);
    expect(srv.db.get<{ s: number }>("SELECT stock_milli s FROM products WHERE sku='OIL1'")!.s).toBe(7000);
  });
  it('any problem blocks the whole import; nothing is saved', async () => {
    const before = srv.db.get<{ n: number }>('SELECT COUNT(*) n FROM products')!.n;
    const text = 'Product name,Selling price,Stock\nGood item,10,5\nBad price item,abc,5\nGood item,10,1\n';
    const c = await imp({ text, existing: 'add' });
    expect(c.data.ok).toBe(false);
    expect(c.data.counts.error).toBe(2);
    expect(c.data.rows[1].message).toMatch(/Selling price "abc"/);
    expect(c.data.rows[2].message).toMatch(/Same product name as row 2/);
    const a = await imp({ text, existing: 'add', apply: true });
    expect(a.status).toBe(400);
    expect(srv.db.get<{ n: number }>('SELECT COUNT(*) n FROM products')!.n).toBe(before);
  });
  it('the Excel template downloads, and once filled in, imports (example rows skipped)', async () => {
    const t = await owner.call('GET', '/api/admin/products/import-template');
    expect(t.status).toBe(200);
    const buf = t.buf;
    expect(buf.subarray(0, 2).toString()).toBe("PK");
    const r = await imp({ fileName: 'stock.xlsx', fileBase64: buf.toString('base64'), existing: 'add' });
    expect(r.status).toBe(200);
    expect(r.data.counts).toMatchObject({ skip: 2, error: 0 });
  });
  it('a cashier cannot import stock', async () => {
    expect((await cashier.call('POST', '/api/admin/products/import', { text: 'Product name,Selling price,Stock\nX,1,1\n' })).status).toBe(403);
  });
});
