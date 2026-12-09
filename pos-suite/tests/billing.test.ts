import { beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  addEmployee, createProduct, createTenant, inventoryRow, mustSell, salePayload, sell, startShift, stockOf, type Tenant,
} from "./helpers";

let t: Tenant;
let cashier: Awaited<ReturnType<typeof addEmployee>>;

beforeAll(async () => {
  t = await createTenant();
  cashier = await addEmployee(t, "cashier");
  await startShift(cashier.client, 1000);
});

describe("individual billing", () => {
  it("creates a sale, deducts stock and writes one ledger movement per item", async () => {
    const p = await createProduct(t, { price: "118.00", gst: 18, stock: 10 });
    const res = await mustSell(cashier.client, salePayload([{ product_id: p.id, quantity: 3 }], [{ method: "cash", amount: "354.00", tendered: "400.00" }]));
    const sale = res.document.sale;
    expect(res.replayed).toBe(false);
    expect(sale.grand_total).toBe(354);
    expect(sale.taxable_total).toBe(300);
    expect(sale.cgst_total).toBe(27);
    expect(sale.sgst_total).toBe(27);
    expect(sale.change_given).toBe(46);
    expect(sale.document_type).toBe("tax_invoice");
    expect(sale.invoice_number).toMatch(/^INV\d{4}-\d{6}$/);
    expect(sale.cashier_id).toBe(cashier.id);
    expect(await stockOf(t, p.id)).toBe(7);

    const { data: movs, error } = await t.owner.from("inventory_movements")
      .select("movement_type, quantity, previous_qty, resulting_qty, reference_number").eq("sale_id", sale.id);
    expect(error).toBeNull();
    expect(movs).toHaveLength(1);
    expect(movs![0]).toMatchObject({ movement_type: "sale", quantity: -3, previous_qty: 10, resulting_qty: 7, reference_number: sale.invoice_number });
  });

  it("requires an open shift when the business requires it", async () => {
    const other = await addEmployee(t, "cashier");
    const p = await createProduct(t, { stock: 5 });
    const { error } = await sell(other.client, salePayload([{ product_id: p.id, quantity: 1 }], [{ method: "cash", amount: "100.00" }]));
    expect(error?.message).toBe("SHIFT_REQUIRED");
  });

  it("uses database prices, not client prices", async () => {
    const p = await createProduct(t, { price: "50.00", gst: 0, stock: 5 });
    // A tampered client claims the item costs 1.00 — the server recomputes 50.00, so payment mismatches.
    const { error } = await sell(cashier.client, salePayload([{ product_id: p.id, quantity: 1, unit_price: "1.00" }], [{ method: "cash", amount: "1.00" }]));
    expect(error?.message).toBe("PAYMENT_MISMATCH");
    expect(await stockOf(t, p.id)).toBe(5);
  });

  it("split payments must add up exactly", async () => {
    const p = await createProduct(t, { price: "1000.00", gst: 18, stock: 5 });
    const res = await mustSell(cashier.client, salePayload([{ product_id: p.id, quantity: 1 }], [
      { method: "cash", amount: "400.00" }, { method: "upi", amount: "350.00" }, { method: "card", amount: "250.00" },
    ]));
    expect(res.document.payments).toHaveLength(3);
    expect(res.document.sale.amount_paid).toBe(1000);
  });

  it("services (untracked products) sell without stock", async () => {
    const p = await createProduct(t, { price: "200.00", track: false });
    const res = await mustSell(cashier.client, salePayload([{ product_id: p.id, quantity: 2 }], [{ method: "upi", amount: "400.00" }]));
    const { data: movs } = await t.owner.from("inventory_movements").select("id").eq("sale_id", res.document.sale.id);
    expect(movs).toHaveLength(0);
  });

  it("rejects fractional quantity for unit products and accepts it for weighed products", async () => {
    const unit = await createProduct(t, { price: "10.00", gst: 0, stock: 5 });
    const { error } = await sell(cashier.client, salePayload([{ product_id: unit.id, quantity: "1.5" }], [{ method: "cash", amount: "15.00" }]));
    expect(error?.message).toBe("INVALID_QUANTITY");
    const loose = await createProduct(t, { price: "80.00", gst: 0, stock: 0, fractional: true });
    await t.owner.rpc("inventory_set_opening_stock", { p_product_id: loose.id, p_quantity: 10.5 });
    const res = await mustSell(cashier.client, salePayload([{ product_id: loose.id, quantity: "1.25" }], [{ method: "cash", amount: "100.00" }]));
    expect(res.document.sale.grand_total).toBe(100);
    expect(await stockOf(t, loose.id)).toBe(9.25);
  });
});

