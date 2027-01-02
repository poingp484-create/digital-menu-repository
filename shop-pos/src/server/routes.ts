import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomInt } from 'node:crypto';
import type { Db, Row } from './db';
import { bizDate, nowIso, DEFAULT_BACKUP, DEFAULT_BILLING, DEFAULT_RECEIPT, DEFAULT_SECURITY, DEFAULT_SHOP, type BackupSettings, type BillingSettings, type SecuritySettings, type ShopSettings, type ReceiptSettings } from './db';
import { ApiError, Router, bool, dateStr, int, optId, raw, str, type Req } from './http';
import { deviceMiddleware, getDevice, getUser, requireOwner, requirePerm, sessionMiddleware, userFromRow, type AuthUser } from './auth';
import { audit, hashSecret, randomDigits, randomToken, sha256, verifyChains, verifySecret } from './security';
import {
  addCashMovement, cashBreakdown, closeCashSession, createSale, decideRefund, moveStock, openCashSession, openSessionFor,
  receiptData, refundableAmount, requestRefund, saleDetail, upiBill, validGstin, type Actor,
} from './services';
import { createCreditor, creditorDetail, deleteCreditor, listCreditors, receiveCreditPayment, updateCreditor, voidCreditPayment } from './credit';
import { ask } from './assistant';
import { CREDIT_METHOD } from '../shared/credit';
import { buildReport, dashboard, parseRange, REPORT_TYPES } from './reports';
import { toCsv, toPdf, toPrintableHtml, toXlsx } from './exporters';
import type { BackupManager } from './backup';
import { DEFAULT_UPI, validUpiId, type UpiSettings } from '../shared/upi';
import { importStock } from './stockImport';
import { readXlsxSheets } from './xlsxRead';
import { parseDelimited, TEMPLATE_FIELDS, TEMPLATE_HEADINGS } from '../shared/stockImport';
import { CASHIER_PERMISSIONS, DEFAULT_CASHIER_PERMISSIONS, hasPermission, isAdminRole, type Role } from '../shared/permissions';
import { parseRupees } from '../shared/money';

export interface ServerContext {
  db: () => Db;
  backups: BackupManager;
  dataDir: string;
  port: () => number;
  version: string;
  startedAt: number;
}

const LOCKOUT_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 5;
const ipFailures = new Map<string, { n: number; since: number }>();

function throttleIp(ip: string): void {
  const f = ipFailures.get(ip);
  if (f && Date.now() - f.since < 10 * 60_000 && f.n >= 25) throw new ApiError(429, 'Too many failed attempts from this computer. Wait 10 minutes.');
}
function noteIpFailure(ip: string): void {
  const f = ipFailures.get(ip);
  if (!f || Date.now() - f.since > 10 * 60_000) ipFailures.set(ip, { n: 1, since: Date.now() });
  else f.n++;
}

// Owner recovery key: shown once at setup, stored only as a hash, usable only on the server computer.
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newRecoveryKey(): string {
  let k = '';
  for (let i = 0; i < 20; i++) k += RECOVERY_ALPHABET[randomInt(RECOVERY_ALPHABET.length)];
  return k.match(/.{4}/g)!.join('-');
}
const normRecovery = (k: string) => k.toUpperCase().replace(/[^A-Z0-9]/g, '');
function storeRecoveryKey(d: Db): string {
  const key = newRecoveryKey();
  d.setSetting('recovery', { hash: hashSecret(normRecovery(key)), createdAt: nowIso() });
  return key;
}

function actor(req: Req): Actor {
  return { user: getUser(req), device: req.ctx.device ?? null, ip: req.ip };
}

function money(v: unknown, field: string, opts: { allowZero?: boolean; optional?: boolean } = {}): number {
  if ((v === undefined || v === null || v === '') && opts.optional) return 0;
  const n = typeof v === 'number' ? v : NaN;
  if (!Number.isSafeInteger(n)) throw new ApiError(400, `${field} must be an amount in paise`);
  if (n < 0 || (!opts.allowZero && n === 0)) throw new ApiError(400, `${field} must be more than zero`);
  return n;
}

function publicUser(r: Row) {
  const u = userFromRow(r);
  return { ...u, phone: r.phone, active: !!r.active, hasPin: !!r.pin_hash, createdAt: r.created_at, lockedUntil: r.locked_until };
}

function validateSecretStrength(kind: 'password' | 'pin', v: string): void {
  if (kind === 'pin') {
    if (!/^\d{4,8}$/.test(v)) throw new ApiError(400, 'PIN must be 4 to 8 digits');
    if (/^(\d)\1+$/.test(v) || '0123456789'.includes(v) || '9876543210'.includes(v)) throw new ApiError(400, 'PIN is too easy to guess');
  } else {
    if (v.length < 8) throw new ApiError(400, 'Password must be at least 8 characters');
    if (!/[A-Za-z]/.test(v) || !/\d/.test(v)) throw new ApiError(400, 'Password must contain letters and numbers');
  }
}

function createSession(db: Db, userId: number, app: 'pos' | 'admin', deviceId: number | null): string {
  const sec = db.getSetting<SecuritySettings>('security', DEFAULT_SECURITY);
  const token = randomToken();
  const now = new Date();
  db.run('INSERT INTO sessions(token_hash, user_id, app, device_id, created_at, last_seen_at, expires_at) VALUES (?,?,?,?,?,?,?)',
    sha256(token), userId, app, deviceId, now.toISOString(), now.toISOString(), new Date(now.getTime() + sec.sessionMaxHours * 3600_000).toISOString());
  return token;
}

/** Checks credentials with per-account lockout. Returns the user row or throws. */
function checkLogin(db: Db, req: Req, row: Row | undefined, secret: string, field: 'password_hash' | 'pin_hash', label: string): Row {
  throttleIp(req.ip);
  const now = Date.now();
  if (row?.locked_until && Date.parse(row.locked_until) > now) {
    throw new ApiError(423, `This account is locked after too many wrong attempts. Try again in ${Math.ceil((Date.parse(row.locked_until) - now) / 60000)} minute(s) or ask the owner to reset it.`);
  }
  const ok = verifySecret(secret, row?.[field]);
  if (!row || !ok || !row.active) {
    noteIpFailure(req.ip);
    if (row) {
      const attempts = row.failed_attempts + 1;
      const lock = attempts >= LOCKOUT_ATTEMPTS ? new Date(now + LOCKOUT_MINUTES * 60_000).toISOString() : null;
      db.run('UPDATE users SET failed_attempts = ?, locked_until = ? WHERE id = ?', lock ? 0 : attempts, lock, row.id);
      if (lock) audit(db, { userId: row.id, deviceId: req.ctx.device?.id, ip: req.ip, action: 'auth.account_locked', entity: 'user', entityId: row.id, severity: 'alert' });
    }
    audit(db, { userId: row?.id ?? null, deviceId: req.ctx.device?.id, ip: req.ip, action: 'auth.login_failed', details: { as: label }, severity: 'warning' });
    throw new ApiError(401, row && !row.active ? 'This account is disabled' : 'Incorrect login details');
  }
  if (row.failed_attempts || row.locked_until) db.run('UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = ?', row.id);
  return row;
}

function lanAddresses(): string[] {
  const out: string[] = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) out.push(a.address);
  }
  return out;
}

