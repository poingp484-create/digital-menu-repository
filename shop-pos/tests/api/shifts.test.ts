import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCashier, key, client, posLogin, setupShop, startTestServer, type Client } from '../helpers';
import type { ShopServer } from '../../src/server/server';
import { bizDate } from '../../src/server/db';

let srv: ShopServer & { dataDir: string };
let admin: Client;
beforeAll(async () => {
  srv = await startTestServer();
  admin = await setupShop(srv.url);
  await createCashier(admin, 'E001', '4826', ['pos.itemized', 'pos.discount', 'pos.refund_request', 'pos.drawer_open', 'pos.drawer_close', 'pos.cash_payout']);
  await createCashier(admin, 'E002', '7391');
  await createCashier(admin, 'E003', '6284', ['pos.itemized']);
});
afterAll(async () => srv.close());

const sell = (c: Client, amount: number, method = 'cash', extra: object = {}) =>
  c.call('POST', '/api/pos/sales', { idempotencyKey: key(), mode: 'quick', amount, payments: [{ method, amount: amount - ((extra as any).billDiscount ?? 0) }], ...extra });
const code = async (c: Client) => { const r = await c.call('GET', '/api/pos/bootstrap'); return r.status === 200 ? 'ok' : r.data.code; };
const idle = (c: string, minutes: number) =>
  srv.db.run(`UPDATE sessions SET last_seen_at = ? WHERE app = 'pos' AND revoked = 0 AND user_id = (SELECT id FROM users WHERE employee_code = ?)`, new Date(Date.now() - minutes * 60_000).toISOString(), c);
const shifts = async (range = `from=${bizDate()}`) => (await admin.call('GET', `/api/admin/shifts?${range}`)).data;
const FORBIDDEN = /expected|difference|discrepancy|unit_cost/i;

let a: Client;
let b: Client;

describe('screen lock', () => {
  it('locks by hand and resumes the same login with the PIN', async () => {
    a = await posLogin(srv.url, 'E001', '4826');
    expect((await a.call('POST', '/api/pos/drawer/open', { openingCash: 100000 })).status).toBe(200);
    expect((await a.call('POST', '/api/auth/pos-lock')).status).toBe(200);
    expect(await code(a)).toBe('session_locked');
    expect((await sell(a, 5000)).status).toBe(401);
    const wrong = await a.call('POST', '/api/auth/pos-unlock', { pin: '9753' });
    expect(wrong.status).toBe(401);
    expect(wrong.data.code).toBe('error'); // a wrong PIN is not "login ended"
    expect(await code(a)).toBe('session_locked');
    expect((await a.call('POST', '/api/auth/pos-unlock', { pin: '4826' })).status).toBe(200);
    expect(await code(a)).toBe('ok');
  });
  it('locks after 15 minutes without use, not before, and activity keeps it open', async () => {
    idle('E001', 14);
    expect((await a.call('POST', '/api/auth/pos-ping')).status).toBe(200);
    idle('E001', 14);
    expect(await code(a)).toBe('ok');
    idle('E001', 16);
    expect((await a.call('POST', '/api/auth/pos-ping')).data.code).toBe('session_locked');
    expect(await code(a)).toBe('session_locked');
    await a.call('POST', '/api/auth/pos-unlock', { pin: '4826' });
    expect(await code(a)).toBe('ok');
  });
  it('unlocking does not extend the login; an expired login cannot be unlocked but the shift goes on', async () => {
    const row = () => srv.db.get(`SELECT * FROM sessions WHERE app='pos' AND revoked = 0`)!;
    const expires = row().expires_at;
    await a.call('POST', '/api/auth/pos-lock');
    await a.call('POST', '/api/auth/pos-unlock', { pin: '4826' });
    expect(row().expires_at).toBe(expires);
    srv.db.run(`UPDATE sessions SET expires_at = '2020-01-01T00:00:00.000Z' WHERE app = 'pos'`);
    expect((await a.call('POST', '/api/auth/pos-unlock', { pin: '4826' })).data.code).toBe('session_expired');
    const before = srv.db.get('SELECT id FROM shifts WHERE ended_at IS NULL')!.id;
    a = await posLogin(srv.url, 'E001', '4826');
    expect(srv.db.get('SELECT id FROM shifts WHERE ended_at IS NULL')!.id).toBe(before);
  });
  it('five wrong PINs on the lock screen lock the account, like the login', async () => {
    const c = await posLogin(srv.url, 'E003', '6284');
    await c.call('POST', '/api/auth/pos-lock');
    for (let i = 0; i < 5; i++) await c.call('POST', '/api/auth/pos-unlock', { pin: '9753' });
    expect((await c.call('POST', '/api/auth/pos-unlock', { pin: '6284' })).status).toBe(423);
    const id = srv.db.get(`SELECT id FROM users WHERE employee_code='E003'`)!.id;
    await admin.call('POST', `/api/admin/users/${id}/unlock`);
    await admin.call('POST', `/api/admin/users/${id}/end-shift`);
  });
});

