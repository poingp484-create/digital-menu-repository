import { beforeAll, describe, expect, it } from "vitest";
import { createProduct, createTenant, type Tenant } from "./helpers";
import {
  avgCost, call, costHistory, createSupplier, employeeWith, failCode, movementCosts, movements, onHand, placeOrder, receipt, setSettings,
} from "./inventory_helpers";

let t: Tenant;
let supplier: { id: string; name: string };

beforeAll(async () => {
  t = await createTenant();
  supplier = await createSupplier(t);
});

describe("purchase orders", () => {
  it("creating and placing an order never changes stock", async () => {
    const p = await createProduct(t, { stock: 5, cost: 40 });
    const before = await movements(t, p.id);
    const po = await placeOrder(t.owner, supplier.id, [{ product_id: p.id, quantity: 20, unit_cost: 42 }]);
    expect(po.po_number).toMatch(/^PO\d{4}-\d{6}$/);
    expect(await onHand(t, p.id)).toMatchObject({ on_hand: 5, available: 5 });
    expect(await movements(t, p.id)).toHaveLength(before.length);
    const { data } = await t.owner.from("purchase_orders").select("status").eq("id", po.id).single();
    expect(data!.status).toBe("ordered");
  });

  it("only drafts can be edited; cancelling needs a reason", async () => {
    const p = await createProduct(t);
    const po = await placeOrder(t.owner, supplier.id, [{ product_id: p.id, quantity: 2, unit_cost: 10 }]);
    expect(await failCode(t.owner, "purchase_order_save", { p: { id: po.id, supplier_id: supplier.id, items: [{ product_id: p.id, quantity: 3, unit_cost: 10 }] } })).toBe("NOT_DRAFT");
    expect(await failCode(t.owner, "purchase_order_set_status", { p_id: po.id, p_action: "cancel" })).toBe("REASON_REQUIRED");
    await call(t.owner, "purchase_order_set_status", { p_id: po.id, p_action: "cancel", p_reason: "Supplier out of stock" });
    expect(await failCode(t.owner, "goods_receipt_create", {
      p: receipt({ purchase_order_id: po.id, items: [{ product_id: p.id, received_qty: 1 }] }),
    })).toBe("ORDER_NOT_OPEN");
  });

  it("rejects duplicate lines, negative costs and fractional quantities for whole-unit products", async () => {
    const p = await createProduct(t);
    expect(await failCode(t.owner, "purchase_order_save", { p: { supplier_id: supplier.id, items: [
      { product_id: p.id, quantity: 1, unit_cost: 1 }, { product_id: p.id, quantity: 2, unit_cost: 1 }] } })).toBe("DUPLICATE_PRODUCT");
    expect(await failCode(t.owner, "purchase_order_save", { p: { supplier_id: supplier.id, items: [{ product_id: p.id, quantity: 1, unit_cost: -1 }] } })).toBe("INVALID_COST");
    expect(await failCode(t.owner, "purchase_order_save", { p: { supplier_id: supplier.id, items: [{ product_id: p.id, quantity: 1.5, unit_cost: 1 }] } })).toBe("INVALID_QUANTITY");
  });
});

