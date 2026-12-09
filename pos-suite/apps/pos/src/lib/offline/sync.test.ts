import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import { listQueue, replaceCatalog, getCatalog, resetDbForTests } from "./db";
import { submitSale, syncQueue, dismissRejected, type Fetcher } from "./sync";

const USER = "user-1";

function payload(id: string) {
  return { client_txn_id: id, items: [{ product_id: "p1", quantity: 1 }], payments: [{ method: "cash", amount: "100.00" }] };
}
const preview = { grand_total: "100.00", item_count: 1, lines: [{ product_id: "p1", quantity: "1" }] };
const input = (id: string) => ({ payload: payload(id), userId: USER, preview, offlineAllowed: true, shiftId: "s1", deviceId: "dev" });

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}
const confirmed = (id: string) => json(200, { replayed: false, document: { sale: { id, invoice_number: "INV2627-000001", grand_total: 100 }, items: [], payments: [], business: {}, cashier: {} }, stock: [{ product_id: "p1", qty_available: 4 }] });
const networkDown: Fetcher = async () => { throw new TypeError("Failed to fetch"); };

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  resetDbForTests();
  await replaceCatalog([{ id: "p1", sku: "A", barcode: null, name: "A", category_id: null, unit: "pcs", allow_fractional_qty: false, selling_price: "100.00", price_includes_tax: true, gst_rate: "0", hsn_sac: null, track_inventory: true, qty_available: "5", status: "active" }]);
});

describe("submitSale", () => {
  it("online success is confirmed and updates cached stock", async () => {
    const out = await submitSale(input("t1"), async () => confirmed("t1"));
    expect(out.kind).toBe("confirmed");
    expect((await getCatalog())[0]!.qty_available).toBe("4");
    expect(await listQueue()).toEqual([]);
  });

  it("network failure queues the sale durably with offline metadata — never confirmed", async () => {
    const out = await submitSale(input("t2"), networkDown);
    expect(out.kind).toBe("queued");
    const q = await listQueue();
    expect(q).toHaveLength(1);
    expect(q[0]!.payload.offline).toMatchObject({ device_id: "dev", shift_id: "s1" });
    expect(q[0]!.status).toBe("pending");
  });

  it("server error (outcome unknown) queues instead of failing silently", async () => {
    const out = await submitSale(input("t3"), async () => json(503, { error: { code: "UNKNOWN", message: "down" } }));
    expect(out.kind).toBe("queued");
  });

  it("business rejection online is reported, not queued", async () => {
    const out = await submitSale(input("t4"), async () => json(409, { error: { code: "INSUFFICIENT_STOCK", message: "x" } }));
    expect(out).toMatchObject({ kind: "rejected", error: { code: "INSUFFICIENT_STOCK" } });
    expect(await listQueue()).toEqual([]);
  });

  it("refuses to save when offline billing is disabled", async () => {
    const out = await submitSale({ ...input("t5"), offlineAllowed: false }, networkDown);
    expect(out).toMatchObject({ kind: "rejected", error: { code: "OFFLINE_DISABLED" } });
    expect(await listQueue()).toEqual([]);
  });
});

describe("syncQueue", () => {
  it("retries after network interruption and removes only after confirmation", async () => {
    await submitSale(input("a"), networkDown);
    await submitSale(input("b"), networkDown);
    let r = await syncQueue(USER, networkDown, Date.now());
    expect(r.confirmed).toBe(0);
    expect(await listQueue()).toHaveLength(2);
    const calls: string[] = [];
    r = await syncQueue(USER, async (_u, init) => {
      const id = JSON.parse(String(init.body)).client_txn_id;
      calls.push(id);
      return confirmed(id);
    }, Date.now() + 10 * 60_000);
    expect(r.confirmed).toBe(2);
    expect(calls).toEqual(["a", "b"]); // oldest first
    expect(await listQueue()).toEqual([]);
  });

  it("duplicate sync: a replayed confirmation is treated as success", async () => {
    await submitSale(input("dup"), networkDown);
    const r = await syncQueue(USER, async () => json(200, { replayed: true, document: { sale: { id: "dup" } }, stock: [] }), Date.now() + 60_000);
    expect(r.confirmed).toBe(1);
    expect(await listQueue()).toEqual([]);
  });

  it("server rejection keeps the sale as 'rejected', records it on the server, and needs a person to dismiss it", async () => {
    await submitSale(input("rej"), networkDown);
    const posted: string[] = [];
    const r = await syncQueue(USER, async (url) => {
      posted.push(url);
      return url.endsWith("/rejections") ? json(200, {}) : json(409, { error: { code: "INSUFFICIENT_STOCK", message: "x" } });
    }, Date.now() + 60_000);
    expect(r.rejected).toBe(1);
    expect(posted).toEqual(["/api/sales", "/api/sales/rejections"]);
    const q = await listQueue();
    expect(q[0]).toMatchObject({ status: "rejected", last_error: { code: "INSUFFICIENT_STOCK" } });
    // Further syncs do not resend a rejected sale.
    await syncQueue(USER, async () => { throw new Error("should not be called"); }, Date.now() + 120_000);
    await dismissRejected("rej");
    expect(await listQueue()).toEqual([]);
  });

  it("backs off after temporary errors", async () => {
    await submitSale(input("bo"), networkDown);
    const t0 = Date.now() + 60_000;
    await syncQueue(USER, async () => json(500, { error: { code: "UNKNOWN", message: "x" } }), t0);
    const q = await listQueue();
    expect(q[0]!.attempts).toBe(1);
    expect(q[0]!.next_attempt_at).toBeGreaterThan(t0);
    let called = false;
    await syncQueue(USER, async () => { called = true; return confirmed("bo"); }, t0 + 100);
    expect(called).toBe(false);
  });

  it("only syncs the signed-in user's sales", async () => {
    await submitSale(input("mine"), networkDown);
    const r = await syncQueue("someone-else", async () => confirmed("x"), Date.now() + 60_000);
    expect(r.confirmed).toBe(0);
    expect(await listQueue()).toHaveLength(1);
  });
});
