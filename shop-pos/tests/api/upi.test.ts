import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCashier, key, posLogin, setupShop, startTestServer, type Client } from '../helpers';
import type { ShopServer } from '../../src/server/server';

let srv: ShopServer & { dataDir: string };
let owner: Client;
let cashier: Client;
const UPI = { upiId: 'srilakshmi@okhdfcbank', payeeName: 'Sri Lakshmi Stores', qrOnScreen: true, qrOnBill: true, printReceiptAfterQrBill: false };

beforeAll(async () => {
  srv = await startTestServer();
  owner = await setupShop(srv.url);
  await createCashier(owner, 'E001', '4826', ['pos.itemized', 'pos.drawer_open']);
  cashier = await posLogin(srv.url, 'E001', '4826');
  expect((await cashier.call('POST', '/api/pos/drawer/open', { openingCash: 100000 })).status).toBe(200);
});
afterAll(async () => srv.close());

describe('UPI QR bills', () => {
  it('cannot be printed before the owner sets the UPI ID', async () => {
    const r = await cashier.call('POST', '/api/pos/upi-bill', { mode: 'quick', amount: 155000 });
    expect(r.status).toBe(400);
    const boot = await cashier.call('GET', '/api/pos/bootstrap');
    expect(boot.data.upi.upiId).toBe('');
    expect(boot.data.upi.qrOnBill).toBe(false);
  });

  it('rejects an invalid UPI ID; only the owner may set it; a cashier cannot', async () => {
    expect((await owner.call('PUT', '/api/admin/settings/upi', { ...UPI, upiId: 'not-an-id' })).status).toBe(400);
    expect((await cashier.call('PUT', '/api/admin/settings/upi', UPI)).status).toBe(403);
    const adm = await owner.call('POST', '/api/admin/users', { fullName: 'Manager', employeeCode: 'M01', username: 'manager', password: 'Manager123pass', pin: '6153', role: 'admin' });
    expect(adm.status).toBe(200);
    const { client } = await import('../helpers');
    const manager = client(srv.url);
    manager.token = (await manager.call('POST', '/api/auth/admin-login', { username: 'manager', password: 'Manager123pass' })).data.token;
    expect((await manager.call('PUT', '/api/admin/settings/upi', { ...UPI, upiId: 'thief@okaxis' })).status).toBe(403);
    expect((await owner.call('PUT', '/api/admin/settings/upi', UPI)).status).toBe(200);
    const s = await owner.call('GET', '/api/admin/settings');
    expect(s.data.upi.upiId).toBe(UPI.upiId);
    expect(srv.db.get("SELECT 1 x FROM audit_log WHERE action = 'settings.update' AND entity_id = 'upi'")).toBeTruthy();
  });

  it('quick bill: prints amount due with a UPI link for the exact amount, and saves no sale', async () => {
    const before = srv.db.get<{ n: number }>('SELECT COUNT(*) n FROM sales')!.n;
    const r = await cashier.call('POST', '/api/pos/upi-bill', { mode: 'quick', amount: 155000 });
    expect(r.status).toBe(200);
    expect(r.data.receipt.pending).toBe(true);
    expect(r.data.receipt.total).toBe(155000);
    expect(r.data.receipt.billNo).toBe('');
    expect(r.data.receipt.upi.url).toBe('upi://pay?pa=srilakshmi%40okhdfcbank&pn=Sri%20Lakshmi%20Stores&am=1550.00&cu=INR&tn=Test%20Shop');
    expect(srv.db.get<{ n: number }>('SELECT COUNT(*) n FROM sales')!.n).toBe(before);
    expect(srv.db.get("SELECT 1 x FROM audit_log WHERE action = 'bill.upi_qr_printed'")).toBeTruthy();
  });

  it('itemised bill: the QR bill total equals the total of the sale recorded afterwards', async () => {
    const p = await owner.call('POST', '/api/admin/products', { sku: 'RICE5', name: 'Rice 5kg', sellingPrice: 52550, taxRateBp: 0, priceIncludesTax: true, openingStockMilli: 10000 });
    expect(p.status).toBe(200);
    const items = [{ productId: p.data.id, qtyMilli: 3000 }, { name: 'Loose sugar', unitPrice: 4520, qtyMilli: 1500 }];
    const pre = await cashier.call('POST', '/api/pos/upi-bill', { mode: 'itemized', items });
    expect(pre.status).toBe(200);
    const total = pre.data.receipt.total;
    expect(pre.data.receipt.items).toHaveLength(2);
    expect(pre.data.receipt.upi.url).toContain(`am=${(total / 100).toFixed(2)}`);
    const sale = await cashier.call('POST', '/api/pos/sales', { idempotencyKey: key(), mode: 'itemized', items, payments: [{ method: 'upi', amount: total }] });
    expect(sale.status).toBe(200);
    expect(sale.data.sale.total).toBe(total);
    expect(sale.data.receipt.pending).toBeUndefined();
  });

  it('applies the same rules as a sale (e.g. cashier without discount permission)', async () => {
    const r = await cashier.call('POST', '/api/pos/upi-bill', { mode: 'itemized', items: [{ name: 'X', unitPrice: 10000, qtyMilli: 1000, discount: 500 }] });
    expect(r.status).toBe(403);
  });

  it('is refused when turned off in settings', async () => {
    expect((await owner.call('PUT', '/api/admin/settings/upi', { ...UPI, qrOnBill: false })).status).toBe(200);
    expect((await cashier.call('POST', '/api/pos/upi-bill', { mode: 'quick', amount: 1000 })).status).toBe(403);
    const boot = await cashier.call('GET', '/api/pos/bootstrap');
    expect(boot.data.upi.qrOnBill).toBe(false);
    expect(boot.data.upi.qrOnScreen).toBe(true);
  });
});