describe("goods receiving", () => {
  it("partial delivery with rejected units: only accepted units enter stock, the order stays open", async () => {
    const p = await createProduct(t, { stock: 10, cost: 50 });
    const po = await placeOrder(t.owner, supplier.id, [{ product_id: p.id, quantity: 20, unit_cost: 60, gst_rate: 18 }]);

    const r1 = await call(t.owner, "goods_receipt_create", { p: receipt({
      purchase_order_id: po.id, supplier_invoice_number: "INV-1",
      items: [{ product_id: p.id, received_qty: 12, rejected_qty: 2, reject_reason: "Broken seal" }],
    }) });
    expect(r1.purchase_order_status).toBe("partially_received");
    expect(r1.grn_number).toMatch(/^GRN\d{4}-\d{6}$/);
    expect(await onHand(t, p.id)).toMatchObject({ on_hand: 20, available: 20 });

    // Weighted average: (10 × 50 + 10 × 60) / 20 = 55
    expect(await avgCost(t, p.id)).toBe(55);
    const { data: grn } = await t.owner.from("goods_receipts").select("subtotal, tax_total, grand_total").eq("id", r1.goods_receipt_id).single();
    expect(grn).toMatchObject({ subtotal: 600, tax_total: 108, grand_total: 708 });
    const { data: line } = await t.owner.from("purchase_order_items").select("received_qty, rejected_qty").eq("purchase_order_id", po.id).single();
    expect(line).toMatchObject({ received_qty: 10, rejected_qty: 2 });

    const movs = (await movements(t, p.id)).filter((m) => m.movement_type === "purchase_receipt");
    expect(movs).toHaveLength(1);
    expect(movs[0]).toMatchObject({ quantity: 10, reference_number: r1.grn_number });
    expect((await movementCosts(t, p.id)).get(movs[0]!.id)).toBe(60);

    // Over-receipt is refused: 10 ordered remain.
    expect(await failCode(t.owner, "goods_receipt_create", { p: receipt({
      purchase_order_id: po.id, items: [{ product_id: p.id, received_qty: 11 }] }) })).toBe("OVER_RECEIPT");
    expect(await failCode(t.owner, "goods_receipt_create", { p: receipt({
      purchase_order_id: po.id, items: [{ product_id: p.id, received_qty: 2, rejected_qty: 1 }] }) })).toBe("REJECT_REASON_REQUIRED");

    const r2 = await call(t.owner, "goods_receipt_create", { p: receipt({ purchase_order_id: po.id, items: [{ product_id: p.id, received_qty: 10 }] }) });
    expect(r2.purchase_order_status).toBe("received");
    expect(await onHand(t, p.id)).toMatchObject({ on_hand: 30 });
    // (20 × 55 + 10 × 60) / 30 = 56.6667
    expect(await avgCost(t, p.id)).toBeCloseTo(56.6667, 4);
  });

  it("a fully rejected delivery adds no stock and no movement", async () => {
    const p = await createProduct(t, { stock: 3, cost: 10 });
    const po = await placeOrder(t.owner, supplier.id, [{ product_id: p.id, quantity: 5, unit_cost: 12 }]);
    const r = await call(t.owner, "goods_receipt_create", { p: receipt({ purchase_order_id: po.id,
      items: [{ product_id: p.id, received_qty: 5, rejected_qty: 5, reject_reason: "Wrong item delivered" }] }) });
    expect(r.purchase_order_status).toBe("ordered");
    expect(await onHand(t, p.id)).toMatchObject({ on_hand: 3 });
    expect(await avgCost(t, p.id)).toBe(10);
    expect((await movements(t, p.id)).filter((m) => m.movement_type === "purchase_receipt")).toHaveLength(0);
    const { data: items } = await t.owner.from("goods_receipt_items").select("accepted_qty, rejected_qty, movement_id").eq("goods_receipt_id", r.goods_receipt_id);
    expect(items).toEqual([{ accepted_qty: 0, rejected_qty: 5, movement_id: null }]);
    // Cancelling is refused once a delivery exists, but the order can be closed so it does not stay open forever.
    expect(await failCode(t.owner, "purchase_order_set_status", { p_id: po.id, p_action: "cancel", p_reason: "Supplier cannot resend" })).toBe("CANNOT_CANCEL");
    const closed = await call(t.owner, "purchase_order_set_status", { p_id: po.id, p_action: "close", p_reason: "Supplier cannot resend" });
    expect(closed.status).toBe("closed");
    expect(await onHand(t, p.id)).toMatchObject({ on_hand: 3 });
  });

  it("an ordered purchase order with no delivery cannot be closed, only cancelled", async () => {
    const p = await createProduct(t);
    const po = await placeOrder(t.owner, supplier.id, [{ product_id: p.id, quantity: 2, unit_cost: 5 }]);
    expect(await failCode(t.owner, "purchase_order_set_status", { p_id: po.id, p_action: "close", p_reason: "Not needed" })).toBe("CANNOT_CLOSE");
    expect((await call(t.owner, "purchase_order_set_status", { p_id: po.id, p_action: "cancel", p_reason: "Not needed" })).status).toBe("cancelled");
  });

  it("is idempotent: replaying the same receipt id adds stock once", async () => {
    const p = await createProduct(t);
    const po = await placeOrder(t.owner, supplier.id, [{ product_id: p.id, quantity: 8, unit_cost: 5 }]);
    const payload = receipt({ purchase_order_id: po.id, items: [{ product_id: p.id, received_qty: 4 }] });
    const [a, b] = await Promise.all([
      call(t.owner, "goods_receipt_create", { p: payload }),
      call(t.owner, "goods_receipt_create", { p: payload }),
    ]);
    expect([a.replayed, b.replayed].sort()).toEqual([false, true]);
    expect(a.goods_receipt_id).toBe(b.goods_receipt_id);
    expect(await onHand(t, p.id)).toMatchObject({ on_hand: 4 });
  });

  it("first receipt sets the average cost when there is no stock", async () => {
    const p = await createProduct(t);
    const po = await placeOrder(t.owner, supplier.id, [{ product_id: p.id, quantity: 4, unit_cost: 33.5 }]);
    await call(t.owner, "goods_receipt_create", { p: receipt({ purchase_order_id: po.id, items: [{ product_id: p.id, received_qty: 4 }] }) });
    expect(await avgCost(t, p.id)).toBe(33.5);
    expect((await costHistory(t, p.id)).at(-1)).toMatchObject({ source: "purchase_receipt", new_cost: 33.5 });
  });

  it("receiving without an order needs purchase permission", async () => {
    const p = await createProduct(t);
    const r = await call(t.owner, "goods_receipt_create", { p: receipt({ supplier_id: supplier.id,
      items: [{ product_id: p.id, received_qty: 2, unit_cost: 7 }] }) });
    expect(r.purchase_order_status).toBeNull();
    expect(await onHand(t, p.id)).toMatchObject({ on_hand: 2 });
  });

  it("records supplier payments up to the receipt total", async () => {
    const p = await createProduct(t, { gst: 0 });
    const r = await call(t.owner, "goods_receipt_create", { p: receipt({ supplier_id: supplier.id,
      items: [{ product_id: p.id, received_qty: 10, unit_cost: 10, gst_rate: 0 }] }) });
    await call(t.owner, "goods_receipt_record_payment", { p_goods_receipt_id: r.goods_receipt_id, p_amount: 40, p_method: "upi", p_reference: "UTR1", p_paid_on: "2026-12-01" });
    let { data } = await t.owner.from("goods_receipts").select("amount_paid, payment_status").eq("id", r.goods_receipt_id).single();
    expect(data).toMatchObject({ amount_paid: 40, payment_status: "partial" });
    expect(await failCode(t.owner, "goods_receipt_record_payment", { p_goods_receipt_id: r.goods_receipt_id, p_amount: 61, p_method: "cash", p_reference: "", p_paid_on: "2026-12-01" })).toBe("INVALID_AMOUNT");
    await call(t.owner, "goods_receipt_record_payment", { p_goods_receipt_id: r.goods_receipt_id, p_amount: 60, p_method: "cash", p_reference: "", p_paid_on: "2026-12-02" });
    ({ data } = await t.owner.from("goods_receipts").select("amount_paid, payment_status").eq("id", r.goods_receipt_id).single());
    expect(data).toMatchObject({ amount_paid: 100, payment_status: "paid" });
  });
});

