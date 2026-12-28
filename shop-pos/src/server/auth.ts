import type { Db, Row, SecuritySettings } from './db';
import { DEFAULT_SECURITY, nowIso } from './db';
import { ApiError, type Req } from './http';
import { audit, sha256 } from './security';
import { hasPermission, isAdminRole, type Permission, type Role } from '../shared/permissions';

export interface AuthUser {
  id: number;
  username: string;
  employeeCode: string;
  fullName: string;
  role: Role;
  permissions: string[];
}

export interface Device {
  id: number;
  name: string;
  registerId: number | null;
  isLocal: boolean;
}

export function userFromRow(r: Row): AuthUser {
  let perms: string[] = [];
  try {
    perms = JSON.parse(r.permissions || '[]');
  } catch {
    perms = [];
  }
  return { id: r.id, username: r.username, employeeCode: r.employee_code, fullName: r.full_name, role: r.role, permissions: perms };
}

/**
 * Identifies the computer making the request. Requests from the server computer itself are
 * trusted as the local device; every other computer must have been paired by an administrator.
 */
export function deviceMiddleware(db: () => Db) {
  return (req: Req) => {
    const d = db();
    const token = String(req.headers['x-device-token'] ?? '');
    let row: Row | undefined;
    if (token) {
      row = d.get('SELECT * FROM devices WHERE token_hash = ? AND revoked = 0', sha256(token));
      if (!row) throw new ApiError(403, 'This device has been removed or is not paired. Pair it again from the owner dashboard.', 'device_not_paired');
    } else if (req.isLocal) {
      row = d.get('SELECT * FROM devices WHERE is_local = 1 ORDER BY id LIMIT 1');
    }
    if (!row) throw new ApiError(403, 'This device is not paired with the shop server.', 'device_not_paired');
    const now = nowIso();
    if (!row.last_seen_at || Date.parse(now) - Date.parse(row.last_seen_at) > 30_000 || row.last_ip !== req.ip) {
      d.run('UPDATE devices SET last_seen_at = ?, last_ip = ? WHERE id = ?', now, req.ip, row.id);
    }
    req.ctx.device = { id: row.id, name: row.name, registerId: row.register_id, isLocal: !!row.is_local } satisfies Device;
  };
}

/**
 * Validates the session token. Two separate limits:
 * - every login expires for good after the maximum login length;
 * - inactivity only LOCKS a billing session (the PIN resumes it), while it signs the dashboard out.
 * `allowLocked` is for the few requests a locked screen may make (unlock, log out).
 */
export function sessionMiddleware(db: () => Db, app: 'pos' | 'admin', opts: { allowLocked?: boolean } = {}) {
  return (req: Req) => {
    const d = db();
    const auth = String(req.headers['authorization'] ?? '');
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    if (!token) throw new ApiError(401, 'Please log in', 'unauthenticated');
    const s = d.get('SELECT * FROM sessions WHERE token_hash = ?', sha256(token));
    if (!s || s.revoked) throw new ApiError(401, 'Your session has ended. Please log in again.', 'unauthenticated');
    if (s.app !== app) throw new ApiError(403, 'This login cannot be used here', 'forbidden');
    const sec = d.getSetting<SecuritySettings>('security', DEFAULT_SECURITY);
    const now = Date.now();
    const idleMin = app === 'pos' ? sec.posIdleMinutes : sec.adminIdleMinutes;
    const idle = now - Date.parse(s.last_seen_at) > idleMin * 60_000;
    if (now > Date.parse(s.expires_at) || (app === 'admin' && idle)) {
      d.run('UPDATE sessions SET revoked = 1 WHERE token_hash = ?', s.token_hash);
      throw new ApiError(401, 'Your session expired. Please log in again.', 'session_expired');
    }
    const u = d.get('SELECT * FROM users WHERE id = ?', s.user_id);
    if (!u || !u.active) throw new ApiError(401, 'This account is disabled', 'unauthenticated');
    if (app === 'admin' && !isAdminRole(u.role)) throw new ApiError(403, 'Owner or administrator access is required', 'forbidden');
    if (req.ctx.device && s.device_id && s.device_id !== req.ctx.device.id) {
      throw new ApiError(401, 'This session belongs to another device', 'unauthenticated');
    }
    if (app === 'pos' && idle && !s.locked_at) {
      s.locked_at = nowIso();
      d.run('UPDATE sessions SET locked_at = ? WHERE token_hash = ?', s.locked_at, s.token_hash);
      audit(d, { userId: s.user_id, deviceId: s.device_id, ip: req.ip, action: 'auth.lock', details: { auto: true } });
    }
    if (s.locked_at && !opts.allowLocked) throw new ApiError(401, 'The screen is locked. Enter your PIN to continue.', 'session_locked');
    // Activity pings (e.g. dashboard auto-refresh) do not count as user activity, and neither does a locked screen.
    if (req.headers['x-background'] !== '1' && !s.locked_at) d.run('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?', nowIso(), s.token_hash);
    req.ctx.user = userFromRow(u);
    req.ctx.sessionHash = s.token_hash;
  };
}

export function requirePerm(p: Permission) {
  return (req: Req) => {
    const u = req.ctx.user as AuthUser;
    if (!hasPermission(u.role, u.permissions, p)) throw new ApiError(403, 'You do not have permission to do this. Ask the owner.', 'forbidden');
  };
}

export function requireOwner(req: Req) {
  const u = req.ctx.user as AuthUser;
  if (u.role !== 'owner') throw new ApiError(403, 'Only the owner can do this', 'forbidden');
}

export function getUser(req: Req): AuthUser {
  return req.ctx.user as AuthUser;
}

export function getDevice(req: Req): Device {
  return req.ctx.device as Device;
}
