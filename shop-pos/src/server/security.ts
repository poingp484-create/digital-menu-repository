import crypto from 'node:crypto';
import type { Db } from './db';
import { nowIso } from './db';

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 32 };

/** Hashes a password or PIN with scrypt and a random salt. Format: scrypt$N$r$p$salt$hash */
export function hashSecret(secret: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(secret, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export function verifySecret(secret: string, stored: string | null | undefined): boolean {
  if (!stored) {
    // Do equivalent work so a missing account takes as long as a wrong password.
    crypto.scryptSync(secret, 'timing-equaliser', SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
    return false;
  }
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, N, r, p, saltB64, hashB64] = parts;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = crypto.scryptSync(secret, Buffer.from(saltB64, 'base64'), expected.length, { N: Number(N), r: Number(r), p: Number(p) });
  return crypto.timingSafeEqual(expected, actual);
}

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function sha256(s: string): string {
  return crypto.createHash('sha256').update(s).digest('hex');
}

export function randomDigits(n: number): string {
  let s = '';
  for (let i = 0; i < n; i++) s += crypto.randomInt(0, 10);
  return s;
}

export interface AuditInput {
  userId?: number | null;
  deviceId?: number | null;
  ip?: string;
  action: string;
  entity?: string;
  entityId?: string | number;
  details?: Record<string, unknown>;
  severity?: 'info' | 'warning' | 'alert';
}

/**
 * Appends to the tamper-evident audit log. Each entry's hash covers the previous entry's hash,
 * so editing or removing any row (e.g. with an external SQLite tool) breaks the chain and is detected.
 */
export function audit(db: Db, a: AuditInput): void {
  const prev = db.get<{ hash: string }>('SELECT hash FROM audit_log ORDER BY id DESC LIMIT 1')?.hash ?? 'GENESIS';
  const row = {
    ts: nowIso(),
    user_id: a.userId ?? null,
    device_id: a.deviceId ?? null,
    ip: a.ip ?? '',
    action: a.action,
    entity: a.entity ?? '',
    entity_id: a.entityId === undefined ? '' : String(a.entityId),
    details: JSON.stringify(a.details ?? {}),
    severity: a.severity ?? 'info',
  };
  const hash = sha256(prev + '|' + auditPayload(row));
  db.run(
    'INSERT INTO audit_log(ts, user_id, device_id, ip, action, entity, entity_id, details, severity, prev_hash, hash) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    row.ts, row.user_id, row.device_id, row.ip, row.action, row.entity, row.entity_id, row.details, row.severity, prev, hash,
  );
}

function auditPayload(r: { ts: string; user_id: number | null; device_id: number | null; ip: string; action: string; entity: string; entity_id: string; details: string; severity: string }): string {
  return [r.ts, r.user_id ?? '', r.device_id ?? '', r.ip, r.action, r.entity, r.entity_id, r.details, r.severity].join('|');
}

export function saleHashPayload(s: Record<string, any>): string {
  return [s.bill_no, s.idempotency_key, s.user_id, s.register_id, s.cash_session_id, s.total, s.amount_received, s.change_returned, s.created_at].join('|');
}

/** Verifies the hash chains of the audit log and of sales. */
export function verifyChains(db: Db): { auditOk: boolean; auditBrokenAt: number | null; salesOk: boolean; salesBrokenAt: string | null; auditCount: number; salesCount: number } {
  let prev = 'GENESIS';
  let auditBrokenAt: number | null = null;
  const rows = db.all('SELECT * FROM audit_log ORDER BY id');
  for (const r of rows) {
    const h = sha256(prev + '|' + auditPayload(r as any));
    if (r.prev_hash !== prev || r.hash !== h) { auditBrokenAt = r.id; break; }
    prev = r.hash;
  }
  let sprev = 'GENESIS';
  let salesBrokenAt: string | null = null;
  const sales = db.all('SELECT * FROM sales ORDER BY id');
  for (const s of sales) {
    const h = sha256(sprev + '|' + saleHashPayload(s));
    if (s.prev_hash !== sprev || s.hash !== h) { salesBrokenAt = s.bill_no; break; }
    sprev = s.hash;
  }
  // A gap in ids means a row was removed outside the application.
  const gap = db.get<{ n: number }>('SELECT COUNT(*) n FROM sales s WHERE s.id > 1 AND NOT EXISTS (SELECT 1 FROM sales p WHERE p.id = s.id - 1)')?.n ?? 0;
  if (gap > 0 && !salesBrokenAt) salesBrokenAt = 'missing records';
  return { auditOk: auditBrokenAt === null, auditBrokenAt, salesOk: salesBrokenAt === null, salesBrokenAt, auditCount: rows.length, salesCount: sales.length };
}
