import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, lanIp, OWNER, startTestServer } from '../helpers';

describe('owner password recovery key', () => {
  let server: Awaited<ReturnType<typeof startTestServer>>;
  let base: string;
  let recoveryKey: string;

  beforeAll(async () => {
    server = await startTestServer();
    base = `http://127.0.0.1:${server.port}`;
    const r = await client(base).call('POST', '/api/setup', { shop: { name: 'Recovery Shop' }, owner: OWNER });
    expect(r.status).toBe(200);
    recoveryKey = r.data.recoveryKey;
  });
  afterAll(async () => server.close());

  it('setup returns a 20-character grouped recovery key, stored only as a hash', async () => {
    expect(recoveryKey).toMatch(/^[A-Z2-9]{4}(-[A-Z2-9]{4}){4}$/);
    const row = server.db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'recovery'")!;
    expect(row.value).not.toContain(recoveryKey.replace(/-/g, ''));
    const admin = client(base);
    const login = await admin.call('POST', '/api/auth/admin-login', { username: OWNER.username, password: OWNER.password });
    admin.token = login.data.token;
    const settings = await admin.call('GET', '/api/admin/settings');
    expect(JSON.stringify(settings.data)).not.toContain('recovery');
  });

  it('is refused from another computer on the network', async () => {
    const ip = lanIp();
    if (!ip) return;
    const r = await client(`http://${ip}:${server.port}`).call('POST', '/api/recovery/reset-owner', { recoveryKey, newPassword: 'NewPass123' });
    expect(r.status).toBe(403);
  });

  it('rejects a wrong key and logs an alert', async () => {
    const r = await client(base).call('POST', '/api/recovery/reset-owner', { recoveryKey: 'AAAA-BBBB-CCCC-DDDD-EEEE', newPassword: 'NewPass123' });
    expect(r.status).toBe(400);
    const a = server.db.get("SELECT * FROM audit_log WHERE action = 'auth.recovery_failed'");
    expect(a?.severity).toBe('alert');
  });

  it('resets the owner password with the key (lower-case, no dashes accepted), signs out old sessions and replaces the key', async () => {
    const old = client(base);
    old.token = (await old.call('POST', '/api/auth/admin-login', { username: OWNER.username, password: OWNER.password })).data.token;
    const r = await client(base).call('POST', '/api/recovery/reset-owner', { recoveryKey: recoveryKey.toLowerCase().replace(/-/g, ''), newPassword: 'Fresh456pass', newPin: '7391' });
    expect(r.status).toBe(200);
    expect(r.data.username).toBe(OWNER.username);
    expect(r.data.recoveryKey).not.toBe(recoveryKey);
    expect((await old.call('GET', '/api/auth/admin-me')).status).toBe(401);
    expect((await client(base).call('POST', '/api/auth/admin-login', { username: OWNER.username, password: OWNER.password })).status).toBe(401);
    expect((await client(base).call('POST', '/api/auth/admin-login', { username: OWNER.username, password: 'Fresh456pass' })).status).toBe(200);
    expect((await client(base).call('POST', '/api/auth/pos-login', { employeeCode: OWNER.employeeCode, pin: '7391' })).status).toBe(200);
    // The used key no longer works
    expect((await client(base).call('POST', '/api/recovery/reset-owner', { recoveryKey, newPassword: 'Other789pass' })).status).toBe(400);
    recoveryKey = r.data.recoveryKey;
  });

  it('owner can create a new key with their password; the previous key stops working', async () => {
    const admin = client(base);
    admin.token = (await admin.call('POST', '/api/auth/admin-login', { username: OWNER.username, password: 'Fresh456pass' })).data.token;
    expect((await admin.call('POST', '/api/admin/recovery-key', { password: 'wrong' })).status).toBe(400);
    const r = await admin.call('POST', '/api/admin/recovery-key', { password: 'Fresh456pass' });
    expect(r.status).toBe(200);
    expect((await client(base).call('POST', '/api/recovery/reset-owner', { recoveryKey, newPassword: 'Other789pass' })).status).toBe(400);
    expect((await client(base).call('POST', '/api/recovery/reset-owner', { recoveryKey: r.data.recoveryKey, newPassword: 'Other789pass' })).status).toBe(200);
  });
});
