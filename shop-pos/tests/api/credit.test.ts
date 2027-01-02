import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MIGRATIONS } from '../../src/server/migrations';
import { buildReceiptLines } from '../../src/shared/receipt';
import { createCashier, key, posLogin, setupShop, startTestServer, tempDir, OWNER, type Client } from '../helpers';

let srv: Awaited<ReturnType<typeof startTestServer>>;
let owner: Client, pos: Client, plain: Client, trusted: Client;
let ramesh: any;
const sell = (c: Client, amount: number, payments: any[], extra: any = {}) => c.call('POST', '/api/pos/sales', { idempotencyKey: key(), mode: 'quick', amount, payments, ...extra });
const onCredit = (amount: number) => [{ method: 'on_credit', amount }];
const creditor = async (id = ramesh.id) => (await owner.call('GET', `/api/admin/creditors/${id}`)).data;
const expected = async () => (await owner.call('GET', '/api/admin/dashboard')).data.cash.expected;
const pay = (amount: number, x: any = {}) => owner.call('POST', `/api/admin/creditors/${ramesh.id}/payments`, { idempotencyKey: key(), amount, method: 'cash', registerId: 1, ...x });

beforeAll(async () => {
  srv = await startTestServer();
  owner = await setupShop(srv.url);
  await createCashier(owner, 'C1');
  await createCashier(owner, 'C2', '4826', ['pos.credit', 'pos.refund_request']);
  pos = await posLogin(srv.url, OWNER.employeeCode, OWNER.pin);
  plain = await posLogin(srv.url, 'C1', '4826');
  trusted = await posLogin(srv.url, 'C2', '4826');
  await pos.call('POST', '/api/pos/drawer/open', { openingCash: 100000 });
});
afterAll(() => srv.close());

describe('selling on credit', () => {
  let first: any;
  it('adds a named customer; the same name twice is refused', async () => {
    const r = await trusted.call('POST', '/api/pos/creditors', { name: ' Ramesh  Kumar ', phone: '9876543210' });
    expect(r.status).toBe(200);
    ramesh = r.data;
    expect(ramesh.name).toBe('Ramesh Kumar');
    expect((await owner.call('POST', '/api/admin/creditors', { name: 'ramesh kumar' })).status).toBe(409);
    expect((await owner.call('POST', '/api/admin/creditors', { name: '  ' })).status).toBe(400);
  });
  it('a credit bill needs a customer', async () => {
    expect((await sell(pos, 50000, onCredit(50000))).status).toBe(400);
    expect((await sell(pos, 50000, onCredit(50000), { creditorId: 999 })).status).toBe(404);
  });
  it('the bill is a sale, but no money was received and the drawer does not change', async () => {
    const before = await expected();
    const r = await sell(trusted, 50000, onCredit(50000), { creditorId: ramesh.id });
    expect(r.status).toBe(200);
    first = r.data.sale;
    expect(first).toMatchObject({ amount_received: 0, change_returned: 0, customer_name: 'Ramesh Kumar', credit: { pending: 50000, creditor_name: 'Ramesh Kumar' } });
    expect(await expected()).toBe(before);
    const d = (await owner.call('GET', '/api/admin/dashboard')).data.current;
    expect(d).toMatchObject({ grossSales: 50000, credit: 50000, other: 0, cash: 0 });
  });
  it('part paid now, rest on credit, with change for the cash part', async () => {
    const r = await sell(pos, 100000, [{ method: 'cash', amount: 30000, tendered: 50000 }, ...onCredit(70000)], { creditorId: ramesh.id });
    expect(r.data.sale).toMatchObject({ amount_received: 50000, change_returned: 20000, credit: { credit: 70000, pending: 70000 } });
    expect((await creditor()).pending).toBe(120000);
  });
  it('the receipt names the customer and shows what is due', async () => {
    const r = await pos.call('POST', `/api/pos/sales/${first.id}/print-job`, { printer: 'x' });
    const text = buildReceiptLines(r.data.receipt, 58).map((l: any) => l.text ?? l).join('\n');
    expect(text).toContain('Ramesh Kumar');
    expect(text).toMatch(/BALANCE DUE\s+Rs\.500\.00/);
    expect(text).not.toContain('Paid by Credit');
  });
  it('a bill without credit ignores a customer sent along', async () => {
    const r = await sell(pos, 1000, [{ method: 'cash', amount: 1000, tendered: 1000 }], { creditorId: ramesh.id });
    expect(r.data.sale.credit).toBeNull();
  });
});

