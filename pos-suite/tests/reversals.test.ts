import { beforeAll, describe, expect, it } from "vitest";
import {
  addEmployee, createProduct, createTenant, inventoryRow, mustSell, salePayload, startShift, stockOf, type Tenant,
} from "./helpers";

let t: Tenant;
let cashier: Awaited<ReturnType<typeof addEmployee>>;
let manager: Awaited<ReturnType<typeof addEmployee>>;

beforeAll(async () => {
  t = await createTenant();
  cashier = await addEmployee(t, "cashier");
  manager = await addEmployee(t, "manager");
  await startShift(cashier.client, 0);
  await startShift(t.owner, 0);
});

async function saleOf(productId: string, qty: number, amount: string, client = cashier.client) {
  return (await mustSell(client, salePayload([{ product_id: productId, quantity: qty }], [{ method: "cash", amount }]))).document;
}

async function movementsFor(saleId: string) {
  const { data, error } = await t.owner.from("inventory_movements")
    .select("movement_type, bucket, quantity, reverses_movement_id").eq("sale_id", saleId).order("created_at");
  if (error) throw error;
  return data!;
}

describe("cancellations", () => {
  it("cashier's request goes to approval; approval reverses stock exactly once", async () => {
    const p = await createProduct(t, { price: "100.00", stock: 10 });
    const doc = await saleOf(p.id, 4, "400.00");
    expect(await stockOf(t, p.id)).toBe(6);

    const { data, error } = await cashier.client.rpc("sale_cancel", { p_sale_id: doc.sale.id, p_reason: "Customer changed mind", p_refund_method: "cash" });
    expect(error).toBeNull();
    const req = (data as { status: string; approval_request: { id: string } });
    expect(req.status).toBe("pending_approval");
    expect(await stockOf(t, p.id)).toBe(6); // nothing happens before approval

    const { error: dup } = await cashier.client.rpc("sale_cancel", { p_sale_id: doc.sale.id, p_reason: "again", p_refund_method: "cash" });
    expect(dup?.message).toBe("APPROVAL_ALREADY_PENDING");

    const { error: e2 } = await manager.client.rpc("approval_decide", { p_request_id: req.approval_request.id, p_approve: true, p_note: "ok" });
    expect(e2).toBeNull();
    expect(await stockOf(t, p.id)).toBe(10);

    const { data: sale } = await t.owner.from("sales").select("status, refunded_total, grand_total").eq("id", doc.sale.id).single();
    expect(sale).toMatchObject({ status: "cancelled", refunded_total: 400 });
    const movs = await movementsFor(doc.sale.id);
    expect(movs.map((m) => m.movement_type)).toEqual(["sale", "sale_cancellation"]);
    const { data: canc } = await t.owner.from("cancellations").select("credit_note_number, approved_by, shift_id").eq("sale_id", doc.sale.id).single();
    expect(canc!.credit_note_number).toMatch(/^CN\d{4}-\d{6}$/);
    expect(canc!.approved_by).toBe(manager.id);
    expect(canc!.shift_id).not.toBeNull(); // paid from the cashier's open drawer

    // Second cancellation is impossible.
    const { error: e3 } = await t.owner.rpc("sale_cancel", { p_sale_id: doc.sale.id, p_reason: "again", p_refund_method: "cash" });
    expect(e3?.message).toBe("NOT_CANCELLABLE");
    expect(await stockOf(t, p.id)).toBe(10);
  });

  it("owner executes directly; rejected requests change nothing", async () => {
    const p = await createProduct(t, { price: "50.00", stock: 5 });
    const d1 = await saleOf(p.id, 1, "50.00");
    const { data } = await t.owner.rpc("sale_cancel", { p_sale_id: d1.sale.id, p_reason: "Wrong item billed", p_refund_method: "cash" });
    expect((data as { status: string }).status).toBe("executed");
    expect(await stockOf(t, p.id)).toBe(5);

    const d2 = await saleOf(p.id, 2, "100.00");
    const { data: r } = await cashier.client.rpc("sale_cancel", { p_sale_id: d2.sale.id, p_reason: "please", p_refund_method: "cash" });
    const id = (r as { approval_request: { id: string } }).approval_request.id;
    await manager.client.rpc("approval_decide", { p_request_id: id, p_approve: false, p_note: "no" });
    expect(await stockOf(t, p.id)).toBe(3);
    const { data: sale } = await t.owner.from("sales").select("status").eq("id", d2.sale.id).single();
    expect(sale!.status).toBe("completed");
    const { error } = await manager.client.rpc("approval_decide", { p_request_id: id, p_approve: true });
    expect(error?.message).toBe("ALREADY_DECIDED");
  });
});

