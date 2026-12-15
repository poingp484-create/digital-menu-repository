import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCashier, key, posLogin, setupShop, startTestServer, type Client } from '../helpers';
import type { ShopServer } from '../../src/server/server';

let srv: ShopServer & { dataDir: string };
let admin: Client;
let cashier: Client;

beforeAll(async () => {
  srv = await startTestServer();
  admin = await setupShop(srv.url);
  await createCashier(admin, 'E001', '4826', ['pos.itemized', 'pos.discount', 'pos.refund_request', 'pos.drawer_open', 'pos.drawer_close', 'pos.cash_payout']);
  cashier = await posLogin(srv.url, 'E001', '4826');
});
afterAll(async () => srv.close());

async function sessionView(id: number) {
  return (await admin.call('GET', `/api/admin/cash/sessions/${id}`)).data;
}

describe('cash reconciliation (specification example)', () => {
  let sessionId: number;
  it('opening ₹10,000 + cash sale ₹1,550 (paid ₹1,600, change ₹50) − cash expense ₹500 = expected ₹11,050', async () => {
    const open = await cashier.call('POST', '/api/pos/drawer/open', { openingCash: 1000000 });
    expect(open.status).toBe(200);
    sessionId = open.data.sessionId;
    const sale = await cashier.call('POST', '/api/pos/sales', { idempotencyKey: key(), mode: 'quick', amount: 155000, payments: [{ method: 'cash', amount: 155000, tendered: 160000 }] });
    expect(sale.data.sale.change_returned).toBe(5000);
    const cats = (await cashier.call('GET', '/api/pos/expense-categories')).data;
    const exp = await cashier.call('POST', '/api/pos/drawer/payout', { amount: 50000, categoryId: cats[0].id, description: 'Tea and snacks' });
    expect(exp.status).toBe(200);
    const v = await sessionView(sessionId);
    expect(v.breakdown.openingCash).toBe(1000000);
    expect(v.breakdown.cashReceived).toBe(160000);
    expect(v.breakdown.changeReturned).toBe(5000);
    expect(v.breakdown.cashExpenses).toBe(50000);
    expect(v.breakdown.expectedCash).toBe(1105000);
  });
  it('UPI and card sales never change the expected cash', async () => {
    await cashier.call('POST', '/api/pos/sales', { idempotencyKey: key(), mode: 'quick', amount: 99900, payments: [{ method: 'upi', amount: 99900 }] });
    await cashier.call('POST', '/api/pos/sales', { idempotencyKey: key(), mode: 'quick', amount: 45000, payments: [{ method: 'card', amount: 45000 }] });
    expect((await sessionView(sessionId)).breakdown.expectedCash).toBe(1105000);
  });
  it('split payment only counts the cash part', async () => {
    await cashier.call('POST', '/api/pos/sales', { idempotencyKey: key(), mode: 'quick', amount: 20000, payments: [{ method: 'upi', amount: 15000 }, { method: 'cash', amount: 5000, tendered: 10000 }] });
    expect((await sessionView(sessionId)).breakdown.expectedCash).toBe(1110000);
  });
  it('withdrawals, deposits and approved cash refunds adjust the drawer', async () => {
    expect((await admin.call('POST', '/api/admin/cash/movements', { sessionId, type: 'withdrawal', amount: 200000, reason: 'Bank deposit' })).status).toBe(200);
    expect((await admin.call('POST', '/api/admin/cash/movements', { sessionId, type: 'deposit', amount: 50000, reason: 'Change float' })).status).toBe(200);
    expect((await admin.call('POST', '/api/admin/cash/movements', { sessionId, type: 'withdrawal', amount: 50000, reason: '' })).status).toBe(400);
    expect((await sessionView(sessionId)).breakdown.expectedCash).toBe(960000);

    // Cashier requests a cash refund: nothing changes until the owner approves it.
    const bill = (await cashier.call('GET', '/api/pos/sales/mine')).data.find((s: any) => s.total === 155000);
    const req = await cashier.call('POST', '/api/pos/refunds', { idempotencyKey: key(), saleId: bill.id, type: 'refund', amount: 30000, method: 'cash', reason: 'Item returned' });
    expect(req.status).toBe(200);
    expect(req.data.status).toBe('pending');
    expect((await sessionView(sessionId)).breakdown.expectedCash).toBe(960000);
    // Cashier cannot approve their own request.
    expect((await cashier.call('POST', `/api/admin/refunds/${req.data.id}/decide`, { approve: true })).status).toBe(403);
    const ok = await admin.call('POST', `/api/admin/refunds/${req.data.id}/decide`, { approve: true, note: 'ok' });
    expect(ok.data.status).toBe('approved');
    expect(ok.data.refund_no).toMatch(/^RF\//);
    expect((await sessionView(sessionId)).breakdown.expectedCash).toBe(930000);
    // A decided refund cannot be decided again.
    expect((await admin.call('POST', `/api/admin/refunds/${req.data.id}/decide`, { approve: false })).status).toBe(409);
    // Cannot refund more than the bill.
    const over = await cashier.call('POST', '/api/pos/refunds', { idempotencyKey: key(), saleId: bill.id, type: 'refund', amount: 200000, method: 'cash', reason: 'Too much' });
    expect(over.status).toBe(400);
  });
  it('refund approved at the counter with the owner PIN', async () => {
    const bill = (await cashier.call('GET', '/api/pos/sales/mine')).data.find((s: any) => s.total === 45000);
    const bad = await cashier.call('POST', '/api/pos/refunds', { idempotencyKey: key(), saleId: bill.id, type: 'cancellation', method: 'card', reason: 'Wrong bill', approver: { code: 'E001', secret: '4826' } });
    expect(bad.status).toBe(401);
    const r = await cashier.call('POST', '/api/pos/refunds', { idempotencyKey: key(), saleId: bill.id, type: 'cancellation', method: 'card', reason: 'Wrong bill', approver: { code: 'OWNER', secret: '2580' } });
    expect(r.status).toBe(200);
    expect(r.data.status).toBe('approved');
    expect(r.data.amount).toBe(45000);
    // Card refund: cash is unchanged.
    expect((await sessionView(sessionId)).breakdown.expectedCash).toBe(930000);
  });
  it('blind close by the cashier records the discrepancy without revealing the expected amount', async () => {
    const r = await cashier.call('POST', '/api/pos/drawer/close', { countedCash: 929000, note: 'counted twice' });
    expect(r.status).toBe(200);
    expect(r.data).toEqual({ ok: true });
    const v = await sessionView(sessionId);
    expect(v.status).toBe('closed');
    expect(v.expected_cash).toBe(930000);
    expect(v.counted_cash).toBe(929000);
    expect(v.discrepancy).toBe(-1000);
    // Closed sessions are final.
    expect(() => srv.db.run('UPDATE cash_sessions SET counted_cash = 930000 WHERE id = ?', sessionId)).toThrow(/closed cash session/);
    const dash = (await admin.call('GET', '/api/admin/dashboard')).data;
    expect(dash.cash.discrepancy).toBe(-1000);
    expect(dash.alerts.some((a: any) => /short/.test(a.text))).toBe(true);
    const audit = srv.db.get(`SELECT * FROM audit_log WHERE action = 'cash.session_close' ORDER BY id DESC LIMIT 1`)!;
    expect(audit.severity).toBe('warning');
  });
  it('billing is blocked while the drawer is closed', async () => {
    const r = await cashier.call('POST', '/api/pos/sales', { idempotencyKey: key(), mode: 'quick', amount: 1000, payments: [{ method: 'cash', amount: 1000 }] });
    expect(r.status).toBe(409);
    expect(r.data.code).toBe('drawer_closed');
  });
});

describe('expenses', () => {
  it('records an expense with a receipt attachment, then voids it with a reason (never deleted)', async () => {
    const cats = (await admin.call('GET', '/api/admin/expense-categories')).data;
    const elec = cats.find((c: any) => c.name === 'Electricity');
    const r = await admin.call('POST', '/api/admin/expenses', {
      amount: 245000, categoryId: elec.id, description: 'BESCOM bill', method: 'upi', responsible: 'Owner',
      receipt: { filename: 'bill.png', dataBase64: Buffer.from('89504e470d0a1a0a', 'hex').toString('base64') },
    });
    expect(r.status).toBe(200);
    const file = await admin.call('GET', `/api/admin/expenses/${r.data.id}/receipt`);
    expect(file.status).toBe(200);
    expect(file.headers.get('content-type')).toBe('image/png');
    const dash = (await admin.call('GET', '/api/admin/dashboard')).data;
    expect(dash.current.expenses).toBe(50000 + 245000);
    expect((await admin.call('POST', `/api/admin/expenses/${r.data.id}/void`, { reason: 'x' })).status).toBe(400);
    expect((await admin.call('POST', `/api/admin/expenses/${r.data.id}/void`, { reason: 'Entered twice' })).status).toBe(200);
    expect((await admin.call('GET', '/api/admin/dashboard')).data.current.expenses).toBe(50000);
    expect(() => srv.db.run('DELETE FROM expenses')).toThrow();
    expect(() => srv.db.run('UPDATE expenses SET amount = 1')).toThrow();
  });
  it('a drawer expense cannot be voided after that drawer is closed', async () => {
    const e = srv.db.get(`SELECT id FROM expenses WHERE cash_session_id IS NOT NULL`)!;
    expect((await admin.call('POST', `/api/admin/expenses/${e.id}/void`, { reason: 'mistake' })).status).toBe(409);
  });
});

describe('dashboard figures come from the database', () => {
  it('totals match the recorded sales', async () => {
    const d = (await admin.call('GET', '/api/admin/dashboard')).data;
    const db = srv.db.get('SELECT COUNT(*) n, SUM(total) v FROM sales')!;
    expect(d.current.bills).toBe(db.n);
    expect(d.current.grossSales).toBe(db.v);
    expect(d.current.cash + d.current.upi + d.current.card + d.current.other).toBe(db.v);
    expect(d.current.refunds).toBe(30000 + 45000);
    expect(d.current.netSales).toBe(db.v - 75000);
    expect(d.current.averageBill).toBe(Math.round(db.v / db.n));
    expect(d.current.cash).toBe(155000 + 5000);
    expect(d.current.upi).toBe(99900 + 15000);
    expect(d.current.card).toBe(45000);
  });
  it('date filters: yesterday has no sales', async () => {
    const y = new Date(Date.now() - 86400000);
    const ys = `${y.getFullYear()}-${String(y.getMonth() + 1).padStart(2, '0')}-${String(y.getDate()).padStart(2, '0')}`;
    const d = (await admin.call('GET', `/api/admin/dashboard?from=${ys}&to=${ys}`)).data;
    expect(d.current.bills).toBe(0);
    expect((await admin.call('GET', '/api/admin/dashboard?from=2026-02-01&to=2026-01-01')).status).toBe(400);
  });
});
