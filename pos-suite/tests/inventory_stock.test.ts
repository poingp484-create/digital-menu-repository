import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { createProduct, createTenant, mustSell, salePayload, sell, startShift, type Client, type Tenant } from "./helpers";
import { call, employeeWith, failCode, movements, onHand, setSettings, sleep } from "./inventory_helpers";

let t: Tenant;
let cashier: Awaited<ReturnType<typeof employeeWith>>;
let operator: Awaited<ReturnType<typeof employeeWith>>;   // stock_operator: no approval rights, no costs
let manager: Awaited<ReturnType<typeof employeeWith>>;    // manager: approvals.decide

beforeAll(async () => {
  t = await createTenant();
  cashier = await employeeWith(t, "cashier");
  operator = await employeeWith(t, "stock_operator");
  manager = await employeeWith(t, "manager");
  await startShift(cashier.client, 0);
});

/** Sells qty units of a ₹100 (tax-inclusive) product. */
async function saleOf(productId: string, qty: number, txn = randomUUID()) {
  return mustSell(cashier.client, salePayload([{ product_id: productId, quantity: qty }], [{ method: "cash", amount: `${qty * 100}.00` }], { client_txn_id: txn }));
}

describe("POS integration", () => {
  it("each sale deducts exactly once: 100 − 2 − 1 − 4 = 93, and a replay deducts nothing", async () => {
    const p = await createProduct(t, { price: "100.00", stock: 100, cost: 60 });
    const txn = randomUUID();
    await saleOf(p.id, 2, txn);
    await saleOf(p.id, 1);
    await saleOf(p.id, 4);
    const replay = await mustSell(cashier.client, salePayload([{ product_id: p.id, quantity: 2 }], [{ method: "cash", amount: "200.00" }], { client_txn_id: txn }));
    expect(replay.replayed).toBe(true);
    expect(await onHand(t, p.id)).toMatchObject({ on_hand: 93, available: 93 });
    const sales = (await movements(t, p.id)).filter((m) => m.movement_type === "sale");
    expect(sales.map((m) => m.quantity)).toEqual([-2, -1, -4]);
  });

  it("products created in Inventory are sellable in the POS", async () => {
    const created = await call(t.owner, "product_import", { p_rows: [{ sku: `IMP-${randomUUID().slice(0, 6)}`, name: "Imported tea", selling_price: "100", gst_rate: "18", opening_stock: "5", cost: "40" }], p_commit: true });
    expect(created.ok).toBe(true);
    const { data: p } = await cashier.client.from("products").select("id, name").eq("name", "Imported tea").single();
    await saleOf(p!.id, 2);
    expect(await onHand(t, p!.id)).toMatchObject({ on_hand: 3 });
  });

  it("an adjustment is what the POS sells against", async () => {
    const p = await createProduct(t, { price: "100.00", stock: 10, cost: 50 });
    const r = await call(t.owner, "stock_adjustment_request", { p_product_id: p.id, p_quantity: -6, p_reason_code: "correction", p_reason: "Shelf miscount" });
    expect(r).toMatchObject({ applied: true, resulting_qty: 4 });
    const { error } = await sell(cashier.client, salePayload([{ product_id: p.id, quantity: 5 }], [{ method: "cash", amount: "500.00" }]));
    expect(error?.message).toBe("INSUFFICIENT_STOCK");
    await saleOf(p.id, 4);
    expect(await onHand(t, p.id)).toMatchObject({ on_hand: 0 });
  });

  it("a stock change reaches a signed-in POS through Realtime", async () => {
    const p = await createProduct(t, { price: "100.00", stock: 10 });
    const events: Record<string, unknown>[] = [];
    const ch = cashier.client.channel(`inv-${p.id}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "inventory", filter: `product_id=eq.${p.id}` },
        (e) => events.push(e.new as Record<string, unknown>));
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Realtime subscribe timed out")), 15000);
      ch.subscribe((status) => { if (status === "SUBSCRIBED") { clearTimeout(timer); resolve(); } });
    });
    try {
      await sleep(2000);   // the server finishes registering the listener shortly after SUBSCRIBED
      await call(t.owner, "stock_adjustment_request", { p_product_id: p.id, p_quantity: 5, p_reason_code: "found", p_reason: "Found in store room" });
      // Earlier changes to the row may also be delivered; wait for the one carrying the adjustment.
      const seen = () => events.some((e) => Number(e.qty_on_hand) === 15);
      for (let i = 0; i < 50 && !seen(); i++) await sleep(200);
      expect(seen()).toBe(true);
    } finally {
      await cashier.client.removeChannel(ch);
    }
  }, 30000);
});

describe("stock adjustments", () => {
  it("an operator's adjustment waits for approval and is applied once on approval", async () => {
    const p = await createProduct(t, { stock: 10 });
    const r = await call(operator.client, "stock_adjustment_request", { p_product_id: p.id, p_quantity: -3, p_reason_code: "missing", p_reason: "Dropped" });
    expect(r.applied).toBe(false);
    expect(await onHand(t, p.id)).toMatchObject({ on_hand: 10 });
    await call(manager.client, "approval_decide", { p_request_id: r.approval_request_id, p_approve: true });
    expect(await onHand(t, p.id)).toMatchObject({ on_hand: 7 });
    const adj = (await movements(t, p.id)).filter((m) => m.movement_type === "adjustment_decrease");
    expect(adj).toHaveLength(1);
    expect(adj[0]).toMatchObject({ quantity: -3, previous_qty: 10, resulting_qty: 7, approval_request_id: r.approval_request_id });
    // Deciding again does nothing.
    expect(await failCode(manager.client, "approval_decide", { p_request_id: r.approval_request_id, p_approve: true })).toBeTruthy();
    expect(await onHand(t, p.id)).toMatchObject({ on_hand: 7 });
  });

  it("a rejected adjustment changes nothing", async () => {
    const p = await createProduct(t, { stock: 10 });
    const r = await call(operator.client, "stock_adjustment_request", { p_product_id: p.id, p_quantity: 4, p_reason_code: "found", p_reason: "Found box" });
    await call(manager.client, "approval_decide", { p_request_id: r.approval_request_id, p_approve: false, p_note: "Recount first" });
    expect(await onHand(t, p.id)).toMatchObject({ on_hand: 10 });
    const { data } = await operator.client.from("stock_adjustments").select("status").eq("id", r.adjustment_id).single();
    expect(data!.status).toBe("rejected");
  });

  it("an approver applies small changes directly; above the threshold it needs another approver", async () => {
    await setSettings(t, { stock_adjustment_approval_qty: 5 });
    try {
      const p = await createProduct(t, { stock: 20 });
      const small = await call(manager.client, "stock_adjustment_request", { p_product_id: p.id, p_quantity: -5, p_reason_code: "correction", p_reason: "Recount" });
      expect(small.applied).toBe(true);
      const big = await call(manager.client, "stock_adjustment_request", { p_product_id: p.id, p_quantity: -6, p_reason_code: "correction", p_reason: "Recount" });
      expect(big.applied).toBe(false);
      // Nobody approves their own request.
      expect(await failCode(manager.client, "approval_decide", { p_request_id: big.approval_request_id, p_approve: true })).toBeTruthy();
      expect(await onHand(t, p.id)).toMatchObject({ on_hand: 15 });
    } finally {
      await setSettings(t, { stock_adjustment_approval_qty: 0 });
    }
  });

  it("refuses to take stock below zero, zero changes and missing reasons", async () => {
    const p = await createProduct(t, { stock: 2 });
    expect(await failCode(t.owner, "stock_adjustment_request", { p_product_id: p.id, p_quantity: -3, p_reason_code: "correction", p_reason: "Too many" })).toBe("INSUFFICIENT_STOCK");
    expect(await failCode(t.owner, "stock_adjustment_request", { p_product_id: p.id, p_quantity: 0, p_reason_code: "correction", p_reason: "Nothing" })).toBe("INVALID_QUANTITY");
    expect(await failCode(t.owner, "stock_adjustment_request", { p_product_id: p.id, p_quantity: 1, p_reason_code: "correction", p_reason: "" })).toBe("REASON_REQUIRED");
    expect(await failCode(t.owner, "stock_adjustment_request", { p_product_id: p.id, p_quantity: 1, p_reason_code: "whatever", p_reason: "Unknown code" })).toBe("INVALID_REASON_CODE");
    expect(await failCode(cashier.client, "stock_adjustment_request", { p_product_id: p.id, p_quantity: 1, p_reason_code: "correction", p_reason: "Cashier" })).toBe("PERMISSION_DENIED");
  });

  it("movements can never be edited or deleted", async () => {
    const p = await createProduct(t, { stock: 2 });
    const { error: e1, count: c1 } = await t.owner.from("inventory_movements").update({ quantity: 99 }, { count: "exact" }).eq("product_id", p.id);
    expect(e1 !== null || c1 === 0).toBe(true);
    const { error: e2, count: c2 } = await t.owner.from("inventory_movements").delete({ count: "exact" }).eq("product_id", p.id);
    expect(e2 !== null || c2 === 0).toBe(true);
    expect(await movements(t, p.id)).toHaveLength(1);
  });
});

describe("damaged, expired and lost goods", () => {
  it("damaged goods move from sellable to the damaged bucket; lost goods leave stock; disposal empties damaged", async () => {
    const p = await createProduct(t, { stock: 10, cost: 20 });
    const d = await call(t.owner, "damage_report", { p: { product_id: p.id, quantity: 3, category: "damaged", description: "Crushed carton" } });
    expect(d.applied).toBe(true);
    expect(await onHand(t, p.id)).toMatchObject({ on_hand: 7, available: 7, damaged: 3 });
    const { data: cost } = await t.owner.from("damaged_goods_costs").select("value_at_cost").eq("id", d.damage_id).single();
    expect(Number(cost!.value_at_cost)).toBe(60);

    await call(t.owner, "damage_report", { p: { product_id: p.id, quantity: 2, category: "lost", description: "Missing after delivery" } });
    expect(await onHand(t, p.id)).toMatchObject({ on_hand: 5, damaged: 3 });

    expect(await failCode(manager.client, "damaged_dispose", { p_product_id: p.id, p_quantity: 4, p_reason: "Binned" })).toBe("INSUFFICIENT_STOCK");
    await call(manager.client, "damaged_dispose", { p_product_id: p.id, p_quantity: 3, p_reason: "Binned" });
    expect(await onHand(t, p.id)).toMatchObject({ on_hand: 5, damaged: 0 });
    expect(await failCode(operator.client, "damaged_dispose", { p_product_id: p.id, p_quantity: 1, p_reason: "Binned" })).toBe("PERMISSION_DENIED");
  });

  it("an operator's report waits for approval and shows no value to them", async () => {
    const p = await createProduct(t, { stock: 10, cost: 20 });
    const d = await call(operator.client, "damage_report", { p: { product_id: p.id, quantity: 1, category: "expired", description: "Past date" } });
    expect(d.applied).toBe(false);
    expect(await onHand(t, p.id)).toMatchObject({ on_hand: 10, damaged: 0 });
    const { data: req } = await t.owner.from("approval_requests").select("amount, type, payload").eq("id", d.approval_request_id).single();
    expect(req).toMatchObject({ type: "damage_writeoff", amount: null });
    expect(JSON.stringify(req!.payload)).not.toMatch(/cost|value/);
    const { error } = await operator.client.from("damaged_goods").select("value_at_cost").eq("id", d.damage_id);
    expect(error).not.toBeNull();
    const { data: own } = await operator.client.from("damaged_goods_costs").select("id").eq("id", d.damage_id);
    expect(own).toEqual([]);
    await call(manager.client, "approval_decide", { p_request_id: d.approval_request_id, p_approve: true });
    expect(await onHand(t, p.id)).toMatchObject({ on_hand: 9, damaged: 1 });
  });

  it("customer returns held for inspection are released to sellable or damaged stock", async () => {
    const p = await createProduct(t, { price: "100.00", stock: 10 });
    const doc = await saleOf(p.id, 3);
    await call(t.owner, "refund_request", { p_sale_id: doc.document.sale.id,
      p_items: [{ sale_item_id: doc.document.items[0]!.id, quantity: 3, disposition: "inspection" }],
      p_reason: "Customer says faulty", p_refund_method: "cash" });
    expect(await onHand(t, p.id)).toMatchObject({ on_hand: 7, pending: 3 });
    await call(t.owner, "inspection_release", { p_product_id: p.id, p_quantity: 2, p_to: "on_hand", p_note: "Works fine" });
    await call(t.owner, "inspection_release", { p_product_id: p.id, p_quantity: 1, p_to: "damaged", p_note: "Faulty" });
    expect(await onHand(t, p.id)).toMatchObject({ on_hand: 9, pending: 0, damaged: 1 });
    expect(await failCode(t.owner, "inspection_release", { p_product_id: p.id, p_quantity: 1, p_to: "on_hand" })).toBe("INSUFFICIENT_STOCK");
  });
});

describe("stock counting", () => {
  async function three(): Promise<[string, string, string]> {
    const a = await createProduct(t, { price: "100.00", stock: 50 });
    const b = await createProduct(t, { price: "100.00", stock: 30 });
    const c = await createProduct(t, { price: "100.00", stock: 15 });
    return [a.id, b.id, c.id];
  }
  async function items(countId: string, c: Client = t.owner) {
    const { data, error } = await c.from("stock_count_items").select("id, product_id, system_qty, counted_qty, variance, status, is_active, conflict").eq("stock_count_id", countId);
    if (error) throw error;
    return new Map(data!.map((i) => [i.product_id as string, i]));
  }

  it("50/50, 30→28, 15→17 with a sale during the count: the sale is not counted as a loss", async () => {
    const [a, b, c] = await three();
    const count = await call(t.owner, "stock_count_start", { p_scope: "products", p_product_ids: [a, b, c], p_note: "Aisle 3" });
    expect(count.count_number).toMatch(/^CNT\d{4}-\d{6}$/);
    await sleep(50);
    const countedAt = new Date().toISOString();      // the shelf is counted now…
    await sleep(50);
    await saleOf(b, 3);                               // …then a customer buys 3 before the count is entered
    const res = await call<any[]>(t.owner, "stock_count_record", { p_count_id: count.id, p_entries: [
      { entry_id: randomUUID(), product_id: a, counted_qty: 50, counted_at: countedAt },
      { entry_id: randomUUID(), product_id: b, counted_qty: 28, counted_at: countedAt },
      { entry_id: randomUUID(), product_id: c, counted_qty: 17, counted_at: countedAt },
    ] });
    expect(res.map((r) => r.status)).toEqual(["recorded", "recorded", "recorded"]);
    expect(res.map((r) => Number(r.system_qty))).toEqual([50, 30, 15]);
    expect(res.map((r) => Number(r.variance))).toEqual([0, -2, 2]);

    // Explanations are required for differences.
    expect(await failCode(t.owner, "stock_count_submit", { p_count_id: count.id })).toBe("EXPLANATION_REQUIRED");
    const its = await items(count.id);
    const out = await call(t.owner, "stock_count_submit", { p_count_id: count.id, p_explanations: {
      [its.get(b)!.id]: "Two missing, likely theft", [its.get(c)!.id]: "Two found behind shelf" } });
    expect(out).toMatchObject({ status: "completed", applied: 2, matched: 1, awaiting_approval: 0 });

    expect(await onHand(t, a)).toMatchObject({ on_hand: 50 });
    expect(await onHand(t, b)).toMatchObject({ on_hand: 25 });   // 30 − 3 sold − 2 missing
    expect(await onHand(t, c)).toMatchObject({ on_hand: 17 });
    const bm = (await movements(t, b)).filter((m) => m.movement_type === "count_adjustment");
    expect(bm.map((m) => m.quantity)).toEqual([-2]);
    expect((await movements(t, a)).filter((m) => m.movement_type === "count_adjustment")).toHaveLength(0);
    const after = await items(count.id);
    expect([...after.values()].every((i) => !i.is_active)).toBe(true);
  });

  it("a product in an open count cannot be adjusted or put in a second count", async () => {
    const [a] = await three();
    const count = await call(t.owner, "stock_count_start", { p_scope: "products", p_product_ids: [a] });
    expect(await failCode(t.owner, "stock_adjustment_request", { p_product_id: a, p_quantity: 1, p_reason_code: "found", p_reason: "Found one" })).toBe("COUNT_IN_PROGRESS");
    expect(await failCode(t.owner, "stock_count_start", { p_scope: "products", p_product_ids: [a] })).toBe("COUNT_IN_PROGRESS");
    expect(await failCode(t.owner, "stock_count_cancel", { p_count_id: count.id, p_reason: "" })).toBe("REASON_REQUIRED");
    await call(t.owner, "stock_count_cancel", { p_count_id: count.id, p_reason: "Started by mistake" });
    await call(t.owner, "stock_adjustment_request", { p_product_id: a, p_quantity: 1, p_reason_code: "found", p_reason: "Found one" });
    expect(await onHand(t, a)).toMatchObject({ on_hand: 51 });
  });

  it("a partial count leaves uncounted products unchanged", async () => {
    const [a, b] = await three();
    const count = await call(t.owner, "stock_count_start", { p_scope: "products", p_product_ids: [a, b] });
    expect(await failCode(t.owner, "stock_count_submit", { p_count_id: count.id })).toBe("NOTHING_COUNTED");
    await call(t.owner, "stock_count_record", { p_count_id: count.id, p_entries: [{ entry_id: randomUUID(), product_id: a, counted_qty: 50 }] });
    const out = await call(t.owner, "stock_count_submit", { p_count_id: count.id });
    expect(out).toMatchObject({ status: "completed", matched: 1, not_counted: 1, applied: 0 });
    expect(await onHand(t, b)).toMatchObject({ on_hand: 30 });
    expect((await items(count.id)).get(b)).toMatchObject({ status: "not_counted", is_active: false });
  });

  it("offline entries: replays are duplicates, a second counter's different number is a conflict to settle", async () => {
    const [a, b] = await three();
    const count = await call(operator.client, "stock_count_start", { p_scope: "products", p_product_ids: [a, b] });
    const entry = { entry_id: randomUUID(), product_id: a, counted_qty: 49, counted_at: new Date().toISOString(), device_id: "tablet-1" };
    const first = await call<any[]>(operator.client, "stock_count_record", { p_count_id: count.id, p_entries: [entry] });
    const again = await call<any[]>(operator.client, "stock_count_record", { p_count_id: count.id, p_entries: [entry] });
    expect(first[0].status).toBe("recorded");
    expect(again[0].status).toBe("duplicate");

    // A device clock before the count started is not trusted.
    const early = await call<any[]>(operator.client, "stock_count_record", { p_count_id: count.id, p_entries: [
      { entry_id: randomUUID(), product_id: b, counted_qty: 30, counted_at: "2020-01-01T00:00:00Z" }] });
    expect(early[0]).toMatchObject({ status: "recorded", time_adjusted: true });

    // A product outside the count is rejected per entry, not for the whole batch.
    const [outside] = await three();
    const mixed = await call<any[]>(operator.client, "stock_count_record", { p_count_id: count.id, p_entries: [
      { entry_id: randomUUID(), product_id: outside, counted_qty: 1 }] });
    expect(mixed[0]).toMatchObject({ status: "rejected" });

    const second = await employeeWith(t, "stock_operator");
    const other = await call<any[]>(second.client, "stock_count_record", { p_count_id: count.id, p_entries: [
      { entry_id: randomUUID(), product_id: a, counted_qty: 47 }] });
    expect(other[0].status).toBe("conflict");
    // The second number never silently replaces the first decision: submit is blocked until settled.
    expect(await failCode(operator.client, "stock_count_submit", { p_count_id: count.id })).toBe("COUNT_CONFLICTS");
    const item = (await items(count.id, operator.client)).get(a)!;
    expect(await failCode(second.client, "stock_count_resolve", { p_item_id: item.id, p_counted_qty: 48, p_note: "Recounted" })).toBe("PERMISSION_DENIED");
    await call(operator.client, "stock_count_resolve", { p_item_id: item.id, p_counted_qty: 48, p_note: "Recounted together" });

    // The operator cannot approve: the difference waits for an approver and raises an alert.
    const out = await call(operator.client, "stock_count_submit", { p_count_id: count.id, p_explanations: { [item.id]: "Two short after recount" } });
    expect(out).toMatchObject({ status: "submitted", awaiting_approval: 1, matched: 1 });
    expect(await onHand(t, a)).toMatchObject({ on_hand: 50 });
    const { data: alert } = await t.owner.from("alerts").select("status").eq("dedupe_key", `stock_discrepancy:${count.id}`).single();
    expect(alert!.status).toBe("open");
    // Still in the count until decided.
    expect(await failCode(t.owner, "stock_adjustment_request", { p_product_id: a, p_quantity: 1, p_reason_code: "found", p_reason: "Found one" })).toBe("COUNT_IN_PROGRESS");

    await call(manager.client, "approval_decide", { p_request_id: out.approval_request_id, p_approve: true });
    expect(await onHand(t, a)).toMatchObject({ on_hand: 48 });
    const { data: done } = await t.owner.from("stock_counts").select("status").eq("id", count.id).single();
    expect(done!.status).toBe("completed");
    const { data: alert2 } = await t.owner.from("alerts").select("status").eq("dedupe_key", `stock_discrepancy:${count.id}`).single();
    expect(alert2!.status).toBe("resolved");
  });

  it("a rejected count difference is not applied and the product can be counted again", async () => {
    const [a] = await three();
    const count = await call(operator.client, "stock_count_start", { p_scope: "products", p_product_ids: [a] });
    await call(operator.client, "stock_count_record", { p_count_id: count.id, p_entries: [{ entry_id: randomUUID(), product_id: a, counted_qty: 40 }] });
    const its = await items(count.id, operator.client);
    const out = await call(operator.client, "stock_count_submit", { p_count_id: count.id, p_explanations: { [its.get(a)!.id]: "Ten short" } });
    await call(manager.client, "approval_decide", { p_request_id: out.approval_request_id, p_approve: false, p_note: "Recount" });
    expect(await onHand(t, a)).toMatchObject({ on_hand: 50 });
    expect((await items(count.id)).get(a)).toMatchObject({ status: "rejected", is_active: false });
    await call(operator.client, "stock_count_start", { p_scope: "products", p_product_ids: [a] });
  });

  it("a cashier cannot count stock", async () => {
    const [a] = await three();
    expect(await failCode(cashier.client, "stock_count_start", { p_scope: "products", p_product_ids: [a] })).toBe("PERMISSION_DENIED");
  });
});

afterAll(async () => {
  await setSettings(t, { stock_adjustment_approval_qty: 0 });
});