describe("refunds and returns", () => {
  it("refund without physical return does not restore stock", async () => {
    const p = await createProduct(t, { price: "100.00", stock: 10 });
    const doc = await saleOf(p.id, 2, "200.00", t.owner);
    const { data, error } = await t.owner.rpc("refund_request", {
      p_sale_id: doc.sale.id, p_items: [{ sale_item_id: doc.items[0]!.id, quantity: 1, disposition: "not_returned" }],
      p_reason: "Goodwill refund", p_refund_method: "upi",
    });
    expect(error).toBeNull();
    expect((data as { status: string }).status).toBe("executed");
    expect(await stockOf(t, p.id)).toBe(8);
    const { data: sale } = await t.owner.from("sales").select("status, refunded_total").eq("id", doc.sale.id).single();
    expect(sale).toMatchObject({ status: "partially_refunded", refunded_total: 100 });
  });

  it("accepted sellable return restores only the accepted quantity", async () => {
    const p = await createProduct(t, { price: "100.00", stock: 10 });
    const doc = await saleOf(p.id, 3, "300.00", t.owner);
    await t.owner.rpc("refund_request", {
      p_sale_id: doc.sale.id, p_items: [{ sale_item_id: doc.items[0]!.id, quantity: 2, disposition: "restock" }],
      p_reason: "Returned unopened", p_refund_method: "cash",
    });
    expect(await stockOf(t, p.id)).toBe(9);
  });

  it("damaged return goes to damaged stock, never to available", async () => {
    const p = await createProduct(t, { price: "100.00", stock: 10 });
    const doc = await saleOf(p.id, 2, "200.00", t.owner);
    await t.owner.rpc("refund_request", {
      p_sale_id: doc.sale.id, p_items: [{ sale_item_id: doc.items[0]!.id, quantity: 2, disposition: "damaged" }],
      p_reason: "Arrived broken", p_refund_method: "cash",
    });
    const inv = await inventoryRow(t, p.id);
    expect(Number(inv.qty_available)).toBe(8);
    expect(Number(inv.qty_damaged)).toBe(2);
  });

  it("cannot refund more than was sold, across several refunds", async () => {
    const p = await createProduct(t, { price: "100.00", stock: 10 });
    const doc = await saleOf(p.id, 2, "200.00", t.owner);
    const item = doc.items[0]!.id;
    await t.owner.rpc("refund_request", { p_sale_id: doc.sale.id, p_items: [{ sale_item_id: item, quantity: 1, disposition: "restock" }], p_reason: "one", p_refund_method: "cash" });
    const { error } = await t.owner.rpc("refund_request", { p_sale_id: doc.sale.id, p_items: [{ sale_item_id: item, quantity: 2, disposition: "restock" }], p_reason: "two", p_refund_method: "cash" });
    expect(error?.message).toBe("INVALID_QUANTITY");
    expect(await stockOf(t, p.id)).toBe(9);
  });

  it("partial refunds add up exactly to the bill total, round-off included", async () => {
    const p = await createProduct(t, { price: "33.33", gst: 18, stock: 10 });
    // 3 × 33.33 = 99.99 → rounded bill 100.00, round-off +0.01
    const doc = await saleOf(p.id, 3, "100.00", t.owner);
    expect(doc.sale.round_off).toBe(0.01);
    const item = doc.items[0]!.id;
    for (let i = 0; i < 3; i++) {
      const { error } = await t.owner.rpc("refund_request", { p_sale_id: doc.sale.id, p_items: [{ sale_item_id: item, quantity: 1, disposition: "restock" }], p_reason: `part ${i}`, p_refund_method: "cash" });
      expect(error).toBeNull();
    }
    const { data: refunds } = await t.owner.from("refunds").select("amount, taxable_value, cgst_amount, sgst_amount").eq("sale_id", doc.sale.id);
    const sum = refunds!.reduce((s, r) => s + Math.round(Number(r.amount) * 100), 0);
    expect(sum).toBe(10000);
    const { data: sale } = await t.owner.from("sales").select("status, refunded_total").eq("id", doc.sale.id).single();
    expect(sale).toMatchObject({ status: "refunded", refunded_total: 100 });
    expect(await stockOf(t, p.id)).toBe(10);
    const { error } = await t.owner.rpc("refund_request", { p_sale_id: doc.sale.id, p_items: [{ sale_item_id: item, quantity: 1, disposition: "restock" }], p_reason: "more", p_refund_method: "cash" });
    expect(error?.message).toBe("NOT_REFUNDABLE");
  });

  it("a cashier's refund needs approval and is re-validated when approved", async () => {
    const p = await createProduct(t, { price: "100.00", stock: 10 });
    const doc = await saleOf(p.id, 1, "100.00");
    const { data } = await cashier.client.rpc("refund_request", {
      p_sale_id: doc.sale.id, p_items: [{ sale_item_id: doc.items[0]!.id, quantity: 1, disposition: "restock" }],
      p_reason: "Wrong size", p_refund_method: "cash",
    });
    const req = (data as { status: string; approval_request: { id: string } });
    expect(req.status).toBe("pending_approval");
    // Meanwhile the owner cancels the whole bill — approving the refund must now fail and change nothing.
    await t.owner.rpc("sale_cancel", { p_sale_id: doc.sale.id, p_reason: "Cancelled instead", p_refund_method: "cash" });
    const { error } = await manager.client.rpc("approval_decide", { p_request_id: req.approval_request.id, p_approve: true });
    expect(error?.message).toBe("NOT_REFUNDABLE");
    expect(await stockOf(t, p.id)).toBe(10);
    const { data: r } = await t.owner.from("approval_requests").select("status").eq("id", req.approval_request.id).single();
    expect(r!.status).toBe("pending");
  });

  it("cancellation of a partly refunded bill is refused", async () => {
    const p = await createProduct(t, { price: "100.00", stock: 10 });
    const doc = await saleOf(p.id, 2, "200.00", t.owner);
    await t.owner.rpc("refund_request", { p_sale_id: doc.sale.id, p_items: [{ sale_item_id: doc.items[0]!.id, quantity: 1, disposition: "restock" }], p_reason: "one", p_refund_method: "cash" });
    const { error } = await t.owner.rpc("sale_cancel", { p_sale_id: doc.sale.id, p_reason: "Customer wants all", p_refund_method: "cash" });
    expect(error?.message).toBe("NOT_CANCELLABLE");
  });
});