describe("failed sales leave no trace", () => {
  it("payment mismatch: no sale, no stock change, no invoice number consumed", async () => {
    const p = await createProduct(t, { price: "100.00", stock: 3 });
    const before = await mustSell(cashier.client, salePayload([{ product_id: p.id, quantity: 1 }], [{ method: "cash", amount: "100.00" }]));
    const { error } = await sell(cashier.client, salePayload([{ product_id: p.id, quantity: 1 }], [{ method: "cash", amount: "99.00" }]));
    expect(error?.message).toBe("PAYMENT_MISMATCH");
    expect(await stockOf(t, p.id)).toBe(2);
    const after = await mustSell(cashier.client, salePayload([{ product_id: p.id, quantity: 1 }], [{ method: "cash", amount: "100.00" }]));
    const n1 = Number(before.document.sale.invoice_number.split("-")[1]);
    const n2 = Number(after.document.sale.invoice_number.split("-")[1]);
    expect(n2).toBe(n1 + 1); // gapless
  });

  it("insufficient stock is rejected with details", async () => {
    const p = await createProduct(t, { stock: 2 });
    const { error } = await sell(cashier.client, salePayload([{ product_id: p.id, quantity: 3 }], [{ method: "cash", amount: "300.00" }]));
    expect(error?.message).toBe("INSUFFICIENT_STOCK");
    expect(JSON.parse(error!.details!)).toMatchObject({ available: 2, requested: 3 });
  });

  it("same product on two lines is checked against total stock", async () => {
    const p = await createProduct(t, { stock: 3 });
    const { error } = await sell(cashier.client, salePayload(
      [{ product_id: p.id, quantity: 2 }, { product_id: p.id, quantity: 2 }], [{ method: "cash", amount: "400.00" }]));
    expect(error?.message).toBe("INSUFFICIENT_STOCK");
    expect(await stockOf(t, p.id)).toBe(3);
  });

  it("archived products cannot be sold online", async () => {
    const p = await createProduct(t, { stock: 3 });
    await t.owner.from("products").update({ status: "archived" }).eq("id", p.id);
    const { error } = await sell(cashier.client, salePayload([{ product_id: p.id, quantity: 1 }], [{ method: "cash", amount: "100.00" }]));
    expect(error?.message).toBe("PRODUCT_INACTIVE");
  });
});

describe("duplicate submissions and idempotency", () => {
  it("the same client_txn_id submitted 5 times at once creates exactly one sale", async () => {
    const p = await createProduct(t, { stock: 10 });
    const payload = salePayload([{ product_id: p.id, quantity: 2 }], [{ method: "cash", amount: "200.00" }]);
    const results = await Promise.all(Array.from({ length: 5 }, () => sell(cashier.client, payload)));
    for (const r of results) expect(r.error).toBeNull();
    const ids = new Set(results.map((r) => (r.data as { document: { sale: { id: string } } }).document.sale.id));
    expect(ids.size).toBe(1);
    expect(results.filter((r) => !(r.data as { replayed: boolean }).replayed)).toHaveLength(1);
    expect(await stockOf(t, p.id)).toBe(8);
    const { count } = await t.owner.from("sales").select("id", { count: "exact", head: true }).eq("client_txn_id", payload.client_txn_id);
    expect(count).toBe(1);
  });

  it("another user cannot reuse someone else's transaction id", async () => {
    const p = await createProduct(t, { stock: 10 });
    const payload = salePayload([{ product_id: p.id, quantity: 1 }], [{ method: "cash", amount: "100.00" }]);
    await mustSell(cashier.client, payload);
    const { error } = await sell(t.owner, payload);
    expect(error?.message).toBe("DUPLICATE_TRANSACTION_ID");
  });
});

