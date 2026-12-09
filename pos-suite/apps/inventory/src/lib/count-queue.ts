/**
 * Offline queue for stock-count entries.
 *
 * Each entry gets an id on the device. The server stores entries by that id, so sending the same entry
 * twice (flaky network, retry after reconnect) records it once. Entries stay on the device until the
 * server has answered for them; nothing is dropped silently. A rejected entry stays visible with the
 * reason until the person dismisses it.
 */
export interface QueuedEntry {
  entry_id: string;
  count_id: string;
  product_id: string;
  counted_qty: number;
  counted_at: string;   // device time; the server only trusts it within the count window
  device_id: string;
  state: "pending" | "rejected";
  reason?: string;
}
export interface ServerResult { entry_id: string; status: "recorded" | "conflict" | "duplicate" | "rejected"; reason?: string }

/** Applies the server's answers: accepted entries leave the queue, rejected ones stay with their reason. */
export function applyResults(queue: QueuedEntry[], results: ServerResult[]): { keep: QueuedEntry[]; done: string[]; conflicts: string[]; rejected: QueuedEntry[] } {
  const byId = new Map(results.map((r) => [String(r.entry_id), r]));
  const keep: QueuedEntry[] = [];
  const done: string[] = [];
  const conflicts: string[] = [];
  const rejected: QueuedEntry[] = [];
  for (const e of queue) {
    const r = byId.get(e.entry_id);
    if (!r) { keep.push(e); continue; }                       // not answered: try again later
    if (r.status === "rejected") {
      const x = { ...e, state: "rejected" as const, reason: r.reason ?? "Rejected" };
      keep.push(x); rejected.push(x);
    } else {
      done.push(e.entry_id);
      if (r.status === "conflict") conflicts.push(e.product_id);
    }
  }
  return { keep, done, conflicts, rejected };
}

/** Latest queued quantity per product (what the person last typed), for display while unsynced. */
export function latestByProduct(queue: QueuedEntry[]): Map<string, QueuedEntry> {
  const m = new Map<string, QueuedEntry>();
  for (const e of queue) {
    const cur = m.get(e.product_id);
    if (!cur || cur.counted_at <= e.counted_at) m.set(e.product_id, e);
  }
  return m;
}

const DB = "inventory-counts";
const STORE = "entries";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      const s = req.result.createObjectStore(STORE, { keyPath: "entry_id" });
      s.createIndex("count_id", "count_id");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const r = fn(t.objectStore(STORE));
    t.oncomplete = () => { db.close(); resolve(r ? (r as IDBRequest<T>).result : undefined); };
    t.onerror = () => { db.close(); reject(t.error); };
  });
}

export const countQueue = {
  async list(countId: string): Promise<QueuedEntry[]> {
    const all = await tx<QueuedEntry[]>("readonly", (s) => s.index("count_id").getAll(countId));
    return (all ?? []).sort((a, b) => a.counted_at.localeCompare(b.counted_at));
  },
  async add(e: QueuedEntry): Promise<void> { await tx("readwrite", (s) => { s.put(e); }); },
  async remove(ids: string[]): Promise<void> { if (ids.length) await tx("readwrite", (s) => { for (const id of ids) s.delete(id); }); },
  async put(list: QueuedEntry[]): Promise<void> { if (list.length) await tx("readwrite", (s) => { for (const e of list) s.put(e); }); },
};

export function deviceId(): string {
  const k = "inventory-device-id";
  let id = localStorage.getItem(k);
  if (!id) { id = crypto.randomUUID(); localStorage.setItem(k, id); }
  return id;
}
