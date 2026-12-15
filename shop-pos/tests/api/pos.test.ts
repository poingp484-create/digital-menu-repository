import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createCashier, key, lanIp, OWNER, posLogin, setupShop, startTestServer, type Client } from '../helpers';
import type { ShopServer } from '../../src/server/server';
import { DatabaseSync } from 'node:sqlite';

let srv: ShopServer & { dataDir: string };
let admin: Client;
let cashier: Client;

beforeAll(async () => {
  srv = await startTestServer();
  admin = await setupShop(srv.url);
  await createCashier(admin, 'E001', '4826');
  cashier = await posLogin(srv.url, 'E001', '4826');
});
afterAll(async () => srv.close());

describe('setup and authentication', () => {
  it('setup cannot be repeated', async () => {
    const r = await client(srv.url).call('POST', '/api/setup', { shop: { name: 'X' }, owner: OWNER });
    expect(r.status).toBe(409);
  });
  it('setup is refused from another computer on the network', async () => {
    const ip = lanIp();
    if (!ip) return;
    const fresh = await startTestServer();
    try {
      const r = await client(`http://${ip}:${fresh.port}`).call('POST', '/api/setup', { shop: { name: 'X' }, owner: OWNER });
      expect(r.status).toBe(403);
    } finally {
      await fresh.close();
    }
  });
  it('stores passwords and PINs only as scrypt hashes', () => {
    const d = new DatabaseSync(srv.db.file, { readOnly: true });
    const rows = d.prepare('SELECT password_hash, pin_hash FROM users').all() as any[];
    d.close();
    for (const r of rows) {
      expect(r.password_hash.startsWith('scrypt$')).toBe(true);
      expect(r.pin_hash.startsWith('scrypt$')).toBe(true);
      expect(r.pin_hash).not.toContain('4826');
    }
  });
  it('wrong PIN is rejected and the account locks after 5 attempts', async () => {
    await createCashier(admin, 'E009', '7391');
    for (let i = 0; i < 5; i++) {
      const r = await client(srv.url).call('POST', '/api/auth/pos-login', { employeeCode: 'E009', pin: '0000' });
      expect(r.status).toBe(401);
    }
    const locked = await client(srv.url).call('POST', '/api/auth/pos-login', { employeeCode: 'E009', pin: '7391' });
    expect(locked.status).toBe(423);
    const users = (await admin.call('GET', '/api/admin/users')).data;
    const u = users.find((x: any) => x.employeeCode === 'E009');
    expect((await admin.call('POST', `/api/admin/users/${u.id}/unlock`)).status).toBe(200);
    expect((await client(srv.url).call('POST', '/api/auth/pos-login', { employeeCode: 'E009', pin: '7391' })).status).toBe(200);
  });
  it('a cashier can never log in to the admin dashboard', async () => {
    const r = await client(srv.url).call('POST', '/api/auth/admin-login', { username: 'e001', password: 'whatever' });
    expect(r.status).toBe(401);
  });
  it('rejects weak PINs', async () => {
    const r = await admin.call('POST', '/api/admin/users', { fullName: 'Weak', employeeCode: 'W1', pin: '1234', role: 'cashier' });
    expect(r.status).toBe(400);
  });
});