describe('switching cashier', () => {
  it('a wrong PIN changes nothing; the right one ends the previous login but not its shift', async () => {
    await a.call('POST', '/api/auth/pos-lock');
    const old = a.token;
    expect((await a.call('POST', '/api/auth/pos-login', { employeeCode: 'E002', pin: '4826' })).status).toBe(401); // somebody else's PIN
    expect(await code(a)).toBe('session_locked');
    const r = await a.call('POST', '/api/auth/pos-login', { employeeCode: 'E002', pin: '7391' });
    expect(r.status).toBe(200);
    expect(JSON.stringify(r.data)).not.toMatch(FORBIDDEN);
    expect(await code(client(srv.url, { token: old }))).toBe('unauthenticated');
    b = client(srv.url, { token: r.data.token });
    expect(srv.db.get('SELECT COUNT(*) n FROM shifts WHERE ended_at IS NULL')!.n).toBe(2);
    expect(srv.db.get(`SELECT details FROM audit_log WHERE action = 'auth.switch'`)!.details).toContain('E001');
    a = await posLogin(srv.url, 'E001', '4826');
  });
  it('lists cashiers on shift only: no owner, no money, nobody off shift', async () => {
    const owner = await posLogin(srv.url, 'OWNER', '2580');
    const l = (await client(srv.url).call('GET', '/api/auth/pos-staff')).data;
    expect(l).toEqual([{ employeeCode: 'E001', fullName: 'Cashier E001' }, { employeeCode: 'E002', fullName: 'Cashier E002' }]);
    expect((await owner.call('POST', '/api/pos/shift/opening-count', { skip: true })).status).toBe(200);
    expect((await owner.call('POST', '/api/pos/shift/end', {})).status).toBe(200);
  });
  it('a switched-in cashier keeps their own permissions and no owner view', async () => {
    const c = client(srv.url, { token: (await b.call('POST', '/api/auth/pos-login', { employeeCode: 'E003', pin: '6284' })).data.token });
    expect((await c.call('POST', '/api/pos/drawer/payout', { amount: 100, categoryId: 1, description: 'x' })).status).toBe(403);
    for (const p of ['/api/admin/shifts', '/api/admin/dashboard', '/api/admin/reports/shifts', '/api/admin/users']) expect((await c.call('GET', p)).status).toBe(403);
    expect((await c.call('POST', '/api/admin/shifts/1/review', {})).status).toBe(403);
    expect((await c.call('POST', '/api/pos/shift/opening-count', { skip: true })).status).toBe(403);
    await c.call('POST', '/api/pos/shift/end', { countedCash: 100000 });
    b = await posLogin(srv.url, 'E002', '7391');
  });
});