describe("concurrency", () => {
  it("five employees billing at the same time: no lost updates, unique invoice numbers", async () => {
    const p = await createProduct(t, { price: "10.00", gst: 0, stock: 1000 });
    const staff = await Promise.all(Array.from({ length: 5 }, () => addEmployee(t, "cashier")));
    await Promise.all(staff.map((s) => startShift(s.client, 0)));
    const perCashier = 10;
    const results = await Promise.all(staff.flatMap((s) =>
      Array.from({ length: perCashier }, () =>
        sell(s.client, salePayload([{ product_id: p.id, quantity: 3 }], [{ method: "cash", amount: "30.00" }])))));
    const errors = results.filter((r) => r.error);
    expect(errors.map((e) => e.error?.message)).toEqual([]);
    const invoices = results.map((r) => (r.data as { document: { sale: { invoice_number: string } } }).document.sale.invoice_number);
    expect(new Set(invoices).size).toBe(50);
    expect(await stockOf(t, p.id)).toBe(1000 - 50 * 3);
    const { data: movs } = await t.owner.from("inventory_movements").select("previous_qty, resulting_qty").eq("product_id", p.id).eq("movement_type", "sale");
    expect(movs).toHaveLength(50);
    // The ledger forms one unbroken chain: every resulting_qty is some other row's previous_qty.
    const prev = new Set(movs!.map((m) => Number(m.previous_qty)));
    const chainBreaks = movs!.filter((m) => Number(m.resulting_qty) !== 850 && !prev.has(Number(m.resulting_qty)));
    expect(chainBreaks).toEqual([]);
  });

  it("five cashiers racing for the last unit: exactly one wins", async () => {
    const p = await createProduct(t, { stock: 1 });
    const staff = await Promise.all(Array.from({ length: 5 }, () => addEmployee(t, "cashier")));
    await Promise.all(staff.map((s) => startShift(s.client, 0)));
    const results = await Promise.all(staff.map((s) =>
      sell(s.client, salePayload([{ product_id: p.id, quantity: 1 }], [{ method: "cash", amount: "100.00" }]))));
    expect(results.filter((r) => !r.error)).toHaveLength(1);
    expect(results.filter((r) => r.error?.message === "INSUFFICIENT_STOCK")).toHaveLength(4);
    const row = await inventoryRow(t, p.id);
    expect(Number(row.qty_on_hand)).toBe(0);
  });

  it("carts sharing products in opposite order do not deadlock", async () => {
    const a = await createProduct(t, { price: "10.00", gst: 0, stock: 100 });
    const b = await createProduct(t, { price: "10.00", gst: 0, stock: 100 });
    const staff = await Promise.all(Array.from({ length: 4 }, () => addEmployee(t, "cashier")));
    await Promise.all(staff.map((s) => startShift(s.client, 0)));
    const results = await Promise.all(staff.flatMap((s, i) => Array.from({ length: 5 }, () =>
      sell(s.client, salePayload(
        i % 2 ? [{ product_id: a.id, quantity: 1 }, { product_id: b.id, quantity: 1 }] : [{ product_id: b.id, quantity: 1 }, { product_id: a.id, quantity: 1 }],
        [{ method: "cash", amount: "20.00" }])))));
    expect(results.filter((r) => r.error).map((r) => r.error?.message)).toEqual([]);
    expect(await stockOf(t, a.id)).toBe(80);
    expect(await stockOf(t, b.id)).toBe(80);
  });
});

describe("invoice numbering", () => {
  it("is per tenant and per financial year", async () => {
    const t2 = await createTenant();
    const p = await createProduct(t2, { stock: 5 });
    await startShift(t2.owner, 0);
    const r = await mustSell(t2.owner, salePayload([{ product_id: p.id, quantity: 1 }], [{ method: "cash", amount: "100.00" }]));
    expect(r.document.sale.invoice_number).toMatch(/^INV\d{4}-000001$/);
  });

  it("payload without client_txn_id is rejected", async () => {
    const { error } = await sell(cashier.client, { items: [], payments: [] });
    expect(error?.message).toBe("INVALID_PAYLOAD");
    const { error: e2 } = await sell(cashier.client, { client_txn_id: randomUUID(), items: [], payments: [] });
    expect(e2?.message).toBe("EMPTY_CART");
  });
});

describe("issued invoices keep their seller details", () => {
  it("changing the business profile later does not change past invoices", async () => {
    const p = await createProduct(t, { price: "100.00", stock: 5 });
    const res = await mustSell(cashier.client, salePayload([{ product_id: p.id, quantity: 1 }], [{ method: "cash", amount: "100.00" }]));
    const before = await cashier.client.rpc("sale_document", { p_sale_id: res.document.sale.id });
    const oldName = (before.data as { business: { legal_name: string } }).business.legal_name;

    const { error } = await t.owner.from("business_profiles").update({ legal_name: "Renamed Traders Pvt Ltd", address_line1: "New Street 9" }).eq("tenant_id", t.tenantId);
    expect(error).toBeNull();

    const after = await cashier.client.rpc("sale_document", { p_sale_id: res.document.sale.id });
    const biz = (after.data as { business: { legal_name: string; address_line1: string }; sale: Record<string, unknown> });
    expect(biz.business.legal_name).toBe(oldName);
    expect(biz.business.address_line1).not.toBe("New Street 9");
    expect(biz.sale).not.toHaveProperty("seller");

    // A new invoice uses the new details.
    const res2 = await mustSell(cashier.client, salePayload([{ product_id: p.id, quantity: 1 }], [{ method: "cash", amount: "100.00" }]));
    const doc2 = await cashier.client.rpc("sale_document", { p_sale_id: res2.document.sale.id });
    expect((doc2.data as { business: { legal_name: string } }).business.legal_name).toBe("Renamed Traders Pvt Ltd");
  });

  it("the stored seller snapshot cannot be edited", async () => {
    const { data: sale } = await t.owner.from("sales").select("id").limit(1).single();
    const { error } = await t.owner.from("sales").update({ seller: { legal_name: "Forged" } } as never).eq("id", sale!.id);
    expect(error).not.toBeNull();
  });
});