describe("receiving clerk (receive permission without purchasing)", () => {
  it("receives against an order without seeing or changing costs", async () => {
    const clerk = await employeeWith(t, "stock_operator", { "inventory.receive": true });
    const p = await createProduct(t, { stock: 10, cost: 20 });
    const po = await placeOrder(t.owner, supplier.id, [{ product_id: p.id, quantity: 10, unit_cost: 30 }]);

    const open = await call<any[]>(clerk.client, "receiving_open_orders");
    expect(open.map((o) => o.id)).toContain(po.id);
    const lines = await call<any[]>(clerk.client, "receiving_order_lines", { p_po_id: po.id });
    expect(lines).toHaveLength(1);
    expect(Object.keys(lines[0]).some((k) => k.includes("cost"))).toBe(false);
    expect(lines[0]).toMatchObject({ ordered_qty: 10, remaining_qty: 10 });

    // Purchase documents and costs are not readable.
    const { data: pos } = await clerk.client.from("purchase_orders").select("id");
    expect(pos).toEqual([]);
    const { data: costs } = await clerk.client.from("product_costs").select("product_id");
    expect(costs).toEqual([]);

    // A cost sent by the clerk is ignored: the order's cost is used.
    await call(clerk.client, "goods_receipt_create", { p: receipt({ purchase_order_id: po.id,
      items: [{ product_id: p.id, received_qty: 10, unit_cost: 0.01 }] }) });
    expect(await avgCost(t, p.id)).toBe(25);

    // Without an order it is refused.
    expect(await failCode(clerk.client, "goods_receipt_create", { p: receipt({ supplier_id: supplier.id,
      items: [{ product_id: p.id, received_qty: 1, unit_cost: 1 }] }) })).toBe("PERMISSION_DENIED");
    const { data: grns } = await clerk.client.from("goods_receipts").select("id");
    expect(grns).toEqual([]);
  });

  it("a cashier cannot receive goods or create orders", async () => {
    const cashier = await employeeWith(t, "cashier");
    const p = await createProduct(t);
    expect(await failCode(cashier.client, "receiving_open_orders")).toBe("PERMISSION_DENIED");
    expect(await failCode(cashier.client, "purchase_order_save", { p: { supplier_id: supplier.id, items: [{ product_id: p.id, quantity: 1, unit_cost: 1 }] } })).toBe("PERMISSION_DENIED");
    const { data } = await cashier.client.from("suppliers").select("id");
    expect(data).toEqual([]);
  });
});

