import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { client, createCashier, key, OWNER, posLogin, setupShop, startTestServer, tempDir, type Client } from '../helpers';
import type { ShopServer } from '../../src/server/server';

/** Minimal ZIP reader used only to verify exported files: returns entry names, throws on any corruption. */
function verifyZip(buf: Buffer): string[] {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error('no end of central directory');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const names: string[] = [];
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad central directory entry');
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28);
    const elen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nlen).toString('utf8');
    if (buf.readUInt32LE(local) !== 0x04034b50) throw new Error(`bad local header for ${name}`);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + csize);
    const data = method === 0 ? raw : method === 8 ? zlib.inflateRawSync(raw) : (() => { throw new Error(`method ${method}`); })();
    if (data.length !== usize) throw new Error(`size mismatch for ${name}`);
    if (zlib.crc32(data) !== crc) throw new Error(`CRC mismatch for ${name}`);
    names.push(name);
    p += 46 + nlen + elen + clen;
  }
  return names;
}

let dir: string;
let srv: ShopServer & { dataDir: string };
let admin: Client;
let cashier: Client;

beforeAll(async () => {
  dir = tempDir('shoppos-data');
  srv = await startTestServer(dir);
  admin = await setupShop(srv.url);
  await createCashier(admin, 'E001', '4826');
  cashier = await posLogin(srv.url, 'E001', '4826');
  await cashier.call('POST', '/api/pos/drawer/open', { openingCash: 100000 });
  for (let i = 1; i <= 5; i++) {
    await cashier.call('POST', '/api/pos/sales', { idempotencyKey: key(), mode: 'quick', amount: i * 10000, payments: [{ method: i % 2 ? 'cash' : 'upi', amount: i * 10000 }] });
  }
});
afterAll(async () => srv.close());

describe('persistence', () => {
  it('transactions survive a server restart', async () => {
    const before = (await admin.call('GET', '/api/admin/dashboard')).data.current;
    await srv.close();
    srv = await startTestServer(dir);
    const relogin = await client(srv.url).call('POST', '/api/auth/admin-login', { username: OWNER.username, password: OWNER.password });
    admin = client(srv.url, { token: relogin.data.token });
    const after = (await admin.call('GET', '/api/admin/dashboard')).data.current;
    expect(after.bills).toBe(5);
    expect(after.grossSales).toBe(before.grossSales);
    expect(after.grossSales).toBe(150000);
    // The drawer is still open after the restart and billing continues.
    cashier = await posLogin(srv.url, 'E001', '4826');
    const s = await cashier.call('POST', '/api/pos/sales', { idempotencyKey: key(), mode: 'quick', amount: 1000, payments: [{ method: 'cash', amount: 1000 }] });
    expect(s.status).toBe(200);
    expect(s.data.sale.bill_no.endsWith('00006')).toBe(true);
  });
  it('a startup backup was taken automatically', () => {
    expect(srv.backups.list().some((b) => b.reason === 'startup')).toBe(true);
  });
});

describe('backup and restore', () => {
  it('manual backup, more sales, restore brings back the earlier state; restore is undoable', async () => {
    const b = await admin.call('POST', '/api/admin/backups');
    expect(b.status).toBe(200);
    const salesAtBackup = srv.db.get<{ n: number }>('SELECT COUNT(*) n FROM sales')!.n;
    await cashier.call('POST', '/api/pos/sales', { idempotencyKey: key(), mode: 'quick', amount: 77700, payments: [{ method: 'cash', amount: 77700 }] });
    expect(srv.db.get<{ n: number }>('SELECT COUNT(*) n FROM sales')!.n).toBe(salesAtBackup + 1);

    const dl = await admin.call('GET', `/api/admin/backups/${b.data.name}/download`);
    expect(dl.status).toBe(200);
    expect(dl.buf.subarray(0, 15).toString()).toBe('SQLite format 3');

    const r = await admin.call('POST', `/api/admin/backups/${b.data.name}/restore`);
    expect(r.status).toBe(200);
    expect(r.data.safetyBackup).toMatch(/pre-restore/);
    expect(srv.db.get<{ n: number }>('SELECT COUNT(*) n FROM sales')!.n).toBe(salesAtBackup);
    expect(srv.db.integrityCheck().ok).toBe(true);

    // Undo the restore using the safety backup via file upload.
    const safety = fs.readFileSync(path.join(srv.backups.dir, r.data.safetyBackup));
    const up = await admin.call('POST', '/api/admin/backups/upload-restore', safety, { 'Content-Type': 'application/octet-stream' });
    expect(up.status).toBe(200);
    expect(srv.db.get<{ n: number }>('SELECT COUNT(*) n FROM sales')!.n).toBe(salesAtBackup + 1);
  });
  it('rejects a file that is not a ShopPOS database', async () => {
    const r = await admin.call('POST', '/api/admin/backups/upload-restore', Buffer.from('hello world, not a database'), { 'Content-Type': 'application/octet-stream' });
    expect(r.status).toBe(400);
    expect(srv.db.get<{ n: number }>('SELECT COUNT(*) n FROM sales')!.n).toBeGreaterThan(0);
  });
  it('only the owner can restore', async () => {
    await admin.call('POST', '/api/admin/users', { fullName: 'Manager', employeeCode: 'M1', username: 'manager', pin: '8642', password: 'Manager123', role: 'admin' });
    const l = await client(srv.url).call('POST', '/api/auth/admin-login', { username: 'manager', password: 'Manager123' });
    const mgr = client(srv.url, { token: l.data.token });
    const name = srv.backups.list()[0].name;
    expect((await mgr.call('POST', `/api/admin/backups/${name}/restore`)).status).toBe(403);
  });
  it('path traversal in backup names is refused', async () => {
    expect((await admin.call('GET', '/api/admin/backups/..%2Fshoppos.db/download')).status).toBe(400);
  });
});