describe('shift cash and totals', () => {
  it('opening the drawer is the opening count; the next cashier counts blind', async () => {
    expect((await a.call('GET', '/api/pos/bootstrap')).data.shift.opening_done).toBe(true);
    const boot = (await b.call('GET', '/api/pos/bootstrap')).data;
    expect(boot.shift.opening_done).toBe(false);
    expect(JSON.stringify(boot)).not.toMatch(FORBIDDEN);
    const r = await b.call('POST', '/api/pos/shift/opening-count', { countedCash: 99000 });
    expect(r.data).toEqual({ ok: true });
    expect((await b.call('POST', '/api/pos/shift/opening-count', { countedCash: 100000 })).status).toBe(409);
  });
  it('each bill, refund and payout is counted in the right shift, on a shared drawer', async () => {
    expect((await sell(a, 20000)).status).toBe(200);
    expect((await sell(a, 30000, 'upi')).status).toBe(200);
    expect((await sell(b, 10000, 'cash', { billDiscount: 1000 })).status).toBe(200);
    const s = (await sell(b, 7000, 'card')).data.sale;
    const f = await b.call('POST', '/api/pos/refunds', { idempotencyKey: key(), saleId: s.id, type: 'refund', amount: 2000, method: 'cash', reason: 'damaged', approver: { code: 'OWNER', secret: '2580' } });
    expect(f.data.status).toBe('approved');
    expect((await a.call('POST', '/api/pos/drawer/payout', { amount: 5000, categoryId: 1, description: 'Tea' })).status).toBe(200);
    // Drawer: 100000 + 20000 + 9000 − 2000 − 5000 = 122000
    const end = await b.call('POST', '/api/pos/shift/end', { countedCash: 121500, note: 'one note torn' });
    expect(end.data.summary).toMatchObject({ bills: 2, sales_total: 16000, cash_sales: 9000, card_sales: 7000, upi_sales: 0, discounts: 1000, refunds: 2000, payouts: 0, opening_cash: 99000, closing_cash: 121500 });
    expect(JSON.stringify(end.data)).not.toMatch(FORBIDDEN);
    const rows = await shifts();
    const e2 = rows.find((r: any) => r.employee_code === 'E002');
    expect(e2).toMatchObject({ opening_expected: 100000, opening_difference: -1000, closing_expected: 122000, closing_difference: -500, status: 'Ended', close_note: 'one note torn' });
    expect(rows.find((r: any) => r.employee_code === 'E001')).toMatchObject({ status: 'On shift', bills: 2, sales_total: 50000, cash_sales: 20000, upi_sales: 30000, payouts: 5000 });
  });
  it('after the shift ends, that cashier cannot bill from any screen', async () => {
    const one = await posLogin(srv.url, 'E002', '7391');
    const two = await posLogin(srv.url, 'E002', '7391');
    await one.call('POST', '/api/pos/shift/opening-count', { countedCash: 122000 });
    await one.call('POST', '/api/pos/shift/end', { countedCash: 122000 });
    expect((await sell(two, 5000)).status).toBe(401);
    expect(await code(two)).toBe('unauthenticated');
  });
  it('closing the drawer with the shift uses one count for both; needs the permission', async () => {
    const c = await posLogin(srv.url, 'E003', '6284');
    expect((await c.call('POST', '/api/pos/shift/end', { countedCash: 1, closeDrawer: true })).status).toBe(403);
    expect(await code(c)).toBe('ok');
    await c.call('POST', '/api/pos/shift/end', { countedCash: 122000 });
    const r = await a.call('POST', '/api/pos/shift/end', { countedCash: 122000, closeDrawer: true });
    expect(r.data.summary.closing_cash).toBe(122000);
    expect(srv.db.get('SELECT status, counted_cash, discrepancy FROM cash_sessions')).toMatchObject({ status: 'closed', counted_cash: 122000, discrepancy: 0 });
    expect((await shifts()).find((x: any) => x.employee_code === 'E001')).toMatchObject({ closing_difference: 0, status: 'Ended' });
  });
  it('an ended shift cannot be changed or deleted', () => {
    expect(() => srv.db.run('UPDATE shifts SET closing_cash = 1 WHERE ended_at IS NOT NULL')).toThrow(/cannot be changed/);
    expect(() => srv.db.run('DELETE FROM shifts')).toThrow(/cannot be deleted/);
  });
  it('a shift ended without a count (older billing app, or by the owner) is marked for review once', async () => {
    const c = await posLogin(srv.url, 'E001', '4826');
    await c.call('POST', '/api/pos/drawer/open', { openingCash: 50000 });
    await c.call('POST', '/api/pos/shift/end', {});
    const s = (await shifts())[0];
    expect(s).toMatchObject({ status: 'Needs review', opening_cash: 50000, closing_cash: null });
    expect((await admin.call('POST', `/api/admin/shifts/${s.id}/review`, { note: 'checked' })).status).toBe(200);
    expect((await admin.call('POST', `/api/admin/shifts/${s.id}/review`, { note: 'again' })).status).toBe(409);
    expect((await shifts())[0]).toMatchObject({ status: 'Not counted', review_note: 'checked', reviewed_by_name: 'Asha Owner' });
  });
});

