import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCashier, key, posLogin, setupShop, startTestServer, type Client } from '../helpers';
import type { ShopServer } from '../../src/server/server';

let srv: ShopServer & { dataDir: string };
let owner: Client;
let cashier: Client;
let rice: number;
let saleId: number;

beforeAll(async () => {
  srv = await startTestServer();
  owner = await setupShop(srv.url);
  await createCashier(owner, 'E001', '4826', ['pos.itemized', 'pos.drawer_open', 'pos.stock_view']);
  cashier = await posLogin(srv.url, 'E001', '4826');
  await cashier.call('POST', '/api/pos/drawer/open', { openingCash: 100000 });
  rice = (await owner.call('POST', '/api/admin/products', { sku: 'RICE5', barcode: '8901234567890', name: 'Rice 5kg', sellingPrice: 52500, openingStockMilli: 10000 })).data.id;
  const s = await cashier.call('POST', '/api/pos/sales', { idempotencyKey: key(), mode: 'itemized', items: [{ productId: rice, qtyMilli: 2000 }], payments: [{ method: 'cash', amount: 105000 }] });
  expect(s.status).toBe(200);
  saleId = s.data.sale.id;
});
afterAll(async () => srv.close());

describe('deleting a product', () => {
  it('a cashier cannot delete products', async () => {
    expect((await cashier.call('POST', `/api/admin/products/${rice}/delete`)).status).toBe(403);
  });

  it('removes it from Inventory, billing search and barcode scan; keeps the old bill and stock history', async () => {
    const histBefore = srv.db.all('SELECT * FROM stock_movements WHERE product_id = ?', rice);
    expect((await owner.call('POST', `/api/admin/products/${rice}/delete`, { reason: 'no longer sold' })).status).toBe(200);
    expect((await owner.call('GET', '/api/admin/products')).data.find((p: any) => p.id === rice)).toBeUndefined();
    const deleted = (await owner.call('GET', '/api/admin/products?deleted=1')).data;
    expect(deleted).toHaveLength(1);
    expect(deleted[0]).toMatchObject({ name: 'Rice 5kg', deleted_sku: 'RICE5', deleted_barcode: '8901234567890' });
    expect((await cashier.call('GET', '/api/pos/products?q=Rice')).data).toHaveLength(0);
    expect((await cashier.call('GET', '/api/pos/products/barcode/8901234567890')).status).toBe(404);
    const bill = await cashier.call('POST', '/api/pos/sales', { idempotencyKey: key(), mode: 'itemized', items: [{ productId: rice, qtyMilli: 1000 }], payments: [{ method: 'cash', amount: 52500 }] });
    expect(bill.status).toBe(400);
    // old bill unchanged, still shows the product with its SKU
    const old = await owner.call('GET', `/api/admin/sales/${saleId}`);
    expect(old.data.items[0]).toMatchObject({ name: 'Rice 5kg', sku: 'RICE5', line_total: 105000 });
    expect(srv.db.all('SELECT * FROM stock_movements WHERE product_id = ?', rice)).toEqual(histBefore);
    // audit log
    const a = srv.db.get("SELECT * FROM audit_log WHERE action = 'product.delete'");
    expect(a?.severity).toBe('warning');
    expect(a?.details).toContain('no longer sold');
    // stock reports no longer count it, but the stock-movements report still names it
    const inv = (await owner.call('GET', '/api/admin/reports/inventory')).data;
    expect(JSON.stringify(inv)).not.toContain('Rice 5kg');
    const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    const mv = (await owner.call('GET', `/api/admin/reports/stock-movements?from=${today}&to=${today}`)).data;
    expect(JSON.stringify(mv)).toContain('Rice 5kg (deleted)');
    expect(JSON.stringify(mv)).toContain('RICE5');
    // cannot edit, adjust or purchase a deleted product
    expect((await owner.call('POST', `/api/admin/products/${rice}/adjust`, { deltaMilli: 1000, reason: 'test' })).status).toBe(409);
    expect((await owner.call('PUT', `/api/admin/products/${rice}`, { sku: 'RICE5', name: 'Rice', sellingPrice: 1 })).status).toBe(409);
    expect((await owner.call('POST', '/api/admin/purchases', { items: [{ productId: rice, qtyMilli: 1000, unitCost: 100 }] })).status).toBe(400);
  });

  it('the SKU and barcode can be reused; then restore explains the clash', async () => {
    const n = await owner.call('POST', '/api/admin/products', { sku: 'RICE5', barcode: '8901234567890', name: 'Rice 5kg (new pack)', sellingPrice: 55000 });
    expect(n.status).toBe(200);
    const r = await owner.call('POST', `/api/admin/products/${rice}/restore`);
    expect(r.status).toBe(409);
    expect(r.data.error).toMatch(/RICE5.*Rice 5kg \(new pack\)/);
    // stock import does not match the deleted product
    const imp = await owner.call('POST', '/api/admin/products/import', { text: 'SKU,Product name,Stock\nRICE5,Rice 5kg,3\n' });
    expect(imp.data.rows[0].message).toMatch(/Existing product/);
    expect(imp.data.rows[0].currentMilli).toBe(0);
    await owner.call('POST', `/api/admin/products/${n.data.id}/delete`);
  });

  it('restore brings it back with its SKU, barcode and stock', async () => {
    expect((await owner.call('POST', `/api/admin/products/${rice}/restore`)).status).toBe(200);
    const p = srv.db.get('SELECT * FROM products WHERE id = ?', rice)!;
    expect(p).toMatchObject({ sku: 'RICE5', barcode: '8901234567890', active: 1, deleted_at: null, stock_milli: 8000 });
    expect((await cashier.call('GET', '/api/pos/products/barcode/8901234567890')).data.id).toBe(rice);
    expect(srv.db.get("SELECT 1 x FROM audit_log WHERE action = 'product.restore'")).toBeTruthy();
  });

  it('integrity check still passes (bills and history untouched)', async () => {
    const r = await owner.call('GET', '/api/admin/integrity');
    expect(r.data.ok).toBe(true);
  });
});