describe("supplier returns", () => {
  it("owner returns sellable stock immediately with a credit at average cost", async () => {
    const p = await createProduct(t, { stock: 10, cost: 15 });
    const r = await call(t.owner, "supplier_return_create", { p: receipt({ supplier_id: supplier.id, reason: "Expired on arrival",
      items: [{ product_id: p.id, quantity: 4 }] }) });
    expect(r).toMatchObject({ applied: true, status: "completed" });
    expect(await onHand(t, p.id)).toMatchObject({ on_hand: 6 });
    const { data } = await t.owner.from("supplier_returns").select("credit_value").eq("id", r.supplier_return_id).single();
    expect(data!.credit_value).toBe(60);
    expect(await failCode(t.owner, "supplier_return_create", { p: receipt({ supplier_id: supplier.id, reason: "Too many",
      items: [{ product_id: p.id, quantity: 7 }] }) })).toBe("INSUFFICIENT_STOCK");
  });

  it("an inventory manager's return waits for approval; rejection leaves stock untouched", async () => {
    const im = await employeeWith(t, "inventory_manager");
    const p = await createProduct(t, { stock: 10, cost: 15 });
    const r1 = await call(im.client, "supplier_return_create", { p: receipt({ supplier_id: supplier.id, reason: "Damaged batch",
      items: [{ product_id: p.id, quantity: 2 }] }) });
    expect(r1).toMatchObject({ applied: false, status: "pending_approval" });
    expect(await onHand(t, p.id)).toMatchObject({ on_hand: 10 });
    // The approver sees what goes back, but no cost.
    const { data: req } = await t.owner.from("approval_requests").select("amount, payload").eq("id", r1.approval_request_id).single();
    expect(req!.amount).toBeNull();
    expect(req!.payload).toMatchObject({ supplier: supplier.name, lines: [{ product_id: p.id, quantity: 2, bucket: "on_hand" }] });
    expect(JSON.stringify(req!.payload)).not.toMatch(/cost|credit/);

    await call(t.owner, "approval_decide", { p_request_id: r1.approval_request_id, p_approve: true });
    expect(await onHand(t, p.id)).toMatchObject({ on_hand: 8 });

    const r2 = await call(im.client, "supplier_return_create", { p: receipt({ supplier_id: supplier.id, reason: "Damaged batch",
      items: [{ product_id: p.id, quantity: 3 }] }) });
    await call(t.owner, "approval_decide", { p_request_id: r2.approval_request_id, p_approve: false, p_note: "Keep them" });
    expect(await onHand(t, p.id)).toMatchObject({ on_hand: 8 });
    const { data } = await t.owner.from("supplier_returns").select("status").eq("id", r2.supplier_return_id).single();
    expect(data!.status).toBe("rejected");
  });
});