describe('forgotten shifts', () => {
  const backdate = (hoursAgo: number) => {
    const t = new Date(Date.now() - hoursAgo * 3600_000).toISOString();
    srv.db.run(`UPDATE shifts SET started_at = ?, biz_date = '2020-01-01' WHERE ended_at IS NULL`, t);
    srv.db.run(`UPDATE sessions SET last_seen_at = ?, locked_at = NULL WHERE app = 'pos'`, t);
    return t;
  };
  it('a new login on a later day closes it at the last activity, for review, and starts a new shift', async () => {
    const c = await posLogin(srv.url, 'E001', '4826');
    const t = backdate(20);
    const n = await posLogin(srv.url, 'E001', '4826');
    expect((await shifts('from=2020-01-01'))[0]).toMatchObject({ status: 'Needs review', ended_at: t, end_reason: 'Not ended by employee' });
    expect(await code(c)).toBe('unauthenticated');
    expect((await n.call('GET', '/api/pos/bootstrap')).data.shift.opening_done).toBe(false);
  });
  it('unlocking on a later day does the same and still lets the cashier in', async () => {
    const c = await posLogin(srv.url, 'E002', '7391');
    backdate(9);
    const r = await c.call('POST', '/api/auth/pos-unlock', { pin: '7391' });
    expect(r.status).toBe(200);
    expect(await code(client(srv.url, { token: r.data.token }))).toBe('ok');
  });
  it('working past midnight does not end a shift', async () => {
    const c = await posLogin(srv.url, 'E003', '6284');
    const id = srv.db.get(`SELECT sh.id FROM shifts sh JOIN users u ON u.id = sh.user_id WHERE u.employee_code='E003' AND ended_at IS NULL`)!.id;
    srv.db.run(`UPDATE shifts SET biz_date = '2020-01-01' WHERE id = ?`, id);
    await posLogin(srv.url, 'E003', '6284');
    expect(srv.db.get('SELECT ended_at FROM shifts WHERE id = ?', id)!.ended_at).toBeNull();
    expect(await code(c)).toBe('ok');
  });
});

describe('nothing for the owner leaks to the billing screen', () => {
  it('cost prices are never sent with bills', async () => {
    await admin.call('POST', '/api/admin/products', { sku: 'B1', name: 'Balloon', purchasePrice: 4000, sellingPrice: 10000 });
    const c = await posLogin(srv.url, 'E001', '4826');
    const p = (await c.call('GET', '/api/pos/products?q=Balloon')).data[0];
    const s = await c.call('POST', '/api/pos/sales', { idempotencyKey: key(), mode: 'itemized', items: [{ productId: p.id, qtyMilli: 1000 }], payments: [{ method: 'cash', amount: 10000 }] });
    expect(s.status).toBe(200);
    const again = await c.call('GET', `/api/pos/sales/${s.data.sale.id}`);
    const look = await c.call('GET', `/api/pos/sales/lookup?billNo=${encodeURIComponent(s.data.sale.bill_no)}`);
    for (const r of [p, s.data, again.data, look.data]) expect(JSON.stringify(r)).not.toMatch(/unit_cost|purchase/);
    expect(s.data.sale.items[0].unit_price).toBe(10000);
    expect((await admin.call('GET', `/api/admin/sales/${s.data.sale.id}`)).data.items[0].unit_cost).toBe(4000);
  });
  it('a payout above the expected cash gives the cashier no hint, and alerts the owner', async () => {
    const c = await posLogin(srv.url, 'E001', '4826');
    const normal = await c.call('POST', '/api/pos/drawer/payout', { amount: 100, categoryId: 1, description: 'normal' });
    const over = await c.call('POST', '/api/pos/drawer/payout', { amount: 9000000, categoryId: 1, description: 'probe' });
    expect(over.status).toBe(normal.status);
    expect(Object.keys(over.data)).toEqual(Object.keys(normal.data));
    expect(srv.db.get(`SELECT severity FROM audit_log WHERE action='expense.create' ORDER BY id DESC LIMIT 1`)!.severity).toBe('alert');
  });
  it('the owner can export the shift report in every format, and the records are intact', async () => {
    for (const f of ['csv', 'xlsx', 'pdf', 'html']) expect((await admin.call('GET', `/api/admin/reports/shifts/export?from=${bizDate()}&format=${f}`)).status).toBe(200);
    expect((await admin.call('GET', '/api/admin/integrity')).data.ok).toBe(true);
  });
});