describe('employee permissions are enforced by the server', () => {
  const adminEndpoints = [
    ['GET', '/api/admin/dashboard'], ['GET', '/api/admin/sales'], ['GET', '/api/admin/reports/sales-summary'],
    ['GET', '/api/admin/cash/sessions'], ['GET', '/api/admin/expenses'], ['GET', '/api/admin/users'], ['GET', '/api/admin/audit'],
    ['GET', '/api/admin/backups'], ['POST', '/api/admin/backups'], ['GET', '/api/admin/settings'], ['PUT', '/api/admin/settings/shop'],
  ];
  for (const [m, p] of adminEndpoints) {
    it(`cashier POS token is refused on ${m} ${p}`, async () => {
      const r = await cashier.call(m, p, m === 'GET' ? undefined : {});
      expect(r.status).toBe(403);
    });
  }
  it('no token is refused', async () => {
    expect((await client(srv.url).call('GET', '/api/admin/dashboard')).status).toBe(401);
    expect((await client(srv.url).call('GET', '/api/pos/bootstrap')).status).toBe(401);
  });
  it('a forged token is refused', async () => {
    expect((await client(srv.url, { token: 'forged' }).call('GET', '/api/admin/dashboard')).status).toBe(401);
  });
  it('cashier bootstrap does not contain any shop totals', async () => {
    await admin.call('POST', '/api/admin/cash/sessions', { registerId: 1, openingCash: 500000 });
    const r = await cashier.call('GET', '/api/pos/bootstrap');
    expect(r.status).toBe(200);
    const s = JSON.stringify(r.data);
    expect(s).not.toMatch(/expected|opening_cash|openingCash|breakdown|total/i);
    const d = await cashier.call('GET', '/api/pos/drawer');
    expect(d.data.open).toBe(true);
    expect(d.data.breakdown).toBeUndefined();
  });
  it('cashier cannot see another employee\'s bill', async () => {
    const other = await createCashier(admin, 'E002', '5937');
    const c2 = await posLogin(srv.url, 'E002', '5937');
    const sale = await c2.call('POST', '/api/pos/sales', { idempotencyKey: key(), mode: 'quick', amount: 10000, payments: [{ method: 'cash', amount: 10000 }] });
    expect(sale.status).toBe(200);
    const r = await cashier.call('GET', `/api/pos/sales/${sale.data.sale.id}`);
    expect(r.status).toBe(403);
    expect(other.role).toBe('cashier');
  });
  it('cashier without the duplicate-print permission cannot print a second copy', async () => {
    const s = await cashier.call('POST', '/api/pos/sales', { idempotencyKey: key(), mode: 'quick', amount: 5000, payments: [{ method: 'upi', amount: 5000 }] });
    const j1 = await cashier.call('POST', `/api/pos/sales/${s.data.sale.id}/print-job`, { printer: 'test' });
    expect(j1.status).toBe(200);
    expect(j1.data.kind).toBe('original');
    await cashier.call('POST', `/api/pos/prints/${j1.data.printId}/result`, { status: 'printed' });
    const j2 = await cashier.call('POST', `/api/pos/sales/${s.data.sale.id}/print-job`, { printer: 'test' });
    expect(j2.status).toBe(403);
    const ja = await admin.call('POST', `/api/admin/sales/${s.data.sale.id}/print-job`, {});
    expect(ja.data.kind).toBe('duplicate');
    expect(ja.data.receipt.duplicate).toBe(true);
  });
  it('a failed print can be retried as the original (printing never creates a sale)', async () => {
    const before = srv.db.get<{ n: number }>('SELECT COUNT(*) n FROM sales')!.n;
    const s = await cashier.call('POST', '/api/pos/sales', { idempotencyKey: key(), mode: 'quick', amount: 7000, payments: [{ method: 'card', amount: 7000 }] });
    const j1 = await cashier.call('POST', `/api/pos/sales/${s.data.sale.id}/print-job`, {});
    await cashier.call('POST', `/api/pos/prints/${j1.data.printId}/result`, { status: 'failed', error: 'Printer offline' });
    const j2 = await cashier.call('POST', `/api/pos/sales/${s.data.sale.id}/print-job`, {});
    expect(j2.status).toBe(200);
    expect(j2.data.kind).toBe('original');
    const after = srv.db.get<{ n: number }>('SELECT COUNT(*) n FROM sales')!.n;
    expect(after).toBe(before + 1);
  });
});

