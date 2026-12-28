// HTTP client for the ShopPOS server. In the desktop apps the page is served from app:// and
// requests to /api are forwarded by the Electron main process to the shop server.

export class ApiError extends Error {
  constructor(public status: number, message: string, public code = 'error') {
    super(message);
  }
}

const SESSION_CODES = ['unauthenticated', 'session_expired', 'session_locked'];

type Listener = (e: ApiError) => void;

export class Api {
  token: string | null;
  private authListeners: Listener[] = [];

  constructor(private storageKey: string) {
    this.token = sessionStorage.getItem(storageKey);
  }

  setToken(t: string | null) {
    this.token = t;
    if (t) sessionStorage.setItem(this.storageKey, t);
    else sessionStorage.removeItem(this.storageKey);
  }

  onAuthError(fn: Listener) {
    this.authListeners.push(fn);
  }

  async request<T = any>(method: string, path: string, body?: unknown, opts: { background?: boolean; raw?: boolean; contentType?: string } = {}): Promise<T> {
    const headers: Record<string, string> = {};
    const usedToken = this.token;
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    if (opts.background) headers['X-Background'] = '1';
    let payload: BodyInit | undefined;
    if (body instanceof Blob || body instanceof ArrayBuffer) {
      payload = body as BodyInit;
      headers['Content-Type'] = opts.contentType ?? 'application/octet-stream';
    } else if (body !== undefined) {
      payload = JSON.stringify(body);
      headers['Content-Type'] = 'application/json';
    }
    let res: Response;
    try {
      res = await fetch(path, { method, headers, body: payload });
    } catch {
      throw new ApiError(0, 'Cannot reach the shop server. Check that the server computer is on and connected to the network.', 'offline');
    }
    if (opts.raw && res.ok) return (await res.blob()) as T;
    const isJson = (res.headers.get('content-type') ?? '').includes('application/json');
    const data = isJson ? await res.json() : null;
    if (!res.ok) {
      const err = new ApiError(res.status, data?.error ?? (res.status === 502 ? 'Cannot reach the shop server.' : `Request failed (${res.status})`), data?.code ?? (res.status === 502 ? 'offline' : 'error'));
      // Only a problem with this login counts: a wrong PIN typed somewhere, or a late answer for the previous cashier, does not sign anyone out.
      const loginEnded = !!usedToken && usedToken === this.token && SESSION_CODES.includes(err.code);
      if (loginEnded || err.code === 'device_not_paired') this.authListeners.forEach((l) => l(err));
      throw err;
    }
    return data as T;
  }

  get<T = any>(path: string, opts?: { background?: boolean }) { return this.request<T>('GET', path, undefined, opts); }
  post<T = any>(path: string, body?: unknown) { return this.request<T>('POST', path, body ?? {}); }
  put<T = any>(path: string, body?: unknown) { return this.request<T>('PUT', path, body ?? {}); }
}

export function uuid(): string {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

/** Downloads a file from the API (sends the auth header, then saves via a blob link). */
export async function downloadFile(api: Api, path: string, filename: string): Promise<void> {
  const blob = await api.request<Blob>('GET', path, undefined, { raw: true });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function todayStr(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function addDays(date: string, n: number): string {
  const d = new Date(date + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return todayStr(d);
}

export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function fmtTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
}

export function fmtDate(s: string | null | undefined): string {
  if (!s) return '—';
  const d = new Date(s.length === 10 ? s + 'T12:00:00' : s);
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}