describe('integrity checks', () => {
  it('database and hash chains verify', async () => {
    const r = await admin.call('GET', '/api/admin/integrity');
    expect(r.data.ok).toBe(true);
    expect(r.data.chains.salesOk).toBe(true);
    expect(r.data.chains.auditOk).toBe(true);
  });
  it('tampering outside the app (dropping protections) is detected', async () => {
    srv.db.raw.exec('DROP TRIGGER sales_no_update');
    srv.db.run('UPDATE sales SET total = 1 WHERE id = 2');
    const r = await admin.call('GET', '/api/admin/integrity');
    expect(r.data.ok).toBe(false);
    expect(r.data.chains.salesOk).toBe(false);
  });
});

describe('reports and exports', () => {
  const types = ['sales-summary', 'transactions', 'employees', 'payments', 'expenses', 'cash', 'inventory', 'stock-movements', 'refunds', 'gst', 'attendance', 'audit'];
  for (const t of types) {
    it(`${t}: JSON, CSV, Excel and PDF`, async () => {
      const j = await admin.call('GET', `/api/admin/reports/${t}`);
      expect(j.status).toBe(200);
      expect(Array.isArray(j.data.rows)).toBe(true);
      const csv = await admin.call('GET', `/api/admin/reports/${t}/export?format=csv`);
      expect(csv.status).toBe(200);
      expect(csv.headers.get('content-disposition')).toContain('.csv');
      expect(csv.buf.toString('utf8').split('\n').length).toBeGreaterThanOrEqual(2);
      const x = await admin.call('GET', `/api/admin/reports/${t}/export?format=xlsx`);
      expect(x.buf.subarray(0, 2).toString()).toBe('PK');
      const f = path.join(dir, `${t}.xlsx`);
      fs.writeFileSync(f, x.buf);
      // Independent check of the archive: every part decompresses and matches its CRC-32.
      const parts = verifyZip(x.buf);
      expect(parts).toContain('[Content_Types].xml');
      expect(parts).toContain('xl/worksheets/sheet1.xml');
      // Also with the system unzip tool where it exists (Linux/macOS).
      if (process.platform !== 'win32') {
        try { expect(execFileSync('unzip', ['-t', f]).toString()).toContain('No errors detected'); }
        catch (e: any) { if (e.code !== 'ENOENT') throw e; }
      }
      const pdf = await admin.call('GET', `/api/admin/reports/${t}/export?format=pdf`);
      expect(pdf.buf.subarray(0, 8).toString()).toBe('%PDF-1.4');
      expect(pdf.buf.toString('latin1')).toContain('%%EOF');
    });
  }
  it('sales summary groups by week, month and year', async () => {
    for (const g of ['week', 'month', 'year']) {
      const r = await admin.call('GET', `/api/admin/reports/sales-summary?groupBy=${g}`);
      expect(r.status).toBe(200);
      expect(r.data.rows.length).toBe(1);
    }
  });
  it('CSV neutralises spreadsheet formulas typed by users', async () => {
    await admin.call('POST', '/api/admin/expenses', { amount: 100, categoryId: 1, description: '=HYPERLINK("x")', method: 'cash' });
    const csv = (await admin.call('GET', '/api/admin/reports/expenses/export?format=csv')).buf.toString('utf8');
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
  });
  it('audit log records logins, sales and settings changes', async () => {
    const r = await admin.call('GET', '/api/admin/audit');
    const actions = new Set(r.data.map((a: any) => a.action));
    for (const a of ['auth.login', 'sale.create', 'cash.session_open', 'backup.restored']) expect(actions.has(a)).toBe(true);
  });
});

describe('sessions', () => {
  it('inactivity locks the billing screen and signs the dashboard out', async () => {
    const c = await posLogin(srv.url, 'E001', '4826');
    srv.db.run(`UPDATE sessions SET last_seen_at = '2000-01-01T00:00:00.000Z'`);
    const r = await c.call('GET', '/api/pos/bootstrap');
    expect(r.status).toBe(401);
    expect(r.data.code).toBe('session_locked');
    expect((await admin.call('GET', '/api/auth/admin-me')).data.code).toBe('session_expired');
  });
  it('disabling an employee ends their sessions immediately', async () => {
    // The admin session expired in the previous test; log in again.
    const l = await client(srv.url).call('POST', '/api/auth/admin-login', { username: OWNER.username, password: OWNER.password });
    admin = client(srv.url, { token: l.data.token });
    const u = await createCashier(admin, 'E077', '9173');
    const c = await posLogin(srv.url, 'E077', '9173');
    expect((await c.call('GET', '/api/pos/bootstrap')).status).toBe(200);
    await admin.call('PUT', `/api/admin/users/${u.id}`, { active: false });
    expect((await c.call('GET', '/api/pos/bootstrap')).status).toBe(401);
  });
});