describe('who may use credit', () => {
  it('cashiers without the permission cannot sell on credit or see customers', async () => {
    expect((await plain.call('GET', '/api/pos/bootstrap')).data.paymentMethods.map((m: any) => m.code)).not.toContain('on_credit');
    expect((await sell(plain, 1000, onCredit(1000), { creditorId: ramesh.id })).status).toBe(403);
    expect((await plain.call('GET', '/api/pos/creditors')).status).toBe(403);
    expect((await plain.call('POST', `/api/pos/creditors/${ramesh.id}/payments`, { idempotencyKey: key(), amount: 100, method: 'cash' })).status).toBe(403);
  });
  it('with the permission they see customers, but nothing on the dashboard', async () => {
    const list = (await trusted.call('GET', '/api/pos/creditors')).data;
    expect(Object.keys(list[0]).sort()).toEqual(['id', 'name', 'pending', 'phone', 'unpaid_bills']);
    for (const p of ['/api/admin/creditors', `/api/admin/creditors/${ramesh.id}`, '/api/admin/reports/creditors']) expect((await trusted.call('GET', p)).status).toBeGreaterThanOrEqual(401);
    expect((await trusted.call('POST', '/api/admin/assistant', { text: 'sales today' })).status).toBeGreaterThanOrEqual(401);
  });
});

describe('payments for credit bills', () => {
  it('settles the oldest bill first and cash goes into the drawer', async () => {
    const before = await expected();
    const r = await trusted.call('POST', `/api/pos/creditors/${ramesh.id}/payments`, { idempotencyKey: key(), amount: 60000, method: 'cash' });
    expect(r.data.pending).toBe(60000);
    expect(await expected()).toBe(before + 60000);
    expect((await creditor()).bills.map((b: any) => b.pending)).toEqual([0, 60000]);
  });
  it('UPI and cash kept elsewhere do not touch the drawer; one bill can be chosen', async () => {
    const before = await expected();
    const bill = (await creditor()).bills[1].id;
    expect((await pay(10000, { method: 'upi', saleId: bill })).status).toBe(200);
    expect((await pay(10000, { registerId: null })).status).toBe(200);
    expect(await expected()).toBe(before);
    expect((await creditor()).pending).toBe(40000);
  });
  it('the same request twice is recorded once', async () => {
    const k = key();
    const [a, b] = [await pay(5000, { idempotencyKey: k, method: 'upi' }), await pay(5000, { idempotencyKey: k, method: 'upi' })];
    expect(a.data.id).toBe(b.data.id);
    expect((await creditor()).pending).toBe(35000);
  });
  it('refuses too much, zero, paying credit with credit, and a closed drawer', async () => {
    expect((await pay(35001)).status).toBe(400);
    expect((await pay(0)).status).toBe(400);
    expect((await pay(100, { method: 'on_credit' })).status).toBe(400);
    expect((await pay(100, { registerId: 77 })).status).toBe(409);
  });
  it('a mistaken payment can be cancelled once, and becomes pending again', async () => {
    const before = await expected();
    const p = (await pay(5000)).data;
    expect((await owner.call('POST', `/api/admin/credit-payments/${p.id}/void`, { reason: 'typed wrong' })).status).toBe(200);
    expect((await owner.call('POST', `/api/admin/credit-payments/${p.id}/void`, { reason: 'typed wrong' })).status).toBe(409);
    expect(await expected()).toBe(before);
    expect((await creditor()).pending).toBe(35000);
  });
  it('payment records cannot be edited or deleted in the database', () => {
    expect(() => srv.db.run('UPDATE credit_payments SET amount = 1 WHERE id = 1')).toThrow();
    expect(() => srv.db.run('DELETE FROM credit_payments')).toThrow();
    expect(() => srv.db.run('UPDATE credit_allocations SET amount = 1')).toThrow();
  });
});

describe('refunds on credit bills', () => {
  const refund = (saleId: number, amount: number, method: string) => owner.call('POST', '/api/admin/refunds', { idempotencyKey: key(), saleId, type: 'refund', amount, method, reason: 'returned goods', registerId: 1 });
  let bill: any;
  it('lowers the debt without cash, up to what is owed', async () => {
    const before = await expected();
    bill = (await sell(pos, 20000, onCredit(20000), { creditorId: ramesh.id })).data.sale;
    expect((await refund(bill.id, 5000, 'cash')).status).toBe(400);
    expect((await refund(bill.id, 5000, 'on_credit')).status).toBe(200);
    expect((await creditor()).bills.at(-1).pending).toBe(15000);
    expect(await expected()).toBe(before);
  });
  it('gives money back only for the part already paid', async () => {
    await pay(10000, { saleId: bill.id, method: 'upi' });
    expect((await refund(bill.id, 5001, 'on_credit')).status).toBe(400);
    expect((await refund(bill.id, 10001, 'upi')).status).toBe(400);
    expect((await refund(bill.id, 10000, 'upi')).status).toBe(200);
    expect((await refund(bill.id, 5000, 'on_credit')).status).toBe(200);
    expect((await creditor()).bills.at(-1).pending).toBe(0);
  });
  it('a request waiting for approval is checked again when it is approved', async () => {
    const s = (await sell(trusted, 8000, onCredit(8000), { creditorId: ramesh.id })).data.sale;
    const r = await trusted.call('POST', '/api/pos/refunds', { idempotencyKey: key(), saleId: s.id, type: 'cancellation', method: 'on_credit', reason: 'wrong bill' });
    expect(r.data.status).toBe('pending');
    await pay(8000, { saleId: s.id, method: 'upi' });
    expect((await owner.call('POST', `/api/admin/refunds/${r.data.id}/decide`, { approve: true })).status).toBe(400);
  });
  it('a normal bill cannot be refunded to credit', async () => {
    const s = (await sell(pos, 1000, [{ method: 'cash', amount: 1000, tendered: 1000 }])).data.sale;
    expect((await refund(s.id, 500, 'on_credit')).status).toBe(400);
  });
});