describe('upgrading a shop database from the previous version', () => {
  it('adds the new columns, keeps all data and makes a backup first', async () => {
    const { DatabaseSync } = await import('node:sqlite');
    const { MIGRATIONS } = await import('../../src/server/migrations');
    const fs = await import('node:fs');
    const path = await import('node:path');
    // A shop database made by version 1 of the schema (as installed before that update).
    const s1 = await startTestServer();
    const file = s1.db.file;
    const dir = s1.dataDir;
    await s1.close();
    for (const f of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(f, { force: true });
    const raw = new DatabaseSync(file);
    raw.exec('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)');
    raw.exec(MIGRATIONS[0].sql);
    raw.exec(`INSERT INTO schema_migrations VALUES (1, 'initial', '2026-01-01T00:00:00.000Z');
              INSERT INTO products(sku, name, selling_price, stock_milli, created_at, updated_at) VALUES ('TEA', 'Tea 250g', 12000, 5000, '2026-01-01', '2026-01-01');`);
    raw.close();
    const backupsBefore = fs.existsSync(path.join(dir, 'backups')) ? fs.readdirSync(path.join(dir, 'backups')).length : 0;

    const s2 = await startTestServer(dir);
    try {
      expect(s2.db.schemaVersion()).toBe(MIGRATIONS[MIGRATIONS.length - 1].version);
      const cols = s2.db.all("SELECT name FROM pragma_table_info('products')").map((c) => c.name);
      expect(cols).toEqual(expect.arrayContaining(['deleted_at', 'deleted_sku', 'deleted_barcode']));
      expect(s2.db.get("SELECT name, stock_milli FROM products WHERE sku = 'TEA'")).toMatchObject({ name: 'Tea 250g', stock_milli: 5000 });
      const backups = fs.readdirSync(path.join(dir, 'backups'));
      expect(backups.length).toBeGreaterThan(backupsBefore);
      expect(backups.some((b) => b.includes('pre-migration'))).toBe(true);
    } finally {
      await s2.close();
    }
  });
});