describe("costs", () => {
  it("cost changes by a non-owner need approval and keep a history", async () => {
    const im = await employeeWith(t, "inventory_manager");
    const approver = await employeeWith(t, "inventory_manager", { "approvals.decide": true });
    const p = await createProduct(t, { stock: 5, cost: 10 });
    const r = await call(im.client, "product_cost_change", { p_product_id: p.id, p_cost: 12, p_reason: "Supplier price list" });
    expect(r.applied).toBe(false);
    expect(await avgCost(t, p.id)).toBe(10);
    expect(await failCode(im.client, "product_set_cost", { p_product_id: p.id, p_cost: 12, p_reason: "x" })).toBe("APPROVAL_REQUIRED");
    // A manager can approve other requests but cannot see costs: the request is hidden and cannot be decided.
    const manager = await employeeWith(t, "manager");
    const { data: hidden } = await manager.client.from("approval_requests").select("id").eq("id", r.approval_request_id);
    expect(hidden).toEqual([]);
    expect(await failCode(manager.client, "approval_decide", { p_request_id: r.approval_request_id, p_approve: true })).toBe("PERMISSION_DENIED");
    expect(await failCode(manager.client, "approval_decide", { p_request_id: r.approval_request_id, p_approve: false, p_note: "no" })).toBe("PERMISSION_DENIED");
    await call(t.owner, "approval_decide", { p_request_id: r.approval_request_id, p_approve: true });
    expect(await avgCost(t, p.id)).toBe(12);

    await setSettings(t, { cost_change_requires_approval: false });
    try {
      // Without approval rights it still needs approval; an approver applies it directly.
      expect((await call(im.client, "product_cost_change", { p_product_id: p.id, p_cost: 9, p_reason: "Correction" })).applied).toBe(false);
      const r2 = await call(approver.client, "product_cost_change", { p_product_id: p.id, p_cost: 11, p_reason: "Correction" });
      expect(r2.applied).toBe(true);
    } finally {
      await setSettings(t, { cost_change_requires_approval: true });
    }
    expect((await costHistory(t, p.id)).map((h) => h.new_cost)).toEqual([0, 10, 12, 11]);
    expect((await costHistory(t, p.id)).map((h) => h.source)).toEqual(["product_created", "opening_stock", "approval", "manual"]);
    expect(await failCode(im.client, "product_cost_change", { p_product_id: p.id, p_cost: -1, p_reason: "bad" })).toBe("INVALID_COST");
  });

  it("history rows cannot be edited or deleted", async () => {
    const p = await createProduct(t, { stock: 1, cost: 10 });
    const { error: e1, count } = await t.owner.from("product_cost_history").update({ new_cost: 1 }, { count: "exact" }).eq("product_id", p.id);
    expect(e1 !== null || count === 0).toBe(true);
    const { error: e2, count: c2 } = await t.owner.from("product_cost_history").delete({ count: "exact" }).eq("product_id", p.id);
    expect(e2 !== null || c2 === 0).toBe(true);
    expect((await costHistory(t, p.id)).map((h) => h.new_cost)).toEqual([0, 10]);
  });
});

describe("tenant isolation", () => {
  it("another business cannot see or use these suppliers, orders or receipts", async () => {
    const other = await createTenant();
    const { data: s } = await other.owner.from("suppliers").select("id").eq("id", supplier.id);
    expect(s).toEqual([]);
    const { data: g } = await other.owner.from("goods_receipts").select("id");
    expect(g).toEqual([]);
    const p = await createProduct(other);
    expect(await failCode(other.owner, "purchase_order_save", { p: { supplier_id: supplier.id, items: [{ product_id: p.id, quantity: 1, unit_cost: 1 }] } })).toBe("SUPPLIER_NOT_FOUND");
    const mine = await createProduct(t);
    expect(await failCode(other.owner, "goods_receipt_create", { p: receipt({ supplier_id: (await createSupplier(other)).id,
      items: [{ product_id: mine.id, received_qty: 1, unit_cost: 1 }] }) })).toBe("NOT_FOUND");
  });
});
