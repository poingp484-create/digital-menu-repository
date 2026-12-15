// Minimal, dependency-free HTTP router.
import http from 'node:http';
import { URL } from 'node:url';

export class ApiError extends Error {
  constructor(public status: number, message: string, public code = 'error') {
    super(message);
  }
}

export interface RawResponse {
  __raw: true;
  status?: number;
  contentType: string;
  body: Buffer | string;
  filename?: string;
  headers?: Record<string, string>;
}

export function raw(contentType: string, body: Buffer | string, filename?: string): RawResponse {
  return { __raw: true, contentType, body, filename };
}

export interface Req {
  method: string;
  path: string;
  query: URLSearchParams;
  params: Record<string, string>;
  headers: http.IncomingHttpHeaders;
  body: any;
  rawBody: Buffer;
  ip: string;
  isLocal: boolean;
  ctx: Record<string, any>; // filled by middleware (user, session, device)
}

export type Handler = (req: Req) => unknown | Promise<unknown>;
type Middleware = (req: Req) => void | Promise<void>;

interface Route {
  method: string;
  parts: string[];
  handler: Handler;
  mw: Middleware[];
}

const MAX_BODY = 25 * 1024 * 1024;

export class Router {
  private routes: Route[] = [];

  add(method: string, pattern: string, ...fns: [...Middleware[], Handler]): void {
    const handler = fns.pop() as Handler;
    this.routes.push({ method, parts: pattern.split('/').filter(Boolean), handler, mw: fns as Middleware[] });
  }
  get(p: string, ...f: [...Middleware[], Handler]) { this.add('GET', p, ...f); }
  post(p: string, ...f: [...Middleware[], Handler]) { this.add('POST', p, ...f); }
  put(p: string, ...f: [...Middleware[], Handler]) { this.add('PUT', p, ...f); }
  del(p: string, ...f: [...Middleware[], Handler]) { this.add('DELETE', p, ...f); }

  match(method: string, path: string): { route: Route; params: Record<string, string> } | null {
    const parts = path.split('/').filter(Boolean);
    for (const r of this.routes) {
      if (r.method !== method || r.parts.length !== parts.length) continue;
      const params: Record<string, string> = {};
      let ok = true;
      for (let i = 0; i < parts.length; i++) {
        if (r.parts[i].startsWith(':')) params[r.parts[i].slice(1)] = decodeURIComponent(parts[i]);
        else if (r.parts[i] !== parts[i]) { ok = false; break; }
      }
      if (ok) return { route: r, params };
    }
    return null;
  }

  async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<boolean> {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const m = this.match(req.method ?? 'GET', url.pathname);
    if (!m) return false;
    const ip = normalizeIp(req.socket.remoteAddress ?? '');
    const r: Req = {
      method: req.method ?? 'GET',
      path: url.pathname,
      query: url.searchParams,
      params: m.params,
      headers: req.headers,
      body: undefined,
      rawBody: Buffer.alloc(0),
      ip,
      isLocal: ip === '127.0.0.1' || ip === '::1',
      ctx: {},
    };
    try {
      if (r.method !== 'GET' && r.method !== 'HEAD') {
        r.rawBody = await readBody(req);
        const ct = String(req.headers['content-type'] ?? '');
        if (ct.includes('application/json')) {
          try {
            r.body = r.rawBody.length ? JSON.parse(r.rawBody.toString('utf8')) : {};
          } catch {
            throw new ApiError(400, 'Invalid JSON body');
          }
        } else r.body = {};
      }
      for (const mw of m.route.mw) await mw(r);
      const result = await m.route.handler(r);
      send(res, result);
    } catch (e: any) {
      if (e instanceof ApiError) {
        sendJson(res, e.status, { error: e.message, code: e.code });
      } else if (e && typeof e.message === 'string' && /constraint|cannot be|ABORT/i.test(e.message) && e.code === 'ERR_SQLITE_ERROR') {
        sendJson(res, 409, { error: cleanSqliteMessage(e.message), code: 'conflict' });
      } else {
        console.error('[server] unhandled error', e);
        sendJson(res, 500, { error: 'Internal server error', code: 'internal' });
      }
    }
    return true;
  }
}

function cleanSqliteMessage(m: string): string {
  if (/UNIQUE constraint failed: (\w+)\.(\w+)/.test(m)) {
    const [, , col] = m.match(/UNIQUE constraint failed: (\w+)\.(\w+)/)!;
    return `That ${col.replace(/_/g, ' ')} is already in use`;
  }
  return m.replace(/^.*?:\s*/, '');
}

export function normalizeIp(ip: string): string {
  return ip.startsWith('::ffff:') ? ip.slice(7) : ip;
}

function readBody(req: http.IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new ApiError(413, 'Request is too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
  'X-Frame-Options': 'DENY',
};

export function sendJson(res: http.ServerResponse, status: number, data: unknown): void {
  const body = JSON.stringify(data ?? null);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...SECURITY_HEADERS });
  res.end(body);
}

function send(res: http.ServerResponse, result: unknown): void {
  if (result && typeof result === 'object' && (result as RawResponse).__raw) {
    const r = result as RawResponse;
    const headers: Record<string, string> = { 'Content-Type': r.contentType, ...SECURITY_HEADERS, ...(r.headers ?? {}) };
    if (r.filename) headers['Content-Disposition'] = `attachment; filename="${r.filename.replace(/[^\w.\-]/g, '_')}"`;
    res.writeHead(r.status ?? 200, headers);
    res.end(r.body);
    return;
  }
  sendJson(res, 200, result ?? { ok: true });
}

// ---------------------------------------------------------------- input validation helpers

export function str(v: unknown, field: string, opts: { min?: number; max?: number; optional?: boolean } = {}): string {
  if (v === undefined || v === null) {
    if (opts.optional) return '';
    throw new ApiError(400, `${field} is required`);
  }
  if (typeof v !== 'string' && typeof v !== 'number') throw new ApiError(400, `${field} must be text`);
  const s = String(v).trim();
  if ((opts.min ?? (opts.optional ? 0 : 1)) > s.length) throw new ApiError(400, `${field} is required`);
  if (s.length > (opts.max ?? 500)) throw new ApiError(400, `${field} is too long`);
  return s;
}

export function int(v: unknown, field: string, opts: { min?: number; max?: number; optional?: boolean; def?: number } = {}): number {
  if (v === undefined || v === null || v === '') {
    if (opts.def !== undefined) return opts.def;
    if (opts.optional) return 0;
    throw new ApiError(400, `${field} is required`);
  }
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isSafeInteger(n)) throw new ApiError(400, `${field} must be a whole number`);
  if (opts.min !== undefined && n < opts.min) throw new ApiError(400, `${field} must be at least ${opts.min}`);
  if (opts.max !== undefined && n > opts.max) throw new ApiError(400, `${field} must be at most ${opts.max}`);
  return n;
}

export function bool(v: unknown): boolean {
  return v === true || v === 1 || v === '1' || v === 'true';
}

export function optId(v: unknown, field: string): number | null {
  if (v === undefined || v === null || v === '' || v === 0) return null;
  return int(v, field, { min: 1 });
}

export function dateStr(v: unknown, field: string): string {
  const s = str(v, field, { max: 10 });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) throw new ApiError(400, `${field} must be a date (YYYY-MM-DD)`);
  return s;
}
