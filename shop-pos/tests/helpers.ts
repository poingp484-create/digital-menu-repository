import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { startShopServer, type ShopServer } from '../src/server/server';

process.removeAllListeners('warning');

export function tempDir(name = 'shoppos-test'): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`));
}

export async function startTestServer(dataDir = tempDir()): Promise<ShopServer & { dataDir: string }> {
  const s = await startShopServer({ dataDir, port: 0, host: '0.0.0.0', uiDir: null, discovery: false, log: () => {} });
  return Object.assign(s, { dataDir });
}

export interface Client {
  base: string;
  token?: string;
  deviceToken?: string;
  call<T = any>(method: string, p: string, body?: unknown, extraHeaders?: Record<string, string>): Promise<{ status: number; data: T; headers: Headers; buf: Buffer }>;
}

export function client(base: string, opts: { token?: string; deviceToken?: string } = {}): Client {
  const c: Client = {
    base,
    ...opts,
    async call(method, p, body, extraHeaders = {}) {
      const headers: Record<string, string> = { ...extraHeaders };
      if (body !== undefined && !(body instanceof Buffer)) headers['Content-Type'] = 'application/json';
      if (c.token) headers.Authorization = `Bearer ${c.token}`;
      if (c.deviceToken) headers['X-Device-Token'] = c.deviceToken;
      const res = await fetch(base + p, { method, headers, body: body === undefined ? undefined : body instanceof Buffer ? body : JSON.stringify(body) });
      const buf = Buffer.from(await res.arrayBuffer());
      let data: any = null;
      if ((res.headers.get('content-type') ?? '').includes('application/json')) data = JSON.parse(buf.toString('utf8'));
      return { status: res.status, data, headers: res.headers, buf };
    },
  };
  return c;
}

export const OWNER = { fullName: 'Asha Owner', username: 'owner', password: 'Owner123pass', pin: '2580', employeeCode: 'OWNER' };

/** Runs first-time setup and returns an admin client logged in as the owner. */
export async function setupShop(base: string, shop: Record<string, unknown> = {}): Promise<Client> {
  const anon = client(base);
  const r = await anon.call('POST', '/api/setup', { shop: { name: 'Test Shop', address: '12 MG Road\nBengaluru', phone: '9999999999', ...shop }, owner: OWNER });
  if (r.status !== 200) throw new Error('setup failed: ' + JSON.stringify(r.data));
  return client(base, { token: r.data.token });
}

export async function createCashier(admin: Client, code: string, pin = '4826', permissions?: string[]): Promise<any> {
  const r = await admin.call('POST', '/api/admin/users', { fullName: `Cashier ${code}`, employeeCode: code, pin, role: 'cashier', ...(permissions ? { permissions } : {}) });
  if (r.status !== 200) throw new Error('create cashier failed: ' + JSON.stringify(r.data));
  return r.data;
}

export async function posLogin(base: string, code: string, pin: string, deviceToken?: string): Promise<Client> {
  const c = client(base, { deviceToken });
  const r = await c.call('POST', '/api/auth/pos-login', { employeeCode: code, pin });
  if (r.status !== 200) throw new Error('pos login failed: ' + JSON.stringify(r.data));
  c.token = r.data.token;
  return c;
}

export const key = () => crypto.randomUUID();

/** First non-loopback IPv4 address of this machine (used to simulate another computer on the LAN). */
export function lanIp(): string | null {
  for (const list of Object.values(os.networkInterfaces())) for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) return a.address;
  return null;
}