describe('lists, reports and closing', () => {
  it('rename works; a customer with bills cannot be removed', async () => {
    expect((await owner.call('PUT', `/api/admin/creditors/${ramesh.id}`, { name: 'Ramesh Tailor', phone: '1' })).status).toBe(200);
    expect((await owner.call('POST', `/api/admin/creditors/${ramesh.id}/delete`)).status).toBe(409);
    const t = (await owner.call('POST', '/api/admin/creditors', { name: 'Temp' })).data;
    expect((await owner.call('POST', `/api/admin/creditors/${t.id}/delete`)).status).toBe(200);
  });
  it('reports keep credit apart from collected money', async () => {
    const row = (await owner.call('GET', '/api/admin/creditors')).data[0];
    const p = (await creditor()).pending;
    expect(row).toMatchObject({ name: 'Ramesh Tailor', pending: p });
    const sum = async (t: string) => Object.fromEntries((await owner.call('GET', `/api/admin/reports/${t}`)).data.summary.map((s: any) => [s.label, s.value]));
    expect((await sum('creditors'))['Total pending']).toBe(p);
    const pm = await sum('payments');
    expect(pm['Total collected']).toBe(30000 + 1000 + 1000);
    expect(pm['Sold on credit (not collected)']).toBe(50000 + 70000 + 20000 + 8000);
    for (const t of ['credit-payments', 'sales-summary', 'cash', 'transactions']) for (const f of ['csv', 'xlsx', 'pdf', 'html']) expect((await owner.call('GET', `/api/admin/reports/${t}/export?format=${f}`)).status).toBe(200);
  });
  it('the drawer closes without a difference and its credit cash can no longer be cancelled', async () => {
    const e = await expected();
    await pos.call('POST', '/api/pos/drawer/close', { countedCash: e });
    const s = (await owner.call('GET', '/api/admin/cash/sessions')).data[0];
    expect(s.discrepancy).toBe(0);
    const cash = (await creditor()).payments.find((p: any) => p.cash_session_id && !p.voided);
    expect((await owner.call('POST', `/api/admin/credit-payments/${cash.id}/void`, { reason: 'too late' })).status).toBe(409);
    expect((await owner.call('GET', '/api/admin/integrity')).data.ok).toBe(true);
  });
});

describe('upgrading real shop databases', () => {
  for (const withV3 of [false, true]) {
    it(withV3 ? 'from the withdrawn version 3' : 'from version 2', async () => {
      const dir = tempDir();
      const s1 = await startTestServer(dir);
      const file = s1.db.file;
      await s1.close();
      for (const f of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(f, { force: true });
      const raw = new DatabaseSync(file);
      raw.exec('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)');
      raw.exec(MIGRATIONS[0].sql + MIGRATIONS[1].sql + (withV3 ? fs.readFileSync(path.join(__dirname, '../fixtures/withdrawn-v3.sql'), 'utf8') : ''));
      raw.exec(`INSERT INTO schema_migrations VALUES (1,'a','x'),(2,'b','x')${withV3 ? `,(3,'c','x')` : ''};
        INSERT INTO payment_methods(code, name, kind, sort) VALUES ('cash','Cash','cash',0), ('upi','UPI','upi',1), ('credit','Credit','other',2);
        INSERT INTO registers(name, created_at) SELECT 'Counter 1', 'x' WHERE NOT EXISTS (SELECT 1 FROM registers);
        INSERT INTO devices(name, is_local, register_id, created_at) VALUES ('Server computer', 1, 1, 'x');`);
      raw.close();
      const s = await startTestServer(dir);
      try {
        expect(s.db.schemaVersion()).toBe(4);
        const o = await setupShop(s.url);
        const p = await posLogin(s.url, OWNER.employeeCode, OWNER.pin);
        expect((await p.call('POST', '/api/pos/drawer/open', { openingCash: 0 })).status).toBe(200);
        const c = (await p.call('POST', '/api/pos/creditors', { name: 'Sita' })).data;
        expect((await sell(p, 5000, onCredit(5000), { creditorId: c.id })).status).toBe(200);
        expect((await p.call('POST', `/api/pos/creditors/${c.id}/payments`, { idempotencyKey: key(), amount: 2000, method: 'cash' })).data.pending).toBe(3000);
        expect((await p.call('POST', '/api/pos/shift/end')).status).toBe(200);
        expect((await o.call('GET', '/api/admin/integrity')).data.ok).toBe(true);
      } finally { await s.close(); }
    });
  }
});