describe('billing', () => {
  it('quick bill: ₹1,550 paid ₹1,600 gives ₹50 change and is saved', async () => {
    const r = await cashier.call('POST', '/api/pos/sales', { idempotencyKey: key(), mode: 'quick', amount: 155000, payments: [{ method: 'cash', amount: 155000, tendered: 160000 }] });
    expect(r.status).toBe(200);
    expect(r.data.sale.total).toBe(155000);
    expect(r.data.sale.amount_received).toBe(160000);
    expect(r.data.sale.change_returned).toBe(5000);
    expect(r.data.sale.bill_no).toMatch(/^INV\/\d\d-\d\d\/\d{5}$/);
    expect(r.data.sale.employee_code).toBe('E001');
    expect(r.data.receipt.change).toBe(5000);
    const row = srv.db.get('SELECT * FROM sales WHERE id = ?', r.data.sale.id)!;
    expect(row.change_returned).toBe(5000);
    expect(row.created_at).toBeTruthy();
  });
  it('rejects a short payment and a payment with no amount', async () => {
    expect((await cashier.call('POST', '/api/pos/sales', { idempotencyKey: key(), mode: 'quick', amount: 1000, payments: [{ method: 'cash', amount: 1000, tendered: 500 }] })).status).toBe(400);
    expect((await cashier.call('POST', '/api/pos/sales', { idempotencyKey: key(), mode: 'quick', amount: 0, payments: [{ method: 'cash', amount: 0 }] })).status).toBe(400);
    expect((await cashier.call('POST', '/api/pos/sales', { idempotencyKey: key(), mode: 'quick', amount: 1000, payments: [{ method: 'bitcoin', amount: 1000 }] })).status).toBe(400);
  });
  it('split payment UPI + cash', async () => {
    const r = await cashier.call('POST', '/api/pos/sales', {
      idempotencyKey: key(), mode: 'quick', amount: 155000,
      payments: [{ method: 'upi', amount: 100000, reference: 'UPI123' }, { method: 'cash', amount: 55000, tendered: 60000 }],
    });
    expect(r.status).toBe(200);
    expect(r.data.sale.change_returned).toBe(5000);
    expect(r.data.sale.payments.map((p: any) => p.kind).sort()).toEqual(['cash', 'upi']);
  });
  it('duplicate submission with the same key returns the same bill', async () => {
    const k = key();
    const body = { idempotencyKey: k, mode: 'quick', amount: 2500, payments: [{ method: 'cash', amount: 2500 }] };
    const [a, b] = await Promise.all([cashier.call('POST', '/api/pos/sales', body), cashier.call('POST', '/api/pos/sales', body)]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(a.data.sale.bill_no).toBe(b.data.sale.bill_no);
    expect(srv.db.get<{ n: number }>('SELECT COUNT(*) n FROM sales WHERE idempotency_key = ?', k)!.n).toBe(1);
  });
  it('100 simultaneous bills from several terminals get unique sequential bill numbers and none are lost', async () => {
    const c2 = await posLogin(srv.url, 'E002', '5937');
    const before = srv.db.get<{ n: number; v: number }>('SELECT COUNT(*) n, COALESCE(SUM(total),0) v FROM sales')!;
    const jobs = Array.from({ length: 100 }, (_, i) =>
      (i % 2 ? cashier : c2).call('POST', '/api/pos/sales', { idempotencyKey: key(), mode: 'quick', amount: 1000 + i, payments: [{ method: 'cash', amount: 1000 + i }] }));
    const res = await Promise.all(jobs);
    expect(res.every((r) => r.status === 200)).toBe(true);
    const nos = res.map((r) => r.data.sale.bill_no);
    expect(new Set(nos).size).toBe(100);
    const after = srv.db.get<{ n: number; v: number }>('SELECT COUNT(*) n, COALESCE(SUM(total),0) v FROM sales')!;
    expect(after.n - before.n).toBe(100);
    const expectedSum = Array.from({ length: 100 }, (_, i) => 1000 + i).reduce((a, b) => a + b, 0);
    expect(after.v - before.v).toBe(expectedSum);
    const seqs = srv.db.all<{ bill_no: string }>('SELECT bill_no FROM sales ORDER BY id').map((r) => Number(r.bill_no.split('/')[2]));
    seqs.forEach((s, i) => expect(s).toBe(i + 1));
  });
  it('completed sales cannot be altered or deleted, even directly in the database', () => {
    expect(() => srv.db.run('UPDATE sales SET total = 1 WHERE id = 1')).toThrow(/cannot be modified/);
    expect(() => srv.db.run('DELETE FROM sales WHERE id = 1')).toThrow(/cannot be deleted/);
    expect(() => srv.db.run('DELETE FROM sale_payments')).toThrow(/cannot be deleted/);
    expect(() => srv.db.run('DELETE FROM audit_log')).toThrow(/cannot be deleted/);
  });
});

describe('itemised billing, GST and inventory', () => {
  let rice: number;
  let soap: number;
  beforeAll(async () => {
    const s = await admin.call('PUT', '/api/admin/settings/shop', { name: 'Test Shop', gstRegistered: true, gstin: '29ABCDE1234F1Z5', address: 'x', phone: '1' });
    expect(s.status).toBe(200);
    const r1 = await admin.call('POST', '/api/admin/products', { sku: 'RICE5', barcode: '8901234567890', name: 'Rice 5kg', sellingPrice: 52500, purchasePrice: 45000, taxRateBp: 500, priceIncludesTax: true, hsn: '1006', openingStockMilli: 10000, lowStockMilli: 3000 });
    const r2 = await admin.call('POST', '/api/admin/products', { sku: 'SOAP', name: 'Soap', sellingPrice: 4000, taxRateBp: 1800, priceIncludesTax: false, hsn: '3401', openingStockMilli: 50000 });
    rice = r1.data.id;
    soap = r2.data.id;
  });
  it('computes GST server-side and ignores client totals', async () => {
    const r = await cashier.call('POST', '/api/pos/sales', {
      idempotencyKey: key(), mode: 'itemized',
      items: [{ productId: rice, qtyMilli: 2000, discount: 5000 }, { productId: soap, qtyMilli: 3000 }],
      payments: [{ method: 'cash', amount: 114200, tendered: 120000 }], total: 1,
    });
    // rice: 105000 - 5000 = 100000 incl 5% -> taxable 95238, tax 4762 ; soap: 12000 + 18% = 14160 ; 114160 rounded to 114200
    expect(r.status).toBe(200);
    const s = r.data.sale;
    expect(s.total).toBe(114200);
    expect(s.round_off).toBe(40);
    expect(s.invoice_type).toBe('tax_invoice');
    expect(s.cgst + s.sgst).toBe(4762 + 2160);
    expect(s.igst).toBe(0);
    expect(s.change_returned).toBe(5800);
    const p = srv.db.get('SELECT stock_milli FROM products WHERE id = ?', rice)!;
    expect(p.stock_milli).toBe(8000);
  });
  it('cashier cannot override a product price', async () => {
    const r = await cashier.call('POST', '/api/pos/sales', { idempotencyKey: key(), mode: 'itemized', items: [{ productId: soap, qtyMilli: 1000, unitPrice: 1 }], payments: [{ method: 'cash', amount: 1 }] });
    expect(r.status).toBe(403);
  });
  it('discount above the cashier limit is refused', async () => {
    const r = await cashier.call('POST', '/api/pos/sales', { idempotencyKey: key(), mode: 'itemized', items: [{ productId: rice, qtyMilli: 1000, discount: 30000 }], payments: [{ method: 'cash', amount: 22500 }] });
    expect(r.status).toBe(403);
  });
  it('inter-state sale uses IGST', async () => {
    const r = await cashier.call('POST', '/api/pos/sales', { idempotencyKey: key(), mode: 'itemized', interstate: true, customer: { name: 'B2B', gstin: '27ABCDE1234F1Z5' }, items: [{ productId: soap, qtyMilli: 1000 }], payments: [{ method: 'card', amount: 4700 }] });
    expect(r.status).toBe(200);
    expect(r.data.sale.igst).toBe(720);
    expect(r.data.sale.cgst).toBe(0);
  });
  it('barcode lookup finds the product', async () => {
    const r = await cashier.call('GET', '/api/pos/products/barcode/8901234567890');
    expect(r.data.name).toBe('Rice 5kg');
    expect(r.data.stock_milli).toBeUndefined(); // no stock-view permission
  });
  it('stock adjustments and purchases create history; history is immutable', async () => {
    const a = await admin.call('POST', `/api/admin/products/${rice}/adjust`, { deltaMilli: -1000, reason: 'Damaged bag' });
    expect(a.data.balance).toBe(7000);
    const p = await admin.call('POST', '/api/admin/purchases', { invoiceNo: 'PUR-1', items: [{ productId: rice, qtyMilli: 5000, unitCost: 44000 }] });
    expect(p.status).toBe(200);
    expect(p.data.total).toBe(220000);
    const mv = await admin.call('GET', `/api/admin/products/${rice}/movements`);
    expect(mv.data.map((m: any) => m.type)).toEqual(['purchase', 'adjustment', 'sale', 'opening']);
    expect(mv.data[0].balance_after).toBe(12000);
    expect(() => srv.db.run('DELETE FROM stock_movements')).toThrow();
  });
});

describe('device pairing (multiple computers)', () => {
  it('another computer without pairing is refused', async () => {
    const ip = lanIp();
    if (!ip) return;
    const remote = client(`http://${ip}:${srv.port}`);
    const r = await remote.call('POST', '/api/auth/pos-login', { employeeCode: 'E001', pin: '4826' });
    expect(r.status).toBe(403);
    expect(r.data.code).toBe('device_not_paired');
  });
  it('pairs with a one-time code, bills from the remote terminal, and the sale shows immediately on the server', async () => {
    const ip = lanIp();
    if (!ip) return;
    const reg = await admin.call('POST', '/api/admin/registers', { name: 'Counter 2' });
    const code = await admin.call('POST', '/api/admin/devices/pairing-code', { registerId: reg.data.id });
    const remoteBase = `http://${ip}:${srv.port}`;
    const pair = await client(remoteBase).call('POST', '/api/devices/pair', { code: code.data.code, name: 'Counter 2 laptop' });
    expect(pair.status).toBe(200);
    expect(pair.data.register).toBe('Counter 2');
    const reuse = await client(remoteBase).call('POST', '/api/devices/pair', { code: code.data.code, name: 'again' });
    expect(reuse.status).toBe(400);
    const term = await posLogin(remoteBase, 'E001', '4826', pair.data.deviceToken);
    const noDrawer = await term.call('POST', '/api/pos/sales', { idempotencyKey: key(), mode: 'quick', amount: 1000, payments: [{ method: 'cash', amount: 1000 }] });
    expect(noDrawer.status).toBe(409);
    expect((await term.call('POST', '/api/pos/drawer/open', { openingCash: 100000 })).status).toBe(200);
    const sale = await term.call('POST', '/api/pos/sales', { idempotencyKey: key(), mode: 'quick', amount: 33300, payments: [{ method: 'cash', amount: 33300 }] });
    expect(sale.status).toBe(200);
    expect(sale.data.sale.register_name).toBe('Counter 2');
    const list = await admin.call('GET', `/api/admin/sales?q=${encodeURIComponent(sale.data.sale.bill_no)}`);
    expect(list.data.rows[0].register).toBe('Counter 2');
    // Revoking the device cuts it off immediately.
    const devs = await admin.call('GET', '/api/admin/devices');
    const dev = devs.data.find((d: any) => d.name === 'Counter 2 laptop');
    await admin.call('POST', `/api/admin/devices/${dev.id}/revoke`);
    expect((await term.call('GET', '/api/pos/bootstrap')).status).toBe(403);
  });
});
