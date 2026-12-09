import { describe, expect, it } from "vitest";
import { applyResults, latestByProduct, type QueuedEntry } from "./count-queue";

const e = (id: string, product: string, qty: number, at: string): QueuedEntry => ({
  entry_id: id, count_id: "c", product_id: product, counted_qty: qty, counted_at: at, device_id: "d", state: "pending",
});

describe("count queue", () => {
  it("removes recorded, duplicate and conflict entries, keeps unanswered ones", () => {
    const q = [e("1", "a", 5, "t1"), e("2", "b", 3, "t2"), e("3", "c", 1, "t3"), e("4", "d", 2, "t4")];
    const r = applyResults(q, [
      { entry_id: "1", status: "recorded" }, { entry_id: "2", status: "duplicate" }, { entry_id: "3", status: "conflict" },
    ]);
    expect(r.done).toEqual(["1", "2", "3"]);
    expect(r.conflicts).toEqual(["c"]);
    expect(r.keep.map((x) => x.entry_id)).toEqual(["4"]);
  });

  it("never drops a rejected entry: it stays with the reason", () => {
    const r = applyResults([e("1", "a", 5, "t1")], [{ entry_id: "1", status: "rejected", reason: "INVALID_QUANTITY" }]);
    expect(r.done).toEqual([]);
    expect(r.keep).toEqual([{ ...e("1", "a", 5, "t1"), state: "rejected", reason: "INVALID_QUANTITY" }]);
    expect(r.rejected).toHaveLength(1);
  });

  it("shows the latest typed quantity per product", () => {
    const m = latestByProduct([e("1", "a", 5, "2026-01-01T10:00:00Z"), e("2", "a", 7, "2026-01-01T10:05:00Z"), e("3", "b", 1, "2026-01-01T09:00:00Z")]);
    expect(m.get("a")!.counted_qty).toBe(7);
    expect(m.get("b")!.counted_qty).toBe(1);
  });
});
