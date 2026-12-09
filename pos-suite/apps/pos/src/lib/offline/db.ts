import { openDB, type DBSchema, type IDBPDatabase } from "idb";

/**
 * Durable browser storage for offline billing (IndexedDB).
 *  - catalog:  last-known products + available stock (for search and the offline stock policy)
 *  - meta:     business profile, settings, payment methods, user/shift snapshot
 *  - queue:    sales waiting for server confirmation. A sale is removed from here ONLY
 *              after the server confirmed it (or replayed it); rejected sales stay
 *              with status 'rejected' until a person dismisses them.
 */
export interface CatalogProduct {
  id: string;
  sku: string;
  barcode: string | null;
  name: string;
  category_id: string | null;
  unit: string;
  allow_fractional_qty: boolean;
  selling_price: string;
  price_includes_tax: boolean;
  gst_rate: string;
  hsn_sac: string | null;
  track_inventory: boolean;
  qty_available: string | null;
  status: string;
}

export type QueueStatus = "pending" | "syncing" | "rejected";

export interface QueuedSale {
  client_txn_id: string;
  user_id: string;
  payload: Record<string, unknown>;
  status: QueueStatus;
  attempts: number;
  last_error: { code: string; message: string; details?: unknown } | null;
  created_at: string;
  next_attempt_at: number;
  preview: { grand_total: string; item_count: number; lines: { product_id: string; quantity: string }[]; receipt?: ProvisionalReceipt };
}

/** What a provisional (not yet confirmed) receipt shows. Not a tax invoice. */
export interface ProvisionalReceipt {
  business_name: string;
  cashier_name: string;
  created_at: string;
  lines: { name: string; quantity: string; unit: string; unit_price: string; line_total: string }[];
  discount_total: string;
  tax_total: string;
  round_off: string;
  grand_total: string;
  payments: { method: string; amount: string; tendered?: string }[];
  customer_name?: string;
}

interface PosDB extends DBSchema {
  catalog: { key: string; value: CatalogProduct; indexes: { by_sku: string; by_barcode: string } };
  meta: { key: string; value: { key: string; value: unknown; saved_at: string } };
  queue: { key: string; value: QueuedSale; indexes: { by_status: string; by_created: string } };
}

let dbPromise: Promise<IDBPDatabase<PosDB>> | null = null;

export function posDb(name = "pos-offline"): Promise<IDBPDatabase<PosDB>> {
  if (!dbPromise) {
    dbPromise = openDB<PosDB>(name, 1, {
      upgrade(db) {
        const c = db.createObjectStore("catalog", { keyPath: "id" });
        c.createIndex("by_sku", "sku");
        c.createIndex("by_barcode", "barcode");
        db.createObjectStore("meta", { keyPath: "key" });
        const q = db.createObjectStore("queue", { keyPath: "client_txn_id" });
        q.createIndex("by_status", "status");
        q.createIndex("by_created", "created_at");
      },
    });
  }
  return dbPromise;
}

/** For tests: forget the cached connection. */
export function resetDbForTests() {
  dbPromise = null;
}

export async function replaceCatalog(products: CatalogProduct[]) {
  const db = await posDb();
  const tx = db.transaction("catalog", "readwrite");
  await tx.store.clear();
  for (const p of products) await tx.store.put(p);
  await tx.done;
}

export async function updateCatalogStock(updates: { product_id: string; qty_available: number | string }[]) {
  const db = await posDb();
  const tx = db.transaction("catalog", "readwrite");
  for (const u of updates) {
    const p = await tx.store.get(u.product_id);
    if (p) await tx.store.put({ ...p, qty_available: String(u.qty_available) });
  }
  await tx.done;
}

export async function getCatalog(): Promise<CatalogProduct[]> {
  return (await posDb()).getAll("catalog");
}

export async function setMeta(key: string, value: unknown) {
  await (await posDb()).put("meta", { key, value, saved_at: new Date().toISOString() });
}

export async function getMeta<T>(key: string): Promise<{ value: T; saved_at: string } | null> {
  const row = await (await posDb()).get("meta", key);
  return row ? { value: row.value as T, saved_at: row.saved_at } : null;
}

export async function enqueueSale(item: QueuedSale) {
  const db = await posDb();
  // put() keeps an existing entry's key: re-queuing the same client_txn_id never duplicates it.
  await db.put("queue", item);
}

export async function listQueue(): Promise<QueuedSale[]> {
  const all = await (await posDb()).getAllFromIndex("queue", "by_created");
  return all;
}

export async function updateQueued(id: string, patch: Partial<QueuedSale>) {
  const db = await posDb();
  const tx = db.transaction("queue", "readwrite");
  const cur = await tx.store.get(id);
  if (cur) await tx.store.put({ ...cur, ...patch });
  await tx.done;
}

export async function removeQueued(id: string) {
  await (await posDb()).delete("queue", id);
}