export function registerRoutes(router: Router, ctx: ServerContext): void {
  const db = ctx.db;
  const device = deviceMiddleware(db);
  const pos = sessionMiddleware(db, 'pos');
  const admin = sessionMiddleware(db, 'admin');

  // ================================================================== public

  router.get('/api/health', () => {
    const d = db();
    const shop = d.getSetting<ShopSettings>('shop', DEFAULT_SHOP);
    const users = d.get<{ n: number }>('SELECT COUNT(*) n FROM users')!.n;
    return { ok: true, app: 'ShopPOS', version: ctx.version, shopName: shop.name, setupRequired: users === 0, time: nowIso() };
  });

  router.post('/api/setup', (req) => {
    if (!req.isLocal) throw new ApiError(403, 'First-time setup must be done on the server computer itself');
    const d = db();
    return d.tx(() => {
      if (d.get<{ n: number }>('SELECT COUNT(*) n FROM users')!.n > 0) throw new ApiError(409, 'Setup has already been completed');
      const b = req.body ?? {};
      const shop = b.shop ?? {};
      const owner = b.owner ?? {};
      const shopSettings: ShopSettings = {
        ...DEFAULT_SHOP,
        name: str(shop.name, 'Shop name', { max: 80 }),
        address: str(shop.address, 'Address', { optional: true, max: 300 }),
        phone: str(shop.phone, 'Phone', { optional: true, max: 30 }),
        email: str(shop.email, 'Email', { optional: true, max: 100 }),
        state: str(shop.state, 'State', { optional: true, max: 50 }),
        gstin: str(shop.gstin, 'GSTIN', { optional: true, max: 15 }).toUpperCase(),
        gstRegistered: bool(shop.gstRegistered),
      };
      if (shopSettings.gstRegistered && !validGstin(shopSettings.gstin)) throw new ApiError(400, 'Enter a valid 15-character GSTIN, or untick "GST registered"');
      const username = str(owner.username, 'Username', { min: 3, max: 40 });
      if (!/^[\w.@-]+$/.test(username)) throw new ApiError(400, 'Username can only contain letters, numbers and . _ - @');
      const password = str(owner.password, 'Password', { max: 200 });
      validateSecretStrength('password', password);
      const pin = str(owner.pin, 'PIN', { max: 8 });
      validateSecretStrength('pin', pin);
      d.setSetting('shop', shopSettings);
      const now = nowIso();
      const r = d.run('INSERT INTO users(username, employee_code, full_name, phone, role, password_hash, pin_hash, permissions, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
        username, str(owner.employeeCode ?? 'OWNER', 'Employee code', { max: 20 }).toUpperCase(), str(owner.fullName, 'Your name', { max: 80 }), '', 'owner', hashSecret(password), hashSecret(pin), '[]', now, now);
      const local = d.get('SELECT id FROM devices WHERE is_local = 1')!;
      audit(d, { userId: r.lastInsertRowid, deviceId: local.id, ip: req.ip, action: 'setup.complete', details: { shop: shopSettings.name } });
      const token = createSession(d, r.lastInsertRowid, 'admin', local.id);
      const recoveryKey = storeRecoveryKey(d);
      return { token, recoveryKey, user: publicUser(d.get('SELECT * FROM users WHERE id = ?', r.lastInsertRowid)!) };
    });
  });

  // Forgotten owner password: reset with the recovery key, only on the server computer itself.
  router.post('/api/recovery/reset-owner', (req) => {
    if (!req.isLocal) throw new ApiError(403, 'Password recovery only works on the server computer itself');
    throttleIp(req.ip);
    const d = db();
    const rec = d.getSetting<{ hash?: string }>('recovery', {});
    if (!rec.hash) throw new ApiError(400, 'No recovery key exists for this shop. See the Backup and recovery guide.');
    const key = str(req.body?.recoveryKey, 'Recovery key', { max: 60 });
    if (!verifySecret(normRecovery(key), rec.hash)) {
      noteIpFailure(req.ip);
      audit(d, { ip: req.ip, action: 'auth.recovery_failed', severity: 'alert' });
      throw new ApiError(400, 'The recovery key is not correct');
    }
    const password = str(req.body?.newPassword, 'New password', { max: 200 });
    validateSecretStrength('password', password);
    const pin = req.body?.newPin ? str(req.body.newPin, 'PIN', { max: 8 }) : null;
    if (pin) validateSecretStrength('pin', pin);
    return d.tx(() => {
      const owner = d.get('SELECT * FROM users WHERE role = ? ORDER BY id LIMIT 1', 'owner');
      if (!owner) throw new ApiError(400, 'No owner account found');
      d.run('UPDATE users SET password_hash = ?, failed_attempts = 0, locked_until = NULL, active = 1, updated_at = ? WHERE id = ?', hashSecret(password), nowIso(), owner.id);
      if (pin) d.run('UPDATE users SET pin_hash = ? WHERE id = ?', hashSecret(pin), owner.id);
      d.run('UPDATE sessions SET revoked = 1 WHERE user_id = ?', owner.id);
      const next = storeRecoveryKey(d); // a used key is replaced
      audit(d, { userId: owner.id, ip: req.ip, action: 'auth.owner_recovered', entity: 'user', entityId: owner.id, severity: 'warning', details: { pinReset: !!pin } });
      return { ok: true, username: owner.username, recoveryKey: next };
    });
  });

  router.post('/api/devices/pair', (req) => {
    throttleIp(req.ip);
    const d = db();
    const code = str(req.body?.code, 'Pairing code', { max: 12 }).replace(/\D/g, '');
    const name = str(req.body?.name, 'Device name', { max: 60 });
    return d.tx(() => {
      const pc = d.get('SELECT * FROM pairing_codes WHERE code_hash = ?', sha256(code));
      if (!pc || pc.used || Date.parse(pc.expires_at) < Date.now()) {
        noteIpFailure(req.ip);
        audit(d, { ip: req.ip, action: 'device.pair_failed', details: { name }, severity: 'warning' });
        throw new ApiError(400, 'That pairing code is wrong or has expired. Create a new code in the owner dashboard.');
      }
      d.run('UPDATE pairing_codes SET used = 1 WHERE code_hash = ?', pc.code_hash);
      const token = randomToken();
      const r = d.run('INSERT INTO devices(name, token_hash, register_id, created_at, last_seen_at, last_ip) VALUES (?,?,?,?,?,?)', name, sha256(token), pc.register_id, nowIso(), nowIso(), req.ip);
      audit(d, { userId: pc.created_by, deviceId: r.lastInsertRowid, ip: req.ip, action: 'device.paired', entity: 'device', entityId: r.lastInsertRowid, details: { name } });
      const reg = pc.register_id ? d.get('SELECT name FROM registers WHERE id = ?', pc.register_id) : null;
      return { deviceToken: token, deviceId: r.lastInsertRowid, register: reg?.name ?? null };
    });
  });

  // ================================================================== auth

  router.post('/api/auth/pos-login', device, (req) => {
    const d = db();
    const code = str(req.body?.employeeCode, 'Employee code', { max: 20 });
    const pin = str(req.body?.pin, 'PIN', { max: 12 });
    const row = d.get('SELECT * FROM users WHERE employee_code = ?', code);
    const u = checkLogin(d, req, row, pin, 'pin_hash', 'pos');
    const dev = getDevice(req);
    return d.tx(() => {
      const token = createSession(d, u.id, 'pos', dev.id);
      let shift = d.get('SELECT * FROM shifts WHERE user_id = ? AND ended_at IS NULL ORDER BY id DESC LIMIT 1', u.id);
      if (!shift) {
        const r = d.run('INSERT INTO shifts(user_id, device_id, register_id, started_at, biz_date) VALUES (?,?,?,?,?)', u.id, dev.id, dev.registerId, nowIso(), bizDate());
        shift = d.get('SELECT * FROM shifts WHERE id = ?', r.lastInsertRowid);
        audit(d, { userId: u.id, deviceId: dev.id, ip: req.ip, action: 'shift.start', entity: 'shift', entityId: r.lastInsertRowid });
      }
      audit(d, { userId: u.id, deviceId: dev.id, ip: req.ip, action: 'auth.login', details: { app: 'pos' } });
      return { token, user: publicUser(u), shift };
    });
  });

  router.post('/api/auth/admin-login', device, (req) => {
    const d = db();
    const username = str(req.body?.username, 'Username', { max: 40 });
    const password = str(req.body?.password, 'Password', { max: 200 });
    const row = d.get('SELECT * FROM users WHERE username = ?', username);
    if (row && !isAdminRole(row.role)) {
      // Never reveal whether the password was right for a cashier account.
      verifySecret(password, null);
      audit(d, { userId: row.id, deviceId: req.ctx.device?.id, ip: req.ip, action: 'auth.admin_denied', severity: 'alert' });
      throw new ApiError(401, 'Incorrect login details');
    }
    const u = checkLogin(d, req, row, password, 'password_hash', 'admin');
    const token = createSession(d, u.id, 'admin', getDevice(req).id);
    audit(d, { userId: u.id, deviceId: getDevice(req).id, ip: req.ip, action: 'auth.login', details: { app: 'admin' } });
    return { token, user: publicUser(u) };
  });

  const logout = (req: Req) => {
    const d = db();
    d.run('UPDATE sessions SET revoked = 1 WHERE token_hash = ?', req.ctx.sessionHash);
    audit(d, { userId: getUser(req).id, deviceId: req.ctx.device?.id, ip: req.ip, action: 'auth.logout' });
    return { ok: true };
  };
  router.post('/api/auth/pos-logout', device, pos, logout);
  router.post('/api/auth/admin-logout', device, admin, logout);
  router.get('/api/auth/pos-me', device, pos, (req) => ({ user: getUser(req) }));
  router.get('/api/auth/admin-me', device, admin, (req) => ({ user: getUser(req) }));

  router.post('/api/admin/recovery-key', device, admin, (req) => {
    requireOwner(req);
    const d = db();
    const u = d.get('SELECT * FROM users WHERE id = ?', getUser(req).id)!;
    if (!verifySecret(str(req.body?.password, 'Password', { max: 200 }), u.password_hash)) throw new ApiError(400, 'Password is wrong');
    const recoveryKey = storeRecoveryKey(d);
    audit(d, { userId: u.id, ip: req.ip, action: 'auth.recovery_key_created', severity: 'warning' });
    return { recoveryKey };
  });

  router.post('/api/auth/change-password', device, admin, (req) => {
    const d = db();
    const u = d.get('SELECT * FROM users WHERE id = ?', getUser(req).id)!;
    if (!verifySecret(str(req.body?.current, 'Current password', { max: 200 }), u.password_hash)) throw new ApiError(400, 'Current password is wrong');
    const next = str(req.body?.next, 'New password', { max: 200 });
    validateSecretStrength('password', next);
    d.run('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', hashSecret(next), nowIso(), u.id);
    d.run('UPDATE sessions SET revoked = 1 WHERE user_id = ? AND token_hash <> ?', u.id, req.ctx.sessionHash);
    audit(d, { userId: u.id, ip: req.ip, action: 'auth.password_changed', entity: 'user', entityId: u.id });
    return { ok: true };
  });

  // ================================================================== POS

  router.get('/api/pos/bootstrap', device, pos, (req) => {
    const d = db();
    const u = getUser(req);
    const dev = getDevice(req);
    const shop = d.getSetting<ShopSettings>('shop', DEFAULT_SHOP);
    const billing = d.getSetting<BillingSettings>('billing', DEFAULT_BILLING);
    const sec = d.getSetting<SecuritySettings>('security', DEFAULT_SECURITY);
    const reg = dev.registerId ? d.get('SELECT * FROM registers WHERE id = ?', dev.registerId) : null;
    const session = dev.registerId ? openSessionFor(d, dev.registerId) : null;
    const opener = session ? d.get('SELECT full_name FROM users WHERE id = ?', session.opened_by) : null;
    return {
      user: u,
      device: dev,
      register: reg ? { id: reg.id, name: reg.name } : null,
      shop: { name: shop.name, address: shop.address, phone: shop.phone, gstin: shop.gstRegistered ? shop.gstin : '', gstRegistered: shop.gstRegistered },
      billing: { roundToRupee: billing.roundToRupee, quickTaxRateBp: shop.gstRegistered ? billing.quickTaxRateBp : 0, maxCashierDiscountPct: billing.maxCashierDiscountPct },
      paymentMethods: d.all('SELECT code, name, kind FROM payment_methods WHERE active = 1 ORDER BY sort, id')
        .filter((m) => m.code !== CREDIT_METHOD || hasPermission(u.role, u.permissions, 'pos.credit')),
      upi: (() => {
        const v = d.getSetting<UpiSettings>('upi', DEFAULT_UPI);
        const on = validUpiId(v.upiId);
        return { upiId: on ? v.upiId : '', payeeName: v.payeeName || shop.name, qrOnScreen: on && v.qrOnScreen, qrOnBill: on && v.qrOnBill, printReceiptAfterQrBill: v.printReceiptAfterQrBill };
      })(),
      drawer: session ? { open: true, openedAt: session.opened_at, openedBy: opener?.full_name ?? '' } : { open: false },
      shift: d.get('SELECT * FROM shifts WHERE user_id = ? AND ended_at IS NULL ORDER BY id DESC LIMIT 1', u.id) ?? null,
      idleMinutes: sec.posIdleMinutes,
      serverTime: nowIso(),
    };
  });

  const productCols = (withStock: boolean) =>
    `p.id, p.sku, p.barcode, p.name, p.unit, p.hsn, p.selling_price, p.tax_rate_bp, p.price_includes_tax, p.track_stock${withStock ? ', p.stock_milli, p.low_stock_milli' : ''}, COALESCE(c.name,'') category`;

  router.get('/api/pos/products', device, pos, (req) => {
    const d = db();
    const u = getUser(req);
    const q = (req.query.get('q') ?? '').trim().slice(0, 60);
    const withStock = hasPermission(u.role, u.permissions, 'pos.stock_view');
    const like = `%${q.replace(/[%_]/g, (m) => '\\' + m)}%`;
    return d.all(
      `SELECT ${productCols(withStock)} FROM products p LEFT JOIN categories c ON c.id = p.category_id
        WHERE p.active = 1 AND (?1 = '' OR p.name LIKE ?2 ESCAPE '\\' OR p.sku LIKE ?2 ESCAPE '\\' OR p.barcode = ?1)
        ORDER BY CASE WHEN p.barcode = ?1 OR p.sku = ?1 THEN 0 ELSE 1 END, p.name, p.selling_price, p.sku LIMIT 50`, q, like);
  });

  router.get('/api/pos/products/barcode/:code', device, pos, (req) => {
    const d = db();
    const u = getUser(req);
    const p = d.get(`SELECT ${productCols(hasPermission(u.role, u.permissions, 'pos.stock_view'))} FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.active = 1 AND (p.barcode = ?1 OR p.sku = ?1)`, req.params.code);
    if (!p) throw new ApiError(404, 'No product with that barcode');
    return p;
  });

  router.post('/api/pos/sales', device, pos, (req) => {
    const d = db();
    const { sale, duplicate } = createSale(d, actor(req), req.body ?? {});
    return { duplicate, sale: saleDetail(d, sale.id), receipt: receiptData(d, sale.id, false) };
  });

  router.post('/api/pos/upi-bill', device, pos, (req) => {
    const b = req.body ?? {};
    return { receipt: upiBill(db(), actor(req), { mode: b.mode, amount: b.amount, items: b.items, billDiscount: b.billDiscount, customer: b.customer, interstate: b.interstate }) };
  });

  router.get('/api/pos/sales/mine', device, pos, (req) => {
    const d = db();
    const daysBack = int(req.query.get('days'), 'days', { min: 1, max: 31, def: 1 });
    const since = new Date(Date.now() - (daysBack - 1) * 86400_000);
    return d.all(
      `SELECT s.id, s.bill_no, s.total, s.created_at, s.mode, s.change_returned,
              (SELECT GROUP_CONCAT(method_name, ' + ') FROM sale_payments p WHERE p.sale_id = s.id) methods,
              (SELECT COALESCE(SUM(amount),0) FROM refunds f WHERE f.sale_id = s.id AND f.status='approved') refunded,
              (SELECT COUNT(*) FROM refunds f WHERE f.sale_id = s.id AND f.status='pending') pending_refunds
         FROM sales s WHERE s.user_id = ? AND s.biz_date >= ? ORDER BY s.id DESC LIMIT 300`, getUser(req).id, bizDate(since));
  });

  const canSeeSale = (req: Req, s: Row) => {
    const u = getUser(req);
    if (!isAdminRole(u.role) && s.user_id !== u.id) throw new ApiError(403, 'You can only open your own bills. Search by bill number to request a refund.');
  };

  router.get('/api/pos/sales/lookup', device, pos, requirePerm('pos.refund_request'), (req) => {
    const d = db();
    const billNo = str(req.query.get('billNo'), 'Bill number', { max: 40 });
    const s = d.get('SELECT id FROM sales WHERE bill_no = ? COLLATE NOCASE', billNo);
    if (!s) throw new ApiError(404, 'No bill with that number');
    const detail = saleDetail(d, s.id);
    return { ...detail, refundable: refundableAmount(d, s.id) };
  });

  router.get('/api/pos/sales/:id', device, pos, (req) => {
    const d = db();
    const s = saleDetail(d, int(req.params.id, 'id'));
    if (!(s.creditor_id && hasPermission(getUser(req).role, getUser(req).permissions, 'pos.credit'))) canSeeSale(req, s);
    return { ...s, refundable: refundableAmount(d, s.id) };
  });

  /** Creates a print job. The first successful print is the original; later ones are duplicates and need permission. */
  const printJob = (req: Req) => {
    const d = db();
    const s = d.get('SELECT * FROM sales WHERE id = ?', int(req.params.id, 'id'));
    if (!s) throw new ApiError(404, 'Bill not found');
    const u = getUser(req);
    canSeeSale(req, s);
    const printed = d.get<{ n: number }>(`SELECT COUNT(*) n FROM receipt_prints WHERE sale_id = ? AND status = 'printed'`, s.id)!.n;
    const duplicate = printed > 0 || bool(req.body?.duplicate);
    if (duplicate && !hasPermission(u.role, u.permissions, 'pos.reprint')) throw new ApiError(403, 'Printing a duplicate receipt needs permission from the owner');
    const r = d.run('INSERT INTO receipt_prints(sale_id, user_id, device_id, kind, status, printer, created_at) VALUES (?,?,?,?,?,?,?)',
      s.id, u.id, req.ctx.device?.id ?? null, duplicate ? 'duplicate' : 'original', 'pending', str(req.body?.printer, 'printer', { optional: true, max: 80 }), nowIso());
    if (duplicate) audit(d, { userId: u.id, deviceId: req.ctx.device?.id, ip: req.ip, action: 'receipt.duplicate', entity: 'sale', entityId: s.bill_no });
    return { printId: r.lastInsertRowid, kind: duplicate ? 'duplicate' : 'original', receipt: receiptData(d, s.id, duplicate) };
  };
  const printResult = (req: Req) => {
    const d = db();
    const id = int(req.params.id, 'id');
    const p = d.get('SELECT * FROM receipt_prints WHERE id = ?', id);
    if (!p || p.user_id !== getUser(req).id) throw new ApiError(404, 'Print job not found');
    if (p.status !== 'pending') return { ok: true };
    const status = req.body?.status === 'printed' ? 'printed' : 'failed';
    d.run('UPDATE receipt_prints SET status = ?, error = ? WHERE id = ?', status, str(req.body?.error, 'error', { optional: true, max: 300 }), id);
    return { ok: true };
  };
  router.post('/api/pos/sales/:id/print-job', device, pos, printJob);
  router.post('/api/pos/prints/:id/result', device, pos, printResult);
  router.post('/api/admin/sales/:id/print-job', device, admin, printJob);
  router.post('/api/admin/prints/:id/result', device, admin, printResult);

  router.post('/api/pos/refunds', device, pos, requirePerm('pos.refund_request'), (req) => {
    const d = db();
    const b = req.body ?? {};
    const a = actor(req);
    // Optional on-the-spot approval by an owner/admin entering their own credentials at the counter.
    let approver: AuthUser | null = null;
    if (b.approver) {
      const row = d.get('SELECT * FROM users WHERE employee_code = ? OR username = ?', String(b.approver.code ?? ''), String(b.approver.code ?? ''));
      if (!row || !isAdminRole(row.role)) {
        audit(d, { ...{ userId: a.user.id, deviceId: a.device?.id, ip: req.ip }, action: 'refund.approver_invalid', severity: 'warning' });
        throw new ApiError(401, 'Approval must be given by the owner or an administrator');
      }
      const ok = checkLogin(d, req, row, String(b.approver.secret ?? ''), row.pin_hash && /^\d+$/.test(String(b.approver.secret ?? '')) ? 'pin_hash' : 'password_hash', 'refund-approval');
      approver = userFromRow(ok);
    }
    return d.tx(() => {
      const f = requestRefund(d, a, {
        idempotencyKey: b.idempotencyKey, saleId: int(b.saleId, 'Bill'), type: b.type, amount: b.amount === undefined ? undefined : Number(b.amount),
        method: String(b.method ?? ''), reason: String(b.reason ?? ''), restock: bool(b.restock), items: b.items,
      });
      if (approver && f.status === 'pending') return decideRefund(d, { user: approver, device: a.device, ip: req.ip }, f.id, true, 'Approved at counter');
      return f;
    });
  });

  router.get('/api/pos/refunds/mine', device, pos, (req) => {
    return db().all(
      `SELECT f.*, s.bill_no FROM refunds f JOIN sales s ON s.id = f.sale_id WHERE f.requested_by = ? ORDER BY f.id DESC LIMIT 50`, getUser(req).id);
  });

  router.get('/api/pos/drawer', device, pos, (req) => {
    const d = db();
    const dev = getDevice(req);
    if (!dev.registerId) return { open: false, register: null };
    const s = openSessionFor(d, dev.registerId);
    const u = getUser(req);
    const base = { register: d.get('SELECT id, name FROM registers WHERE id = ?', dev.registerId) };
    if (!s) return { ...base, open: false };
    const opener = d.get('SELECT full_name FROM users WHERE id = ?', s.opened_by);
    // Cashiers never see the cash totals: they count blind at closing time.
    return { ...base, open: true, sessionId: s.id, openedAt: s.opened_at, openedBy: opener?.full_name, ...(isAdminRole(u.role) ? { breakdown: cashBreakdown(d, s.id) } : {}) };
  });

  router.post('/api/pos/drawer/open', device, pos, requirePerm('pos.drawer_open'), (req) => {
    const dev = getDevice(req);
    if (!dev.registerId) throw new ApiError(400, 'This device is not assigned to a counter');
    const s = openCashSession(db(), actor(req), dev.registerId, money(req.body?.openingCash, 'Opening cash', { allowZero: true }));
    return { ok: true, sessionId: s.id };
  });

  router.post('/api/pos/drawer/close', device, pos, requirePerm('pos.drawer_close'), (req) => {
    const d = db();
    const dev = getDevice(req);
    const s = dev.registerId ? openSessionFor(d, dev.registerId) : null;
    if (!s) throw new ApiError(409, 'The drawer is not open');
    const closed = closeCashSession(d, actor(req), s.id, money(req.body?.countedCash, 'Counted cash', { allowZero: true }), str(req.body?.note, 'Note', { optional: true, max: 500 }));
    const u = getUser(req);
    return isAdminRole(u.role) ? { ok: true, session: closed } : { ok: true };
  });

  router.post('/api/pos/drawer/payout', device, pos, requirePerm('pos.cash_payout'), (req) => {
    const d = db();
    const dev = getDevice(req);
    const a = actor(req);
    return d.tx(() => {
      const s = dev.registerId ? openSessionFor(d, dev.registerId) : null;
      if (!s) throw new ApiError(409, 'The drawer must be open to pay cash out of it');
      const amount = money(req.body?.amount, 'Amount');
      if (cashBreakdown(d, s.id).expectedCash < amount) throw new ApiError(400, 'Not enough cash expected in the drawer');
      const cat = d.get('SELECT * FROM expense_categories WHERE id = ? AND active = 1', int(req.body?.categoryId, 'Category'));
      if (!cat) throw new ApiError(400, 'Choose an expense category');
      const description = str(req.body?.description, 'Description', { max: 300 });
      const r = d.run(`INSERT INTO expenses(category_id, amount, description, method_code, kind, expense_date, responsible, recorded_by, cash_session_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)`,
        cat.id, amount, description, 'cash', 'cash', bizDate(), a.user.fullName, a.user.id, s.id, nowIso());
      audit(d, { userId: a.user.id, deviceId: a.device?.id, ip: req.ip, action: 'expense.create', entity: 'expense', entityId: r.lastInsertRowid, details: { amount, category: cat.name, fromDrawer: true }, severity: 'warning' });
      return { ok: true, id: r.lastInsertRowid };
    });
  });

  router.get('/api/pos/expense-categories', device, pos, () => db().all('SELECT id, name FROM expense_categories WHERE active = 1 ORDER BY name'));

  router.post('/api/pos/shift/end', device, pos, (req) => {
    const d = db();
    const u = getUser(req);
    d.tx(() => {
      const s = d.get('SELECT * FROM shifts WHERE user_id = ? AND ended_at IS NULL', u.id);
      if (s) {
        d.run(`UPDATE shifts SET ended_at = ?, end_reason = 'Ended by employee' WHERE id = ?`, nowIso(), s.id);
        audit(d, { userId: u.id, deviceId: req.ctx.device?.id, ip: req.ip, action: 'shift.end', entity: 'shift', entityId: s.id });
      }
      d.run('UPDATE sessions SET revoked = 1 WHERE token_hash = ?', req.ctx.sessionHash);
    });
    return { ok: true };
  });

  // ================================================================== ADMIN: dashboard & sales

  router.get('/api/admin/dashboard', device, admin, (req) => dashboard(db(), parseRange(req.query)));

  router.get('/api/admin/sales', device, admin, (req) => {
    const d = db();
    const r = parseRange(req.query);
    const q = (req.query.get('q') ?? '').trim();
    const emp = Number(req.query.get('employee') ?? 0) || 0;
    const method = req.query.get('method') ?? '';
    const page = int(req.query.get('page'), 'page', { min: 1, def: 1 });
    const per = 100;
    const where = `s.biz_date BETWEEN ?1 AND ?2 AND (?3 = '' OR s.bill_no LIKE '%' || ?3 || '%' OR s.customer_name LIKE '%' || ?3 || '%' OR s.customer_phone LIKE '%' || ?3 || '%')
      AND (?4 = 0 OR s.user_id = ?4) AND (?5 = '' OR EXISTS (SELECT 1 FROM sale_payments p WHERE p.sale_id = s.id AND p.method_code = ?5))`;
    const total = d.get<Row>(`SELECT COUNT(*) n, COALESCE(SUM(total),0) v FROM sales s WHERE ${where}`, r.from, r.to, q, emp, method)!;
    const rows = d.all(
      `SELECT s.id, s.bill_no, s.created_at, s.total, s.amount_received, s.change_returned, s.mode, s.customer_name, u.full_name employee, u.employee_code, rg.name register,
              (SELECT GROUP_CONCAT(method_name, ' + ') FROM sale_payments p WHERE p.sale_id = s.id) methods,
              (SELECT COALESCE(SUM(amount),0) FROM refunds f WHERE f.sale_id = s.id AND f.status='approved') refunded
         FROM sales s JOIN users u ON u.id = s.user_id JOIN registers rg ON rg.id = s.register_id WHERE ${where} ORDER BY s.id DESC LIMIT ${per} OFFSET ${(page - 1) * per}`,
      r.from, r.to, q, emp, method);
    return { rows, count: total.n, sum: total.v, page, pages: Math.max(1, Math.ceil(total.n / per)) };
  });

  router.get('/api/admin/sales/:id', device, admin, (req) => {
    const d = db();
    const s = saleDetail(d, int(req.params.id, 'id'));
    return { ...s, refundable: refundableAmount(d, s.id) };
  });

  // ================================================================== ADMIN: refunds / approvals

  router.get('/api/admin/refunds', device, admin, (req) => {
    const status = req.query.get('status') ?? '';
    return db().all(
      `SELECT f.*, s.bill_no, s.total sale_total, s.created_at sale_created_at, ru.full_name requested_by_name, du.full_name decided_by_name, rg.name register_name
         FROM refunds f JOIN sales s ON s.id = f.sale_id JOIN users ru ON ru.id = f.requested_by LEFT JOIN users du ON du.id = f.decided_by LEFT JOIN registers rg ON rg.id = f.register_id
        WHERE (?1 = '' OR f.status = ?1) ORDER BY CASE f.status WHEN 'pending' THEN 0 ELSE 1 END, f.id DESC LIMIT 300`, status);
  });

  router.post('/api/admin/refunds/:id/decide', device, admin, (req) => {
    return decideRefund(db(), actor(req), int(req.params.id, 'id'), bool(req.body?.approve), str(req.body?.note, 'Note', { optional: true, max: 300 }));
  });

  router.post('/api/admin/refunds', device, admin, (req) => {
    const d = db();
    const b = req.body ?? {};
    const a = actor(req);
    return d.tx(() => {
      const f = requestRefund(d, a, { idempotencyKey: b.idempotencyKey, saleId: int(b.saleId, 'Bill'), type: b.type, amount: b.amount, method: String(b.method ?? ''), reason: String(b.reason ?? ''), restock: bool(b.restock), items: b.items });
      if (b.registerId) {
        // Admin chooses which counter's drawer pays a cash refund. Pending → update before decision is allowed.
        d.run('UPDATE refunds SET register_id = ? WHERE id = ? AND status = ?', int(b.registerId, 'Counter'), f.id, 'pending');
      }
      return f.status === 'pending' ? decideRefund(d, a, f.id, true, 'Issued by administrator') : f;
    });
  });

  // ================================================================== ADMIN: cash

  router.get('/api/admin/cash/sessions', device, admin, (req) => {
    const d = db();
    const r = parseRange(req.query);
    const rows = d.all(
      `SELECT cs.*, rg.name register_name, ou.full_name opened_by_name, cu.full_name closed_by_name FROM cash_sessions cs JOIN registers rg ON rg.id = cs.register_id
         JOIN users ou ON ou.id = cs.opened_by LEFT JOIN users cu ON cu.id = cs.closed_by
        WHERE cs.status = 'open' OR cs.biz_date BETWEEN ? AND ? ORDER BY cs.status = 'open' DESC, cs.id DESC`, r.from, r.to);
    return rows.map((s) => ({ ...s, breakdown: cashBreakdown(d, s.id) }));
  });

  router.get('/api/admin/cash/sessions/:id', device, admin, (req) => {
    const d = db();
    const id = int(req.params.id, 'id');
    const s = d.get(`SELECT cs.*, rg.name register_name, ou.full_name opened_by_name, cu.full_name closed_by_name FROM cash_sessions cs JOIN registers rg ON rg.id = cs.register_id
       JOIN users ou ON ou.id = cs.opened_by LEFT JOIN users cu ON cu.id = cs.closed_by WHERE cs.id = ?`, id);
    if (!s) throw new ApiError(404, 'Cash session not found');
    return {
      ...s,
      breakdown: cashBreakdown(d, id),
      movements: d.all('SELECT m.*, u.full_name user_name FROM cash_movements m JOIN users u ON u.id = m.user_id WHERE cash_session_id = ? ORDER BY m.id', id),
      expenses: d.all('SELECT e.*, c.name category, u.full_name recorded_by_name FROM expenses e JOIN expense_categories c ON c.id = e.category_id JOIN users u ON u.id = e.recorded_by WHERE cash_session_id = ? ORDER BY e.id', id),
      refunds: d.all(`SELECT f.*, s.bill_no FROM refunds f JOIN sales s ON s.id = f.sale_id WHERE f.cash_session_id = ? ORDER BY f.id`, id),
      creditPayments: d.all(`SELECT cp.created_at, cp.amount, cp.voided, c.name FROM credit_payments cp JOIN creditors c ON c.id = cp.creditor_id WHERE cp.cash_session_id = ? AND cp.voided = 0 ORDER BY cp.id`, id),
      sales: d.get<Row>(`SELECT COUNT(*) n, COALESCE(SUM(total),0) v FROM sales WHERE cash_session_id = ?`, id),
    };
  });

  router.post('/api/admin/cash/sessions', device, admin, (req) => {
    const s = openCashSession(db(), actor(req), int(req.body?.registerId, 'Counter'), money(req.body?.openingCash, 'Opening cash', { allowZero: true }));
    return s;
  });

  router.post('/api/admin/cash/sessions/:id/close', device, admin, (req) =>
    closeCashSession(db(), actor(req), int(req.params.id, 'id'), money(req.body?.countedCash, 'Counted cash', { allowZero: true }), str(req.body?.note, 'Note', { optional: true, max: 500 })));

  router.post('/api/admin/cash/movements', device, admin, (req) => {
    const type = req.body?.type;
    if (type !== 'withdrawal' && type !== 'deposit') throw new ApiError(400, 'Choose withdrawal or deposit');
    const u = getUser(req);
    return addCashMovement(db(), actor(req), int(req.body?.sessionId, 'Cash session'), type, money(req.body?.amount, 'Amount'), str(req.body?.reason, 'Reason', { max: 300 }), u.id);
  });

  // ================================================================== ADMIN: expenses

  router.get('/api/admin/expense-categories', device, admin, () => db().all('SELECT * FROM expense_categories ORDER BY active DESC, name'));
  router.post('/api/admin/expense-categories', device, admin, (req) => {
    const d = db();
    const r = d.run('INSERT INTO expense_categories(name) VALUES (?)', str(req.body?.name, 'Name', { max: 60 }));
    audit(d, { userId: getUser(req).id, ip: req.ip, action: 'expense_category.create', entityId: r.lastInsertRowid });
    return { id: r.lastInsertRowid };
  });
  router.put('/api/admin/expense-categories/:id', device, admin, (req) => {
    const d = db();
    d.run('UPDATE expense_categories SET name = ?, active = ? WHERE id = ?', str(req.body?.name, 'Name', { max: 60 }), bool(req.body?.active) ? 1 : 0, int(req.params.id, 'id'));
    return { ok: true };
  });

  router.get('/api/admin/expenses', device, admin, (req) => {
    const r = parseRange(req.query);
    return db().all(
      `SELECT e.*, c.name category, u.full_name recorded_by_name, vu.full_name voided_by_name, rg.name register_name FROM expenses e
         JOIN expense_categories c ON c.id = e.category_id JOIN users u ON u.id = e.recorded_by LEFT JOIN users vu ON vu.id = e.voided_by
         LEFT JOIN cash_sessions cs ON cs.id = e.cash_session_id LEFT JOIN registers rg ON rg.id = cs.register_id
        WHERE e.expense_date BETWEEN ? AND ? ORDER BY e.expense_date DESC, e.id DESC`, r.from, r.to);
  });

  router.post('/api/admin/expenses', device, admin, (req) => {
    const d = db();
    const b = req.body ?? {};
    const a = actor(req);
    const amount = money(b.amount, 'Amount');
    const method = d.get('SELECT * FROM payment_methods WHERE code = ?', String(b.method ?? 'cash'));
    if (!method || method.code === CREDIT_METHOD) throw new ApiError(400, 'Choose a payment method');
    const cat = d.get('SELECT * FROM expense_categories WHERE id = ?', int(b.categoryId, 'Category'));
    if (!cat) throw new ApiError(400, 'Choose a category');
    const date = b.date ? dateStr(b.date, 'Date') : bizDate();
    const description = str(b.description, 'Description', { max: 300 });
    const responsible = str(b.responsible, 'Responsible person', { optional: true, max: 80 }) || a.user.fullName;
    let receiptFile: string | null = null;
    if (b.receipt?.dataBase64) {
      const ext = String(b.receipt.filename ?? '').toLowerCase().match(/\.(jpg|jpeg|png|pdf|webp)$/)?.[1];
      if (!ext) throw new ApiError(400, 'Receipt must be a JPG, PNG, WEBP or PDF file');
      const buf = Buffer.from(String(b.receipt.dataBase64), 'base64');
      if (buf.length > 8 * 1024 * 1024) throw new ApiError(400, 'Receipt file is larger than 8 MB');
      const dir = path.join(ctx.dataDir, 'receipts');
      fs.mkdirSync(dir, { recursive: true });
      receiptFile = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
      fs.writeFileSync(path.join(dir, receiptFile), buf);
    }
    return d.tx(() => {
      let sessionId: number | null = null;
      if (method.kind === 'cash' && b.fromDrawerRegisterId) {
        const s = openSessionFor(d, int(b.fromDrawerRegisterId, 'Counter'));
        if (!s) throw new ApiError(409, 'That counter\'s drawer is not open');
        if (cashBreakdown(d, s.id).expectedCash < amount) throw new ApiError(400, 'Not enough cash expected in that drawer');
        sessionId = s.id;
      }
      const r = d.run(`INSERT INTO expenses(category_id, amount, description, method_code, kind, expense_date, responsible, recorded_by, cash_session_id, receipt_file, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
        cat.id, amount, description, method.code, method.kind, date, responsible, a.user.id, sessionId, receiptFile, nowIso());
      audit(d, { userId: a.user.id, deviceId: a.device?.id, ip: req.ip, action: 'expense.create', entity: 'expense', entityId: r.lastInsertRowid, details: { amount, category: cat.name, method: method.code, fromDrawer: !!sessionId } });
      return { id: r.lastInsertRowid };
    });
  });

  router.post('/api/admin/expenses/:id/void', device, admin, (req) => {
    const d = db();
    const id = int(req.params.id, 'id');
    const reason = str(req.body?.reason, 'Reason', { min: 3, max: 300 });
    return d.tx(() => {
      const e = d.get('SELECT * FROM expenses WHERE id = ?', id);
      if (!e) throw new ApiError(404, 'Expense not found');
      if (e.voided) throw new ApiError(409, 'Already voided');
      if (e.cash_session_id) {
        const s = d.get('SELECT status FROM cash_sessions WHERE id = ?', e.cash_session_id);
        if (s?.status === 'closed') throw new ApiError(409, 'This expense was paid from a drawer that is already closed and reconciled. Record a cash deposit instead.');
      }
      d.run('UPDATE expenses SET voided = 1, void_reason = ?, voided_by = ?, voided_at = ? WHERE id = ?', reason, getUser(req).id, nowIso(), id);
      audit(d, { userId: getUser(req).id, ip: req.ip, action: 'expense.void', entity: 'expense', entityId: id, details: { amount: e.amount, reason }, severity: 'warning' });
      return { ok: true };
    });
  });

  router.get('/api/admin/expenses/:id/receipt', device, admin, (req) => {
    const e = db().get('SELECT receipt_file FROM expenses WHERE id = ?', int(req.params.id, 'id'));
    if (!e?.receipt_file) throw new ApiError(404, 'No receipt attached');
    const file = path.join(ctx.dataDir, 'receipts', path.basename(e.receipt_file));
    if (!fs.existsSync(file)) throw new ApiError(404, 'Receipt file is missing');
    const ext = path.extname(file).slice(1);
    const type = ext === 'pdf' ? 'application/pdf' : ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
    return raw(type, fs.readFileSync(file));
  });

  // ================================================================== credit customers

  const creditorFields = (b: any) => [str(b?.name, 'Name', { max: 80 }), str(b?.phone, 'Phone', { optional: true, max: 30 }), str(b?.note, 'Note', { optional: true, max: 300 })] as const;
  const creditPayment = (req: Req, registerId: number | null) => receiveCreditPayment(db(), actor(req), int(req.params.id, 'id'), {
    idempotencyKey: String(req.body?.idempotencyKey ?? ''), amount: money(req.body?.amount, 'Amount'), method: String(req.body?.method ?? ''),
    saleId: optId(req.body?.saleId, 'Bill'), registerId, note: str(req.body?.note, 'Note', { optional: true, max: 300 }),
  });

  // Billing screen: names and what each customer owes, for staff with the credit permission. Never the shop's total.
  const credit = requirePerm('pos.credit');
  router.get('/api/pos/creditors', device, pos, credit, (req) => listCreditors(db(), (req.query.get('q') ?? '').trim().slice(0, 60)).slice(0, 200)
    .map((c) => ({ id: c.id, name: c.name, phone: c.phone, pending: c.pending, unpaid_bills: c.unpaid_bills })));
  router.get('/api/pos/creditors/:id', device, pos, credit, (req) => {
    const c = creditorDetail(db(), int(req.params.id, 'id'));
    return { id: c.id, name: c.name, phone: c.phone, pending: c.pending, bills: c.bills };
  });
  router.post('/api/pos/creditors', device, pos, credit, (req) => {
    const c = createCreditor(db(), actor(req), ...creditorFields(req.body));
    return { id: c.id, name: c.name, phone: c.phone, pending: 0, unpaid_bills: 0 };
  });
  router.post('/api/pos/creditors/:id/payments', device, pos, credit, (req) => {
    const reg = getDevice(req).registerId;
    if (!reg) throw new ApiError(400, 'This device is not assigned to a counter');
    const p = creditPayment(req, reg);
    return { ok: true, id: p.id, pending: creditorDetail(db(), p.creditor_id).pending };
  });

  router.get('/api/admin/creditors', device, admin, (req) => listCreditors(db(), (req.query.get('q') ?? '').trim()));
  router.get('/api/admin/creditors/:id', device, admin, (req) => creditorDetail(db(), int(req.params.id, 'id')));
  router.post('/api/admin/creditors', device, admin, (req) => createCreditor(db(), actor(req), ...creditorFields(req.body)));
  router.put('/api/admin/creditors/:id', device, admin, (req) => updateCreditor(db(), actor(req), int(req.params.id, 'id'), ...creditorFields(req.body)));
  router.post('/api/admin/creditors/:id/delete', device, admin, (req) => { deleteCreditor(db(), actor(req), int(req.params.id, 'id')); return { ok: true }; });
  router.post('/api/admin/creditors/:id/payments', device, admin, (req) => creditPayment(req, optId(req.body?.registerId, 'Counter')));
  router.post('/api/admin/credit-payments/:id/void', device, admin, (req) => {
    voidCreditPayment(db(), actor(req), int(req.params.id, 'id'), str(req.body?.reason, 'Reason', { min: 3, max: 300 }));
    return { ok: true };
  });

  // ================================================================== assistant (owner dashboard only)

  /** Understands a typed request. It only reads and plans: changes are made by the dashboard through the normal, checked and audited requests. */
  router.post('/api/admin/assistant', device, admin, (req) => ask(db(), str(req.body?.text, 'Message', { max: 500 }), req.body?.context ?? null));

  // ================================================================== ADMIN: inventory

  router.get('/api/admin/categories', device, admin, () => db().all('SELECT * FROM categories ORDER BY name'));
  router.post('/api/admin/categories', device, admin, (req) => ({ id: db().run('INSERT INTO categories(name) VALUES (?)', str(req.body?.name, 'Name', { max: 60 })).lastInsertRowid }));

  router.get('/api/admin/suppliers', device, admin, () => db().all('SELECT * FROM suppliers ORDER BY active DESC, name'));
  const supplierFields = (b: any) => [
    str(b.name, 'Name', { max: 100 }), str(b.phone, 'Phone', { optional: true, max: 30 }), str(b.email, 'Email', { optional: true, max: 100 }),
    str(b.gstin, 'GSTIN', { optional: true, max: 15 }).toUpperCase(), str(b.address, 'Address', { optional: true, max: 300 }),
  ] as const;
  router.post('/api/admin/suppliers', device, admin, (req) => {
    const f = supplierFields(req.body ?? {});
    return { id: db().run('INSERT INTO suppliers(name, phone, email, gstin, address, created_at) VALUES (?,?,?,?,?,?)', ...f, nowIso()).lastInsertRowid };
  });
  router.put('/api/admin/suppliers/:id', device, admin, (req) => {
    const f = supplierFields(req.body ?? {});
    db().run('UPDATE suppliers SET name=?, phone=?, email=?, gstin=?, address=?, active=? WHERE id = ?', ...f, bool(req.body?.active ?? true) ? 1 : 0, int(req.params.id, 'id'));
    return { ok: true };
  });

  router.get('/api/admin/products', device, admin, (req) => {
    const q = (req.query.get('q') ?? '').trim();
    const deleted = req.query.get('deleted') === '1' ? 1 : 0;
    return db().all(
      `SELECT p.*, COALESCE(c.name,'') category, COALESCE(s.name,'') supplier FROM products p LEFT JOIN categories c ON c.id = p.category_id LEFT JOIN suppliers s ON s.id = p.supplier_id
        WHERE (p.deleted_at IS NOT NULL) = ?2
          AND (?1 = '' OR p.name LIKE '%' || ?1 || '%' OR p.sku LIKE '%' || ?1 || '%' OR p.deleted_sku LIKE '%' || ?1 || '%' OR p.barcode = ?1)
        ORDER BY ${deleted ? 'p.deleted_at DESC' : 'p.active DESC, p.name'} LIMIT 2000`, q, deleted);
  });

  const productFields = (b: any) => {
    const rate = int(b.taxRateBp, 'GST rate', { min: 0, max: 10000, def: 0 });
    return {
      sku: str(b.sku, 'SKU', { max: 40 }),
      barcode: str(b.barcode, 'Barcode', { optional: true, max: 60 }) || null,
      name: str(b.name, 'Product name', { max: 120 }),
      category_id: optId(b.categoryId, 'Category'),
      supplier_id: optId(b.supplierId, 'Supplier'),
      hsn: str(b.hsn, 'HSN', { optional: true, max: 10 }),
      unit: str(b.unit, 'Unit', { optional: true, max: 10 }) || 'pcs',
      purchase_price: money(b.purchasePrice, 'Purchase price', { allowZero: true, optional: true }),
      selling_price: money(b.sellingPrice, 'Selling price', { allowZero: true }),
      tax_rate_bp: rate,
      price_includes_tax: bool(b.priceIncludesTax ?? true) ? 1 : 0,
      track_stock: bool(b.trackStock ?? true) ? 1 : 0,
      low_stock_milli: int(b.lowStockMilli, 'Low stock level', { min: 0, def: 0 }),
      active: bool(b.active ?? true) ? 1 : 0,
    };
  };

  router.post('/api/admin/products', device, admin, (req) => {
    const d = db();
    const f = productFields(req.body ?? {});
    const opening = int(req.body?.openingStockMilli, 'Opening stock', { min: 0, def: 0 });
    return d.tx(() => {
      const now = nowIso();
      const r = d.run(`INSERT INTO products(sku, barcode, name, category_id, supplier_id, hsn, unit, purchase_price, selling_price, tax_rate_bp, price_includes_tax, track_stock, low_stock_milli, active, stock_milli, created_at, updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?)`, f.sku, f.barcode, f.name, f.category_id, f.supplier_id, f.hsn, f.unit, f.purchase_price, f.selling_price, f.tax_rate_bp, f.price_includes_tax, f.track_stock, f.low_stock_milli, f.active, now, now);
      if (opening > 0) moveStock(d, getUser(req).id, r.lastInsertRowid, 'opening', opening, 'product', r.lastInsertRowid, 'Opening stock');
      audit(d, { userId: getUser(req).id, ip: req.ip, action: 'product.create', entity: 'product', entityId: f.sku, details: { price: f.selling_price } });
      return { id: r.lastInsertRowid };
    });
  });

  router.put('/api/admin/products/:id', device, admin, (req) => {
    const d = db();
    const id = int(req.params.id, 'id');
    const f = productFields(req.body ?? {});
    return d.tx(() => {
      const old = d.get('SELECT * FROM products WHERE id = ?', id);
      if (!old) throw new ApiError(404, 'Product not found');
      if (old.deleted_at) throw new ApiError(409, 'This product is deleted. Restore it first.');
      d.run(`UPDATE products SET sku=?, barcode=?, name=?, category_id=?, supplier_id=?, hsn=?, unit=?, purchase_price=?, selling_price=?, tax_rate_bp=?, price_includes_tax=?, track_stock=?, low_stock_milli=?, active=?, updated_at=? WHERE id = ?`,
        f.sku, f.barcode, f.name, f.category_id, f.supplier_id, f.hsn, f.unit, f.purchase_price, f.selling_price, f.tax_rate_bp, f.price_includes_tax, f.track_stock, f.low_stock_milli, f.active, nowIso(), id);
      const changed: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(f)) if (old[k] !== v) changed[k] = { from: old[k], to: v };
      audit(d, { userId: getUser(req).id, ip: req.ip, action: 'product.update', entity: 'product', entityId: f.sku, details: changed });
      return { ok: true };
    });
  });

  // Existing stock from a spreadsheet: check first (apply=false), then import (apply=true).
  router.post('/api/admin/products/import', device, admin, (req) => {
    const b = req.body ?? {};
    const existing = b.existing === 'set' ? 'set' : 'add';
    let cells: { name: string; cells: string[][] }[];
    if (typeof b.fileBase64 === 'string' && b.fileBase64) {
      const buf = Buffer.from(b.fileBase64, 'base64');
      const name = String(b.fileName ?? '').toLowerCase();
      if (name.endsWith('.xls')) throw new ApiError(400, 'Old Excel files (.xls) cannot be read. In Excel use File → Save As → Excel Workbook (.xlsx), or CSV.');
      cells = name.endsWith('.xlsx') || buf.subarray(0, 2).toString('latin1') === 'PK'
        ? readXlsxSheets(buf).map((s) => ({ name: s.name, cells: s.rows }))
        : [{ name: '', cells: parseDelimited(buf.toString('utf8')) }];
    } else if (typeof b.text === 'string' && b.text.trim()) {
      if (b.text.length > 10_000_000) throw new ApiError(413, 'Too much text');
      cells = [{ name: '', cells: parseDelimited(b.text) }];
    } else throw new ApiError(400, 'Choose a file or paste the rows');
    return importStock(db(), getUser(req), req.ip, cells, { existing, apply: bool(b.apply) });
  });

  router.get('/api/admin/products/import-template', device, admin, (req) => {
    const ex = [
      { name: 'Example: Basmati Rice 5kg', sku: 'RICE5', barcode: '8901234567890', category: 'Grocery', unit: 'bag', sellingPrice: 52500, purchasePrice: 45000, gst: 5, hsn: '1006', includesGst: 'Yes', stock: 12, lowStock: 3 },
      { name: 'Example: Loose sugar', sku: '', barcode: '', category: 'Grocery', unit: 'kg', sellingPrice: 4500, purchasePrice: 3900, gst: 0, hsn: '', includesGst: 'Yes', stock: 25.5, lowStock: 5 },
    ];
    const moneyCols = new Set(['sellingPrice', 'purchasePrice']);
    const report = {
      title: 'ShopPOS - existing stock',
      subtitle: 'One row per product. Keep the column names. Rows starting with "Example:" are not imported - replace them with your products. Only Product name, Selling price and Stock are required.',
      columns: TEMPLATE_FIELDS.map((f) => ({ key: f, label: TEMPLATE_HEADINGS[f], type: moneyCols.has(f) ? 'money' as const : f === 'stock' || f === 'lowStock' || f === 'gst' ? 'number' as const : 'text' as const })),
      rows: ex as Record<string, any>[],
      summary: [],
    };
    if (req.query.get('format') === 'csv') return raw('text/csv; charset=utf-8', toCsv(report as any), 'shoppos-stock-template.csv');
    return raw('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', toXlsx(report as any), 'shoppos-stock-template.xlsx');
  });

  /** Changes several SKU codes at once (all or none), so two products can also swap codes. */
  router.post('/api/admin/products/skus', device, admin, (req) => {
    const d = db();
    const list = Array.isArray(req.body?.changes) ? req.body.changes : [];
    if (!list.length || list.length > 2000) throw new ApiError(400, 'No SKU codes to change');
    const changes: { id: number; sku: string }[] = list.map((c: any) => ({ id: int(c?.id, 'Product'), sku: str(c?.sku, 'SKU', { max: 40 }) }));
    return d.tx(() => {
      const old = changes.map((c) => {
        const p = d.get('SELECT id, sku, name FROM products WHERE id = ? AND deleted_at IS NULL', c.id);
        if (!p) throw new ApiError(404, 'Product not found');
        return p;
      });
      // Free the old codes first, then give out the new ones.
      for (const c of changes) d.run('UPDATE products SET sku = ? WHERE id = ?', `~moving~${c.id}`, c.id);
      changes.forEach((c, i) => {
        const used = d.get('SELECT name FROM products WHERE sku = ? COLLATE NOCASE', c.sku);
        if (used) throw new ApiError(409, `SKU ${c.sku} is already used by "${used.name}"`);
        d.run('UPDATE products SET sku = ?, updated_at = ? WHERE id = ?', c.sku, nowIso(), c.id);
        audit(d, { userId: getUser(req).id, ip: req.ip, action: 'product.sku_change', entity: 'product', entityId: c.sku, details: { name: old[i].name, from: old[i].sku, to: c.sku } });
      });
      return { ok: true, changed: changes.length };
    });
  });

  router.post('/api/admin/products/:id/adjust', device, admin, (req) => {
    const d = db();
    const id = int(req.params.id, 'id');
    const reason = str(req.body?.reason, 'Reason', { min: 3, max: 300 });
    return d.tx(() => {
      const p = d.get('SELECT * FROM products WHERE id = ?', id);
      if (!p) throw new ApiError(404, 'Product not found');
      if (p.deleted_at) throw new ApiError(409, 'This product is deleted. Restore it first.');
      const delta = req.body?.newQtyMilli !== undefined ? int(req.body.newQtyMilli, 'New quantity', { min: 0 }) - p.stock_milli : int(req.body?.deltaMilli, 'Quantity change');
      if (delta === 0) throw new ApiError(400, 'No change in quantity');
      const bal = moveStock(d, getUser(req).id, id, 'adjustment', delta, 'adjustment', null, reason);
      audit(d, { userId: getUser(req).id, ip: req.ip, action: 'stock.adjust', entity: 'product', entityId: p.sku, details: { delta, balance: bal, reason }, severity: 'warning' });
      return { balance: bal };
    });
  });

  /**
   * Deletes a product from the inventory. The row stays (past bills, stock history and purchases refer to it and
   * can never change), but it disappears from Inventory, billing and stock reports, and its SKU and barcode are freed.
   */
  router.post('/api/admin/products/:id/delete', device, admin, (req) => {
    const d = db();
    const id = int(req.params.id, 'id');
    return d.tx(() => {
      const p = d.get('SELECT * FROM products WHERE id = ?', id);
      if (!p) throw new ApiError(404, 'Product not found');
      if (p.deleted_at) return { ok: true };
      d.run(`UPDATE products SET deleted_at = ?, deleted_sku = sku, deleted_barcode = barcode, sku = ?, barcode = NULL, active = 0, updated_at = ? WHERE id = ?`,
        nowIso(), `~deleted-${id}`, nowIso(), id);
      audit(d, { userId: getUser(req).id, ip: req.ip, action: 'product.delete', entity: 'product', entityId: p.sku,
        details: { name: p.name, stockMilli: p.stock_milli, reason: str(req.body?.reason, 'Reason', { optional: true, max: 200 }) }, severity: 'warning' });
      return { ok: true };
    });
  });

  router.post('/api/admin/products/:id/restore', device, admin, (req) => {
    const d = db();
    const id = int(req.params.id, 'id');
    return d.tx(() => {
      const p = d.get('SELECT * FROM products WHERE id = ?', id);
      if (!p) throw new ApiError(404, 'Product not found');
      if (!p.deleted_at) return { ok: true };
      const skuUser = d.get('SELECT name FROM products WHERE sku = ? COLLATE NOCASE AND id <> ?', p.deleted_sku, id);
      if (skuUser) throw new ApiError(409, `The SKU ${p.deleted_sku} is now used by "${skuUser.name}". Change that product's SKU first.`);
      const bcUser = p.deleted_barcode ? d.get('SELECT name FROM products WHERE barcode = ? AND id <> ?', p.deleted_barcode, id) : null;
      if (bcUser) throw new ApiError(409, `The barcode ${p.deleted_barcode} is now used by "${bcUser.name}". Change that product's barcode first.`);
      d.run('UPDATE products SET sku = deleted_sku, barcode = deleted_barcode, deleted_at = NULL, deleted_sku = NULL, deleted_barcode = NULL, active = 1, updated_at = ? WHERE id = ?', nowIso(), id);
      audit(d, { userId: getUser(req).id, ip: req.ip, action: 'product.restore', entity: 'product', entityId: p.deleted_sku, details: { name: p.name } });
      return { ok: true };
    });
  });

  /**
   * "Fill in prices & stock": sets a product's cost, selling price and counted stock in one step.
   * Fields left out (or null) are not changed. A stock change is recorded as an adjustment, so history stays complete.
   */
  router.post('/api/admin/products/:id/fill', device, admin, (req) => {
    const d = db();
    const id = int(req.params.id, 'id');
    const b = req.body ?? {};
    const given = (k: string) => b[k] !== undefined && b[k] !== null && b[k] !== '';
    const purchase = given('purchasePrice') ? money(b.purchasePrice, 'Cost price', { allowZero: true }) : null;
    const selling = given('sellingPrice') ? money(b.sellingPrice, 'Selling price') : null;
    const stock = given('stockMilli') ? int(b.stockMilli, 'Stock', { min: 0, max: 1_000_000_000_000 }) : null;
    if (purchase === null && selling === null && stock === null) throw new ApiError(400, 'Nothing to save');
    const u = getUser(req);
    return d.tx(() => {
      const p = d.get('SELECT * FROM products WHERE id = ?', id);
      if (!p) throw new ApiError(404, 'Product not found');
      if (p.deleted_at) throw new ApiError(409, 'This product is deleted. Restore it first.');
      const changed: Record<string, unknown> = {};
      if (purchase !== null && purchase !== p.purchase_price) changed.purchase_price = { from: p.purchase_price, to: purchase };
      if (selling !== null && selling !== p.selling_price) changed.selling_price = { from: p.selling_price, to: selling };
      if (Object.keys(changed).length) {
        d.run('UPDATE products SET purchase_price = ?, selling_price = ?, updated_at = ? WHERE id = ?', purchase ?? p.purchase_price, selling ?? p.selling_price, nowIso(), id);
        audit(d, { userId: u.id, ip: req.ip, action: 'product.update', entity: 'product', entityId: p.sku, details: changed });
      }
      let balance = p.stock_milli;
      if (stock !== null && stock !== p.stock_milli) {
        if (!p.track_stock) throw new ApiError(400, 'Stock tracking is off for this product (turn it on in Edit first)');
        const delta = stock - p.stock_milli;
        const first = !d.get('SELECT 1 x FROM stock_movements WHERE product_id = ?', id);
        balance = moveStock(d, u.id, id, first ? 'opening' : 'adjustment', delta, 'adjustment', null, first ? 'Opening stock' : 'Stock count');
        audit(d, { userId: u.id, ip: req.ip, action: 'stock.adjust', entity: 'product', entityId: p.sku, details: { delta, balance, reason: 'Fill in prices & stock' }, severity: first ? 'info' : 'warning' });
      }
      return { ok: true, product: d.get('SELECT id, sku, name, purchase_price, selling_price, stock_milli FROM products WHERE id = ?', id) };
    });
  });

  router.get('/api/admin/products/:id/movements', device, admin, (req) =>
    db().all('SELECT m.*, u.full_name user_name FROM stock_movements m JOIN users u ON u.id = m.user_id WHERE product_id = ? ORDER BY m.id DESC LIMIT 500', int(req.params.id, 'id')));

  router.get('/api/admin/purchases', device, admin, (req) => {
    const r = parseRange(req.query);
    const d = db();
    const rows = d.all(`SELECT pu.*, COALESCE(s.name,'') supplier, u.full_name user_name FROM purchases pu LEFT JOIN suppliers s ON s.id = pu.supplier_id JOIN users u ON u.id = pu.user_id WHERE pu.purchase_date BETWEEN ? AND ? ORDER BY pu.id DESC`, r.from, r.to);
    for (const p of rows) p.items = d.all('SELECT pi.*, pr.name, COALESCE(pr.deleted_sku, pr.sku) sku FROM purchase_items pi JOIN products pr ON pr.id = pi.product_id WHERE purchase_id = ?', p.id);
    return rows;
  });

  router.post('/api/admin/purchases', device, admin, (req) => {
    const d = db();
    const b = req.body ?? {};
    const items = Array.isArray(b.items) ? b.items : [];
    if (!items.length) throw new ApiError(400, 'Add at least one product');
    return d.tx(() => {
      const date = b.date ? dateStr(b.date, 'Date') : bizDate();
      let total = 0;
      const parsed = items.map((i: any) => {
        const p = d.get('SELECT * FROM products WHERE id = ? AND deleted_at IS NULL', int(i.productId, 'Product'));
        if (!p) throw new ApiError(400, 'Unknown or deleted product');
        const qty = int(i.qtyMilli, 'Quantity', { min: 1 });
        const cost = money(i.unitCost, 'Unit cost', { allowZero: true });
        total += Math.round((qty * cost) / 1000);
        return { p, qty, cost };
      });
      const r = d.run('INSERT INTO purchases(supplier_id, invoice_no, purchase_date, total, note, user_id, created_at) VALUES (?,?,?,?,?,?,?)',
        optId(b.supplierId, 'Supplier'), str(b.invoiceNo, 'Invoice no', { optional: true, max: 40 }), date, total, str(b.note, 'Note', { optional: true, max: 300 }), getUser(req).id, nowIso());
      for (const { p, qty, cost } of parsed) {
        d.run('INSERT INTO purchase_items(purchase_id, product_id, qty_milli, unit_cost) VALUES (?,?,?,?)', r.lastInsertRowid, p.id, qty, cost);
        if (p.track_stock) moveStock(d, getUser(req).id, p.id, 'purchase', qty, 'purchase', r.lastInsertRowid, `Purchase ${b.invoiceNo ?? ''}`.trim());
        if (bool(b.updateCost ?? true)) d.run('UPDATE products SET purchase_price = ?, updated_at = ? WHERE id = ?', cost, nowIso(), p.id);
      }
      audit(d, { userId: getUser(req).id, ip: req.ip, action: 'purchase.create', entity: 'purchase', entityId: r.lastInsertRowid, details: { total, items: parsed.length } });
      return { id: r.lastInsertRowid, total };
    });
  });

  // ================================================================== ADMIN: employees

  router.get('/api/admin/users', device, admin, () => {
    const d = db();
    return d.all('SELECT * FROM users ORDER BY active DESC, role, full_name').map((r) => ({
      ...publicUser(r),
      onShift: !!d.get('SELECT 1 FROM shifts WHERE user_id = ? AND ended_at IS NULL', r.id),
      lastLogin: d.get<{ ts: string }>(`SELECT ts FROM audit_log WHERE user_id = ? AND action = 'auth.login' ORDER BY id DESC LIMIT 1`, r.id)?.ts ?? null,
    }));
  });

  router.get('/api/admin/permissions', device, admin, () => ({ permissions: CASHIER_PERMISSIONS, defaults: DEFAULT_CASHIER_PERMISSIONS }));

  const cleanPerms = (v: unknown): string[] => (Array.isArray(v) ? v.filter((p) => typeof p === 'string' && p in CASHIER_PERMISSIONS) : DEFAULT_CASHIER_PERMISSIONS);

  router.post('/api/admin/users', device, admin, (req) => {
    const d = db();
    const me = getUser(req);
    const b = req.body ?? {};
    const role = (b.role ?? 'cashier') as Role;
    if (!['admin', 'cashier'].includes(role)) throw new ApiError(400, 'Role must be administrator or cashier');
    if (role === 'admin' && me.role !== 'owner') throw new ApiError(403, 'Only the owner can create administrators');
    const pin = str(b.pin, 'PIN', { max: 8 });
    validateSecretStrength('pin', pin);
    let password = String(b.password ?? '');
    if (role === 'admin') validateSecretStrength('password', password);
    else if (!password) password = randomToken(); // cashiers log in with PIN only
    const code = str(b.employeeCode, 'Employee code', { max: 20 }).toUpperCase();
    if (!/^[A-Z0-9-]+$/.test(code)) throw new ApiError(400, 'Employee code can only contain letters, numbers and -');
    const username = (str(b.username, 'Username', { optional: true, max: 40 }) || code).toLowerCase();
    const now = nowIso();
    const r = d.run('INSERT INTO users(username, employee_code, full_name, phone, role, password_hash, pin_hash, permissions, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
      username, code, str(b.fullName, 'Name', { max: 80 }), str(b.phone, 'Phone', { optional: true, max: 30 }), role, hashSecret(password), hashSecret(pin), JSON.stringify(cleanPerms(b.permissions)), now, now);
    audit(d, { userId: me.id, ip: req.ip, action: 'user.create', entity: 'user', entityId: code, details: { role } });
    return publicUser(d.get('SELECT * FROM users WHERE id = ?', r.lastInsertRowid)!);
  });

  const editableTarget = (req: Req): Row => {
    const d = db();
    const t = d.get('SELECT * FROM users WHERE id = ?', int(req.params.id, 'id'));
    if (!t) throw new ApiError(404, 'Employee not found');
    const me = getUser(req);
    if (t.role === 'owner' && me.id !== t.id) throw new ApiError(403, 'The owner account can only be changed by the owner');
    if (t.role === 'admin' && me.role !== 'owner' && me.id !== t.id) throw new ApiError(403, 'Only the owner can change administrators');
    return t;
  };

  router.put('/api/admin/users/:id', device, admin, (req) => {
    const d = db();
    const t = editableTarget(req);
    const me = getUser(req);
    const b = req.body ?? {};
    let role = t.role as Role;
    if (b.role && b.role !== t.role) {
      if (t.role === 'owner' || b.role === 'owner') throw new ApiError(400, 'The owner role cannot be changed');
      if (me.role !== 'owner') throw new ApiError(403, 'Only the owner can change roles');
      if (b.role !== 'admin' && b.role !== 'cashier') throw new ApiError(400, 'Invalid role');
      role = b.role;
    }
    const active = b.active === undefined ? !!t.active : bool(b.active);
    if (!active && t.role === 'owner') throw new ApiError(400, 'The owner account cannot be disabled');
    if (role === 'admin' && t.role !== 'admin' && !b.password) throw new ApiError(400, 'Set a password for the new administrator');
    return d.tx(() => {
      d.run('UPDATE users SET full_name = ?, phone = ?, role = ?, permissions = ?, active = ?, updated_at = ? WHERE id = ?',
        str(b.fullName ?? t.full_name, 'Name', { max: 80 }), str(b.phone ?? t.phone, 'Phone', { optional: true, max: 30 }), role,
        JSON.stringify(b.permissions === undefined ? JSON.parse(t.permissions) : cleanPerms(b.permissions)), active ? 1 : 0, nowIso(), t.id);
      if (b.password) {
        validateSecretStrength('password', String(b.password));
        d.run('UPDATE users SET password_hash = ? WHERE id = ?', hashSecret(String(b.password)), t.id);
      }
      if (!active || role !== t.role) {
        d.run('UPDATE sessions SET revoked = 1 WHERE user_id = ?', t.id);
        d.run(`UPDATE shifts SET ended_at = ?, end_reason = 'Ended: account changed' WHERE user_id = ? AND ended_at IS NULL`, nowIso(), t.id);
      }
      audit(d, { userId: me.id, ip: req.ip, action: 'user.update', entity: 'user', entityId: t.employee_code, details: { role, active, permissions: b.permissions } });
      return publicUser(d.get('SELECT * FROM users WHERE id = ?', t.id)!);
    });
  });

  router.post('/api/admin/users/:id/reset-pin', device, admin, (req) => {
    const d = db();
    const t = editableTarget(req);
    const pin = str(req.body?.pin, 'PIN', { max: 8 });
    validateSecretStrength('pin', pin);
    d.run('UPDATE users SET pin_hash = ?, failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?', hashSecret(pin), nowIso(), t.id);
    d.run(`UPDATE sessions SET revoked = 1 WHERE user_id = ? AND app = 'pos'`, t.id);
    audit(d, { userId: getUser(req).id, ip: req.ip, action: 'user.pin_reset', entity: 'user', entityId: t.employee_code, severity: 'warning' });
    return { ok: true };
  });

  router.post('/api/admin/users/:id/unlock', device, admin, (req) => {
    const t = editableTarget(req);
    db().run('UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = ?', t.id);
    audit(db(), { userId: getUser(req).id, ip: req.ip, action: 'user.unlock', entity: 'user', entityId: t.employee_code });
    return { ok: true };
  });

  router.post('/api/admin/users/:id/end-shift', device, admin, (req) => {
    const d = db();
    const t = d.get('SELECT * FROM users WHERE id = ?', int(req.params.id, 'id'));
    if (!t) throw new ApiError(404, 'Employee not found');
    d.tx(() => {
      d.run(`UPDATE shifts SET ended_at = ?, end_reason = 'Ended by administrator' WHERE user_id = ? AND ended_at IS NULL`, nowIso(), t.id);
      d.run(`UPDATE sessions SET revoked = 1 WHERE user_id = ? AND app = 'pos'`, t.id);
      audit(d, { userId: getUser(req).id, ip: req.ip, action: 'shift.end_forced', entity: 'user', entityId: t.employee_code });
    });
    return { ok: true };
  });

  router.get('/api/admin/users/:id/activity', device, admin, (req) => {
    const d = db();
    const id = int(req.params.id, 'id');
    return {
      shifts: d.all('SELECT sh.*, rg.name register_name FROM shifts sh LEFT JOIN registers rg ON rg.id = sh.register_id WHERE user_id = ? ORDER BY id DESC LIMIT 60', id),
      audit: d.all('SELECT * FROM audit_log WHERE user_id = ? ORDER BY id DESC LIMIT 200', id),
      sales: d.get('SELECT COUNT(*) n, COALESCE(SUM(total),0) v FROM sales WHERE user_id = ? AND biz_date = ?', id, bizDate()),
    };
  });

  // ================================================================== ADMIN: reports, audit, integrity

  router.get('/api/admin/reports', device, admin, () => REPORT_TYPES);
  router.get('/api/admin/reports/:type', device, admin, (req) => buildReport(db(), req.params.type, parseRange(req.query), req.query));
  router.get('/api/admin/reports/:type/export', device, admin, (req) => {
    const d = db();
    const r = parseRange(req.query);
    const rep = buildReport(d, req.params.type, r, req.query);
    const shop = d.getSetting<ShopSettings>('shop', DEFAULT_SHOP);
    const fmt = req.query.get('format') ?? 'csv';
    const base = `${req.params.type}-${r.from}${r.to !== r.from ? '_' + r.to : ''}`;
    audit(d, { userId: getUser(req).id, ip: req.ip, action: 'report.export', entity: 'report', entityId: req.params.type, details: { format: fmt, ...r } });
    if (fmt === 'csv') return raw('text/csv; charset=utf-8', toCsv(rep), `${base}.csv`);
    if (fmt === 'xlsx') return raw('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', toXlsx(rep), `${base}.xlsx`);
    if (fmt === 'pdf') return raw('application/pdf', toPdf(rep, shop.name), `${base}.pdf`);
    if (fmt === 'html') return raw('text/html; charset=utf-8', toPrintableHtml(rep, shop.name));
    throw new ApiError(400, 'Format must be csv, xlsx, pdf or html');
  });

  router.get('/api/admin/audit', device, admin, (req) => {
    const r = parseRange(req.query);
    const q = (req.query.get('q') ?? '').trim();
    const sev = req.query.get('severity') ?? '';
    return db().all(
      `SELECT a.*, COALESCE(u.full_name,'') user_name, COALESCE(d.name,'') device_name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id LEFT JOIN devices d ON d.id = a.device_id
        WHERE substr(a.ts,1,10) BETWEEN ?1 AND ?2 AND (?3 = '' OR a.action LIKE '%' || ?3 || '%' OR a.entity_id LIKE '%' || ?3 || '%' OR u.full_name LIKE '%' || ?3 || '%')
          AND (?4 = '' OR a.severity = ?4) ORDER BY a.id DESC LIMIT 1000`, r.from, r.to, q, sev);
  });

  router.get('/api/admin/integrity', device, admin, (req) => {
    const d = db();
    const ic = d.integrityCheck();
    const chains = verifyChains(d);
    const result = { database: ic, chains, checkedAt: nowIso(), ok: ic.ok && chains.auditOk && chains.salesOk };
    audit(d, { userId: getUser(req).id, ip: req.ip, action: 'integrity.check', details: { ok: result.ok }, severity: result.ok ? 'info' : 'alert' });
    return result;
  });

  // ================================================================== ADMIN: settings

  router.get('/api/admin/settings', device, admin, () => {
    const d = db();
    return {
      shop: d.getSetting('shop', DEFAULT_SHOP),
      billing: d.getSetting('billing', DEFAULT_BILLING),
      receipt: d.getSetting('receipt', DEFAULT_RECEIPT),
      security: d.getSetting('security', DEFAULT_SECURITY),
      backup: d.getSetting('backup', DEFAULT_BACKUP),
      upi: { ...DEFAULT_UPI, ...d.getSetting<UpiSettings>('upi', DEFAULT_UPI) },
    };
  });

  router.put('/api/admin/settings/:key', device, admin, (req) => {
    const d = db();
    const key = req.params.key;
    const b = req.body ?? {};
    let value: unknown;
    if (key === 'shop') {
      const s: ShopSettings = {
        name: str(b.name, 'Shop name', { max: 80 }), address: str(b.address, 'Address', { optional: true, max: 300 }), phone: str(b.phone, 'Phone', { optional: true, max: 30 }),
        email: str(b.email, 'Email', { optional: true, max: 100 }), state: str(b.state, 'State', { optional: true, max: 50 }),
        gstin: str(b.gstin, 'GSTIN', { optional: true, max: 15 }).toUpperCase(), gstRegistered: bool(b.gstRegistered),
      };
      if (s.gstRegistered && !validGstin(s.gstin)) throw new ApiError(400, 'Enter a valid 15-character GSTIN');
      value = s;
    } else if (key === 'billing') {
      const s: BillingSettings = {
        billPrefix: str(b.billPrefix, 'Bill prefix', { max: 10 }).replace(/[^\w-]/g, '') || 'INV',
        roundToRupee: bool(b.roundToRupee),
        quickTaxRateBp: int(b.quickTaxRateBp, 'Quick bill GST rate', { min: 0, max: 10000, def: 0 }),
        quickPriceIncludesTax: true,
        quickItemName: str(b.quickItemName, 'Quick bill item name', { optional: true, max: 40 }) || 'Sale',
        quickHsn: str(b.quickHsn, 'Quick bill HSN', { optional: true, max: 10 }),
        maxCashierDiscountPct: int(b.maxCashierDiscountPct, 'Maximum cashier discount', { min: 0, max: 100, def: 20 }),
      };
      value = s;
    } else if (key === 'receipt') {
      const s: ReceiptSettings = { header: str(b.header, 'Header', { optional: true, max: 200 }), footer: str(b.footer, 'Footer', { optional: true, max: 300 }) };
      value = s;
    } else if (key === 'upi') {
      // The UPI ID decides whose bank account customers pay into, so only the owner may change it.
      requireOwner(req);
      const upiId = str(b.upiId, 'UPI ID', { optional: true, max: 100 }).trim();
      if (upiId && !validUpiId(upiId)) throw new ApiError(400, 'Enter a valid UPI ID, for example myshop@okhdfcbank');
      const s: UpiSettings = {
        upiId, payeeName: str(b.payeeName, 'Name shown to customers', { optional: true, max: 60 }).trim(),
        qrOnScreen: bool(b.qrOnScreen), qrOnBill: bool(b.qrOnBill), printReceiptAfterQrBill: bool(b.printReceiptAfterQrBill),
      };
      value = s;
    } else if (key === 'security') {
      requireOwner(req);
      const s: SecuritySettings = {
        posIdleMinutes: int(b.posIdleMinutes, 'POS idle lock', { min: 1, max: 240 }),
        adminIdleMinutes: int(b.adminIdleMinutes, 'Dashboard idle logout', { min: 1, max: 240 }),
        sessionMaxHours: int(b.sessionMaxHours, 'Maximum session length', { min: 1, max: 24 }),
        discrepancyAlertPaise: money(b.discrepancyAlertPaise, 'Discrepancy alert', { allowZero: true }),
      };
      value = s;
    } else if (key === 'backup') {
      requireOwner(req);
      const s: BackupSettings = { autoBackupHours: int(b.autoBackupHours, 'Backup interval', { min: 1, max: 168 }), keep: int(b.keep, 'Backups to keep', { min: 3, max: 365 }) };
      value = s;
    } else throw new ApiError(404, 'Unknown settings section');
    d.setSetting(key, value);
    audit(d, { userId: getUser(req).id, ip: req.ip, action: 'settings.update', entity: 'settings', entityId: key, details: value as Record<string, unknown> });
    return value;
  });

  router.get('/api/admin/payment-methods', device, admin, () => db().all('SELECT * FROM payment_methods ORDER BY sort, id'));
  router.post('/api/admin/payment-methods', device, admin, (req) => {
    const d = db();
    const name = str(req.body?.name, 'Name', { max: 30 });
    const kind = String(req.body?.kind ?? 'other');
    if (!['cash', 'upi', 'card', 'other'].includes(kind)) throw new ApiError(400, 'Invalid type');
    const code = (str(req.body?.code, 'Code', { optional: true, max: 20 }) || name).toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const r = d.run('INSERT INTO payment_methods(code, name, kind, sort) VALUES (?,?,?,(SELECT COALESCE(MAX(sort),0)+1 FROM payment_methods))', code, name, kind);
    audit(d, { userId: getUser(req).id, ip: req.ip, action: 'payment_method.create', entityId: code });
    return { id: r.lastInsertRowid };
  });
  router.put('/api/admin/payment-methods/:id', device, admin, (req) => {
    const d = db();
    const m = d.get('SELECT * FROM payment_methods WHERE id = ?', int(req.params.id, 'id'));
    if (!m) throw new ApiError(404, 'Not found');
    const active = bool(req.body?.active);
    if (m.code === 'cash' && !active) throw new ApiError(400, 'Cash cannot be disabled');
    d.run('UPDATE payment_methods SET name = ?, active = ? WHERE id = ?', str(req.body?.name, 'Name', { max: 30 }), active ? 1 : 0, m.id);
    audit(d, { userId: getUser(req).id, ip: req.ip, action: 'payment_method.update', entityId: m.code, details: { active } });
    return { ok: true };
  });

  router.get('/api/admin/registers', device, admin, () => {
    const d = db();
    return d.all('SELECT * FROM registers ORDER BY id').map((r) => ({ ...r, openSession: openSessionFor(d, r.id)?.id ?? null }));
  });
  router.post('/api/admin/registers', device, admin, (req) => {
    const d = db();
    const r = d.run('INSERT INTO registers(name, created_at) VALUES (?, ?)', str(req.body?.name, 'Counter name', { max: 40 }), nowIso());
    audit(d, { userId: getUser(req).id, ip: req.ip, action: 'register.create', entityId: r.lastInsertRowid });
    return { id: r.lastInsertRowid };
  });
  router.put('/api/admin/registers/:id', device, admin, (req) => {
    const d = db();
    const id = int(req.params.id, 'id');
    const active = bool(req.body?.active ?? true);
    if (!active && openSessionFor(d, id)) throw new ApiError(409, 'Close this counter\'s cash drawer before disabling it');
    d.run('UPDATE registers SET name = ?, active = ? WHERE id = ?', str(req.body?.name, 'Counter name', { max: 40 }), active ? 1 : 0, id);
    return { ok: true };
  });

  router.get('/api/admin/devices', device, admin, () =>
    db().all('SELECT d.id, d.name, d.register_id, d.is_local, d.revoked, d.created_at, d.last_seen_at, d.last_ip, r.name register_name FROM devices d LEFT JOIN registers r ON r.id = d.register_id ORDER BY d.revoked, d.id'));
  router.post('/api/admin/devices/pairing-code', device, admin, (req) => {
    const d = db();
    const regId = optId(req.body?.registerId, 'Counter');
    if (regId && !d.get('SELECT 1 FROM registers WHERE id = ? AND active = 1', regId)) throw new ApiError(400, 'Counter not found');
    const code = randomDigits(6);
    const expires = new Date(Date.now() + 15 * 60_000).toISOString();
    d.run('INSERT INTO pairing_codes(code_hash, register_id, created_by, expires_at) VALUES (?,?,?,?)', sha256(code), regId, getUser(req).id, expires);
    audit(d, { userId: getUser(req).id, ip: req.ip, action: 'device.pairing_code_created' });
    return { code, expiresAt: expires };
  });
  router.put('/api/admin/devices/:id', device, admin, (req) => {
    const d = db();
    const id = int(req.params.id, 'id');
    d.run('UPDATE devices SET name = ?, register_id = ? WHERE id = ?', str(req.body?.name, 'Name', { max: 60 }), optId(req.body?.registerId, 'Counter'), id);
    audit(d, { userId: getUser(req).id, ip: req.ip, action: 'device.update', entity: 'device', entityId: id, details: { registerId: req.body?.registerId } });
    return { ok: true };
  });
  router.post('/api/admin/devices/:id/revoke', device, admin, (req) => {
    const d = db();
    const id = int(req.params.id, 'id');
    const dev = d.get('SELECT * FROM devices WHERE id = ?', id);
    if (!dev) throw new ApiError(404, 'Device not found');
    if (dev.is_local) throw new ApiError(400, 'The server computer cannot be removed');
    d.tx(() => {
      d.run('UPDATE devices SET revoked = 1 WHERE id = ?', id);
      d.run('UPDATE sessions SET revoked = 1 WHERE device_id = ?', id);
      audit(d, { userId: getUser(req).id, ip: req.ip, action: 'device.revoked', entity: 'device', entityId: id, details: { name: dev.name }, severity: 'warning' });
    });
    return { ok: true };
  });

  // ================================================================== ADMIN: backups

  router.get('/api/admin/backups', device, admin, () => ({ dir: ctx.backups.dir, backups: ctx.backups.list() }));
  router.post('/api/admin/backups', device, admin, (req) => {
    const b = ctx.backups.create('manual');
    audit(db(), { userId: getUser(req).id, ip: req.ip, action: 'backup.create', entityId: b.name });
    return b;
  });
  router.get('/api/admin/backups/:name/download', device, admin, (req) => {
    const file = ctx.backups.pathOf(req.params.name);
    audit(db(), { userId: getUser(req).id, ip: req.ip, action: 'backup.download', entityId: req.params.name });
    return raw('application/octet-stream', fs.readFileSync(file), req.params.name);
  });
  router.post('/api/admin/backups/:name/restore', device, admin, requireOwner, (req) => {
    const u = getUser(req);
    const file = ctx.backups.pathOf(req.params.name);
    const r = ctx.backups.restoreFrom(file);
    audit(db(), { userId: null, ip: req.ip, action: 'backup.restored', entityId: req.params.name, details: { by: u.username, safetyBackup: r.safetyBackup }, severity: 'alert' });
    return r;
  });
  router.post('/api/admin/backups/upload-restore', device, admin, requireOwner, (req) => {
    const u = getUser(req);
    if (!req.rawBody.length) throw new ApiError(400, 'No file received');
    const tmp = path.join(ctx.backups.dir, `upload-${Date.now()}.tmp`);
    fs.writeFileSync(tmp, req.rawBody);
    try {
      const r = ctx.backups.restoreFrom(tmp);
      audit(db(), { userId: null, ip: req.ip, action: 'backup.restored', entityId: 'uploaded file', details: { by: u.username, safetyBackup: r.safetyBackup }, severity: 'alert' });
      return r;
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  });

  router.get('/api/admin/server-info', device, admin, () => {
    const d = db();
    return {
      version: ctx.version,
      port: ctx.port(),
      addresses: lanAddresses(),
      dataDir: ctx.dataDir,
      dbFile: d.file,
      schemaVersion: d.schemaVersion(),
      uptimeSeconds: Math.round((Date.now() - ctx.startedAt) / 1000),
      lastBackup: ctx.backups.list()[0] ?? null,
      platform: `${os.type()} ${os.release()}`,
    };
  });

  // Helper for amounts typed as rupee strings by API clients that prefer it.
  router.get('/api/util/parse-amount', (req) => ({ paise: parseRupees(req.query.get('v') ?? '') }));
}
