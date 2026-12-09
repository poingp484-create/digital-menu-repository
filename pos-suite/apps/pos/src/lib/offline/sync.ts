import { enqueueSale, listQueue, removeQueued, updateCatalogStock, updateQueued, type QueuedSale } from "./db";

/**
 * Sale submission and the offline synchronisation engine.
 *
 * Guarantees:
 *  - Every sale carries a client_txn_id created BEFORE the first attempt. The
 *    server is idempotent on it, so retries and duplicate syncs never create a
 *    second sale or deduct stock twice.
 *  - A sale whose request failed for network reasons (or whose outcome is unknown,
 *    e.g. a timeout) is stored in IndexedDB and retried; it is never treated as
 *    confirmed until the server returns it.
 *  - A sale the server rejects (e.g. stock sold elsewhere) is kept as 'rejected',
 *    recorded on the server for review, and shown to the user. Nothing is dropped.
 */
export type SubmitOutcome =
  | { kind: "confirmed"; result: SaleResult }
  | { kind: "queued"; item: QueuedSale }
  | { kind: "rejected"; error: ApiError };

export interface ApiError { code: string; message: string; details?: unknown }
export interface SaleResult {
  replayed: boolean;
  document: { sale: Record<string, unknown> & { id: string; invoice_number: string; grand_total: number }; items: Record<string, unknown>[]; payments: Record<string, unknown>[]; business: Record<string, unknown>; cashier: Record<string, unknown> };
  stock: { product_id: string; qty_available: number }[];
}

export type Fetcher = (input: string, init: RequestInit) => Promise<Response>;

const TIMEOUT_MS = 15_000;

/** Errors that mean "the server decided": retrying the same payload cannot succeed. */
function isFinalRejection(status: number, code: string): boolean {
  if (status === 401) return false;            // signed out: retry after login
  if (status >= 500 || status === 429) return false;
  return status >= 400 && code !== "UNKNOWN";
}

async function post(fetcher: Fetcher, url: string, body: unknown): Promise<{ status: number; json: unknown } | { network: true }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetcher(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: ctrl.signal,
      credentials: "same-origin",
    });
    let json: unknown = null;
    try { json = await res.json(); } catch { /* empty body */ }
    return { status: res.status, json };
  } catch {
    return { network: true };
  } finally {
    clearTimeout(timer);
  }
}

export interface SubmitInput {
  payload: Record<string, unknown> & { client_txn_id: string };
  userId: string;
  preview: QueuedSale["preview"];
  offlineAllowed: boolean;
  shiftId: string | null;
  deviceId: string;
}

/** Online-first submit; falls back to the durable queue when the network fails. */
export async function submitSale(input: SubmitInput, fetcher: Fetcher = fetch): Promise<SubmitOutcome> {
  const online = typeof navigator === "undefined" || navigator.onLine !== false;
  if (online) {
    const r = await post(fetcher, "/api/sales", input.payload);
    if (!("network" in r)) {
      if (r.status >= 200 && r.status < 300) {
        const result = r.json as SaleResult;
        await updateCatalogStock(result.stock ?? []);
        return { kind: "confirmed", result };
      }
      const err = ((r.json as { error?: ApiError } | null)?.error) ?? { code: "UNKNOWN", message: `Server error ${r.status}` };
      if (isFinalRejection(r.status, err.code)) return { kind: "rejected", error: err };
      // 5xx / 401 / 429: outcome unknown or temporary → fall through to the queue.
    }
  }
  if (!input.offlineAllowed) {
    return { kind: "rejected", error: { code: "OFFLINE_DISABLED", message: "No connection, and offline billing is disabled. The bill was NOT saved." } };
  }
  const item: QueuedSale = {
    client_txn_id: input.payload.client_txn_id,
    user_id: input.userId,
    payload: {
      ...input.payload,
      offline: { device_id: input.deviceId, created_at: new Date().toISOString(), shift_id: input.shiftId },
    },
    status: "pending",
    attempts: 0,
    last_error: null,
    created_at: new Date().toISOString(),
    next_attempt_at: 0,
    preview: input.preview,
  };
  await enqueueSale(item);
  notifyQueueChanged();
  return { kind: "queued", item };
}

export interface SyncReport { confirmed: number; rejected: number; remaining: number }

let syncing = false;

/** Sends queued sales oldest-first. Safe to call repeatedly (single-flight). */
export async function syncQueue(userId: string, fetcher: Fetcher = fetch, now = Date.now()): Promise<SyncReport> {
  const report: SyncReport = { confirmed: 0, rejected: 0, remaining: 0 };
  if (syncing) return report;
  syncing = true;
  try {
    const items = (await listQueue()).filter((i) => i.user_id === userId && i.status !== "rejected");
    for (const item of items) {
      if (item.next_attempt_at > now) { report.remaining++; continue; }
      await updateQueued(item.client_txn_id, { status: "syncing" });
      const r = await post(fetcher, "/api/sales", item.payload);
      if ("network" in r) {
        await backoff(item, { code: "NETWORK", message: "No connection" }, now);
        report.remaining++;
        break; // still offline: stop for now
      }
      if (r.status >= 200 && r.status < 300) {
        const result = r.json as SaleResult;
        await updateCatalogStock(result.stock ?? []);
        await removeQueued(item.client_txn_id);
        report.confirmed++;
        continue;
      }
      const err = ((r.json as { error?: ApiError } | null)?.error) ?? { code: "UNKNOWN", message: `Server error ${r.status}` };
      if (isFinalRejection(r.status, err.code)) {
        await updateQueued(item.client_txn_id, { status: "rejected", last_error: err, attempts: item.attempts + 1 });
        // Record on the server so a manager sees it (best effort; retried on next sync if it fails).
        await post(fetcher, "/api/sales/rejections", { payload: item.payload, error: err });
        report.rejected++;
      } else {
        await backoff(item, err, now);
        report.remaining++;
      }
    }
  } finally {
    syncing = false;
    notifyQueueChanged();
  }
  return report;
}

async function backoff(item: QueuedSale, err: ApiError, now: number) {
  const attempts = item.attempts + 1;
  const delay = Math.min(5 * 60_000, 2_000 * 2 ** Math.min(attempts, 8));
  await updateQueued(item.client_txn_id, { status: "pending", attempts, last_error: err, next_attempt_at: now + delay });
}

/** Rejected sales are only removed by an explicit user action after review. */
export async function dismissRejected(id: string) {
  await removeQueued(id);
  notifyQueueChanged();
}

const listeners = new Set<() => void>();
export function onQueueChanged(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export function notifyQueueChanged() {
  listeners.forEach((fn) => fn());
}