describe("discount approvals", () => {
  it("a discount above the threshold needs approval, which can be used once", async () => {
    const p = await createProduct(t, { price: "1000.00", gst: 0, stock: 10 });
    const items = [{ product_id: p.id, quantity: 1 }];
    const big = { bill_discount: { type: "amount", value: "200.00" } };
    const r1 = await cashier.client.rpc("pos_create_sale", { p_payload: salePayload(items, [{ method: "cash", amount: "800.00" }], big) });
    expect(r1.error?.message).toBe("DISCOUNT_APPROVAL_REQUIRED");

    const small = { bill_discount: { type: "percent", value: 10 } };
    const ok = await cashier.client.rpc("pos_create_sale", { p_payload: salePayload(items, [{ method: "cash", amount: "900.00" }], small) });
    expect(ok.error).toBeNull();

    const { data: req } = await cashier.client.rpc("discount_request", { p_max_discount_amount: 200, p_reason: "Loyal customer" });
    const reqId = (req as { id: string }).id;
    const early = await cashier.client.rpc("pos_create_sale", { p_payload: salePayload(items, [{ method: "cash", amount: "800.00" }], { ...big, discount_approval_id: reqId }) });
    expect(early.error?.message).toBe("DISCOUNT_APPROVAL_INVALID");
    await manager.client.rpc("approval_decide", { p_request_id: reqId, p_approve: true });
    const used = await cashier.client.rpc("pos_create_sale", { p_payload: salePayload(items, [{ method: "cash", amount: "800.00" }], { ...big, discount_approval_id: reqId }) });
    expect(used.error).toBeNull();
    const again = await cashier.client.rpc("pos_create_sale", { p_payload: salePayload(items, [{ method: "cash", amount: "800.00" }], { ...big, discount_approval_id: reqId }) });
    expect(again.error?.message).toBe("DISCOUNT_APPROVAL_INVALID");

    // Managers have the override permission.
    await startShift(manager.client, 0);
    const mgr = await manager.client.rpc("pos_create_sale", { p_payload: salePayload(items, [{ method: "cash", amount: "800.00" }], big) });
    expect(mgr.error).toBeNull();
  });
});
