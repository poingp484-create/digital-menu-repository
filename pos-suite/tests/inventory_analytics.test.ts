import { beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { createProduct, createTenant, mustSell, salePayload, service, startShift, uniq, type Tenant } from "./helpers";
import { call, createSupplier, employeeWith, failCode, placeOrder, receipt, sleep } from "./inventory_helpers";

// One fresh business so every total below is exact.
let t: Tenant;
let cashier: Awaited<ReturnType<typeof employeeWith>>;
let operator: Awaited<ReturnType<typeof employeeWith>>;
let a: { id: string }; let b: { id: string };
let beforeChanges: string;
const today = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);   // Asia/Kolkata date

beforeAll(async () => {
  t = await createTenant();
  cashier = await employeeWith(t, "cashier");
  operator = await employeeWith(t, "stock_operator");
  await startShift(cashier.client, 0);
  a = await createProduct(t, { price: "118.00", gst: 18, inclusive: true, stock: 10, cost: 50, minStock: 3 });   // net price 100
  b = await createProduct(t, { price: "100.00", gst: 0, stock: 4, cost: 20, minStock: 5 });
  await sleep(50);
  beforeChanges = new Date().toISOString();
  await sleep(50);
  await mustSell(cashier.client, salePayload([{ product_id: a.id, quantity: 2 }], [{ method: "cash", amount: "236.00" }]));
  await call(t.owner, "damage_report", { p: { product_id: b.id, quantity: 1, category: "damaged", description: "Torn pack" } });
});

describe("overview", () => {
  it("shows real stock, with purchase value separate from potential selling value", async () => {
    const o = await call(t.owner, "inventory_overview", { p_from: today(), p_to: today() });
    expect(o.can_see_money).toBe(true);
    expect(o.totals).toMatchObject({
      tracked_products: 2, units_on_hand: 11, units_available: 11, units_damaged: 1, low_stock: 1, out_of_stock: 0,
      sold_today: 2, sold_in_period: 2, received_today: 0,
    });
    // purchase value at weighted average cost: 8 × 50 + 3 × 20; damaged 1 × 20; selling value at net price 8 × 100 + 3 × 100
    expect(o.money).toEqual({ purchase_value: 460, damaged_value: 20, potential_selling_value: 1100 });
    expect(o.low_stock_items.map((x: { product_id: string }) => x.product_id)).toEqual([b.id]);
    expect(o.fast_movers[0]).toMatchObject({ product_id: a.id, sold: 2 });
    const day = o.movement_series.at(-1);
    expect(day).toMatchObject({ sold_units: 2 });
  });

  it("hides every money figure from staff without valuation permission", async () => {
    const o = await call(operator.client, "inventory_overview", { p_from: today(), p_to: today() });
    expect(o.can_see_money).toBe(false);
    expect(o.money).toBeNull();
    expect(o.by_category.every((c: { value: unknown }) => c.value === null)).toBe(true);
    expect(o.totals.units_on_hand).toBe(11);
  });

  it("refuses periods longer than a year", async () => {
    expect(await failCode(t.owner, "inventory_overview", { p_from: "2024-01-01", p_to: "2025-06-01" })).toBe("INVALID_RANGE");
  });
});

describe("product analytics", () => {
  it("reports sales with assumptions, and does not project from too little history", async () => {
    const r = await call(t.owner, "inventory_product_analytics", { p_from: today(), p_to: today() });
    expect(r.assumptions.days_of_stock).toMatch(/same average/);
    const pa = r.products.find((x: { product_id: string }) => x.product_id === a.id);
    expect(pa).toMatchObject({ sold: 2, revenue: 236, available: 8, avg_daily_sales: null, days_of_stock: null, needs_reorder: false });
    // B is below its minimum: suggest enough to reach it (5 − 3 available).
    const pb = r.products.find((x: { product_id: string }) => x.product_id === b.id);
    expect(pb).toMatchObject({ needs_reorder: true, suggested_order_qty: 2, movement_class: "not_moving" });
  });

  it("revenue is what customers paid incl. GST, net of returned units, on the same basis as units sold", async () => {
    const r2 = await createTenant();
    const c2 = await employeeWith(r2, "cashier");
    await startShift(c2.client, 0);
    const p = await createProduct(r2, { price: "118.00", gst: 18, inclusive: true, stock: 5, cost: 50 });
    const doc = (await mustSell(c2.client, salePayload([{ product_id: p.id, quantity: 2 }], [{ method: "cash", amount: "236.00" }]))).document;
    const { error } = await r2.owner.rpc("refund_request", { p_sale_id: doc.sale.id, p_items: [{ sale_item_id: doc.items[0]!.id, quantity: 1, disposition: "restock" }], p_reason: "return", p_refund_method: "cash" });
    expect(error).toBeNull();
    const r = await call(r2.owner, "inventory_product_analytics", { p_from: today(), p_to: today() });
    expect(r.assumptions.revenue).toMatch(/including GST/);
    expect(r.products.find((x: { product_id: string }) => x.product_id === p.id)).toMatchObject({ sold: 1, returned: 1, revenue: 118 });
  });

  it("hides revenue without financial permission", async () => {
    const im = await employeeWith(t, "inventory_manager");
    const r = await call(im.client, "inventory_product_analytics", { p_from: today(), p_to: today() });
    expect(r.can_see_revenue).toBe(false);
    expect(r.products.every((x: { revenue: unknown }) => x.revenue === null)).toBe(true);
    expect(await failCode(operator.client, "inventory_product_analytics", { p_from: today(), p_to: today() })).toBe("PERMISSION_DENIED");
  });
});

describe("valuation", () => {
  it("values stock at weighted average cost, now and as at an earlier moment", async () => {
    const supplier = await createSupplier(t);
    const po = await placeOrder(t.owner, supplier.id, [{ product_id: a.id, quantity: 10, unit_cost: 80 }]);
    await call(t.owner, "goods_receipt_create", { p: receipt({ purchase_order_id: po.id, items: [{ product_id: a.id, received_qty: 10 }] }) });

    const now = await call(t.owner, "inventory_valuation", {});
    expect(now.method).toBe("weighted_average");
    const va = now.products.find((x: { product_id: string }) => x.product_id === a.id);
    // (8 × 50 + 10 × 80) / 18 = 66.6667
    expect(va).toMatchObject({ on_hand: 18, average_cost: 66.6667, stock_value: 1200 });
    expect(now.totals).toMatchObject({ stock_value: 1260, damaged_value: 20 });

    // Before the sale, the damage and the receipt: 10 × 50 + 4 × 20.
    const then = await call(t.owner, "inventory_valuation", { p_as_of: beforeChanges });
    expect(then.historical).toBe(true);
    expect(then.totals).toMatchObject({ stock_value: 580, damaged_value: 0, units_on_hand: 14, potential_selling_value: null });

    expect(await failCode(t.owner, "inventory_valuation", { p_as_of: "2999-01-01T00:00:00Z" })).toBe("INVALID_DATE");
    expect(await failCode(operator.client, "inventory_valuation", {})).toBe("PERMISSION_DENIED");
    const accountant = await employeeWith(t, "accountant");
    expect((await call(accountant.client, "inventory_valuation", {})).totals.stock_value).toBe(1260);
  });
});

describe("alerts", () => {
  it("low stock is raised once per product while open", async () => {
    const p = await createProduct(t, { price: "100.00", gst: 0, stock: 8, minStock: 5 });
    for (const q of [3, 1]) {
      await mustSell(cashier.client, salePayload([{ product_id: p.id, quantity: q }], [{ method: "cash", amount: `${q * 100}.00` }]));
    }
    const { data } = await t.owner.from("alerts").select("type, status").eq("entity_id", p.id).eq("type", "low_stock");
    expect(data).toEqual([{ type: "low_stock", status: "open" }]);
  });

  it("overdue deliveries and unusual sales are raised once and resolved by receipt", async () => {
    const supplier = await createSupplier(t);
    const p = await createProduct(t, { price: "100.00", gst: 0, stock: 20 });
    const day = (n: number) => new Date(Date.now() + n * 86400_000 + 5.5 * 3600_000).toISOString().slice(0, 10);
    expect(await failCode(t.owner, "purchase_order_save", { p: { supplier_id: supplier.id, expected_date: day(-1), items: [{ product_id: p.id, quantity: 5, unit_cost: 10 }] } })).toBe("INVALID_DATE");
    const po = await call(t.owner, "purchase_order_save", { p: { supplier_id: supplier.id, expected_date: day(0), items: [{ product_id: p.id, quantity: 5, unit_cost: 10 }] } });
    await call(t.owner, "purchase_order_set_status", { p_id: po.id, p_action: "order" });
    // Simulate an order placed last week that was due yesterday (only time passing can do this through the API).
    const { error } = await service.from("purchase_orders").update({ order_date: day(-7), expected_date: day(-1) }).eq("id", po.id);
    expect(error).toBeNull();
    await mustSell(cashier.client, salePayload([{ product_id: p.id, quantity: 6 }], [{ method: "cash", amount: "600.00" }]));

    await call(operator.client, "inventory_refresh_alerts");
    await call(operator.client, "inventory_refresh_alerts");
    const { data: od } = await t.owner.from("alerts").select("status").eq("dedupe_key", `overdue_delivery:${po.id}`);
    expect(od).toEqual([{ status: "open" }]);
    const { data: us } = await t.owner.from("alerts").select("status").eq("entity_id", p.id).eq("type", "unusual_sales");
    expect(us).toEqual([{ status: "open" }]);

    await call(t.owner, "goods_receipt_create", { p: receipt({ purchase_order_id: po.id, items: [{ product_id: p.id, received_qty: 5 }] }) });
    const { data: od2 } = await t.owner.from("alerts").select("status").eq("dedupe_key", `overdue_delivery:${po.id}`);
    expect(od2).toEqual([{ status: "resolved" }]);
  });
});

describe("supplier summary", () => {
  it("shows purchases, payments, credits and what is still owed", async () => {
    const supplier = await createSupplier(t, `Summary ${uniq()}`);
    const p = await createProduct(t, { gst: 0, stock: 1, cost: 10 });
    const g = await call(t.owner, "goods_receipt_create", { p: receipt({ supplier_id: supplier.id, items: [{ product_id: p.id, received_qty: 10, unit_cost: 10, gst_rate: 0 }] }) });
    await call(t.owner, "goods_receipt_record_payment", { p_goods_receipt_id: g.goods_receipt_id, p_amount: 30, p_method: "cash", p_reference: "", p_paid_on: today() });
    await call(t.owner, "supplier_return_create", { p: receipt({ supplier_id: supplier.id, reason: "Leaking", items: [{ product_id: p.id, quantity: 2 }] }) });
    const rows = await call<any[]>(t.owner, "report_supplier_summary", { p_from: today(), p_to: today() });
    const row = rows.find((r) => r.supplier_id === supplier.id);
    // 100 purchased, 30 paid, 2 × 10 credit → 50 outstanding
    expect(row).toMatchObject({ receipts_in_period: 1, purchases_in_period: 100, total_paid: 30, total_return_credit: 20, outstanding: 50 });
  });
});

describe("bulk import", () => {
  const sku = () => `I-${randomUUID().slice(0, 8)}`;

  it("previews with a row-by-row error report and creates nothing until every row is valid", async () => {
    const existing = await createProduct(t);
    const dup = sku();
    const rows = [
      { sku: dup, name: "Good row", selling_price: "10" },
      { sku: dup, name: "Duplicate in file", selling_price: "10" },
      { sku: existing.sku, name: "Existing SKU", selling_price: "10" },
      { sku: sku(), name: "", selling_price: "abc", gst_rate: "120", unit: "crate", opening_stock: "1.5" },
    ];
    const v = await call(t.owner, "product_import", { p_rows: rows, p_commit: true });
    expect(v.ok).toBe(false);
    expect(v.committed).toBe(false);
    const errs = v.errors.map((e: { row: number; field: string }) => `${e.row}:${e.field}`);
    expect(errs).toEqual(expect.arrayContaining(["2:sku", "3:sku", "4:name", "4:selling_price", "4:gst_rate", "4:unit", "4:opening_stock"]));
    expect(errs).not.toContain("1:sku");
    const { data } = await t.owner.from("products").select("id").eq("sku", dup);
    expect(data).toEqual([]);
  });

  it("commits all rows with new categories, costs and opening stock", async () => {
    const supplier = await createSupplier(t, `Import ${uniq()}`);
    const cat = `Cat ${uniq()}`;
    const s1 = sku(); const s2 = sku();
    const rows = [
      { sku: s1, name: "Rice 5kg", selling_price: "450", gst_rate: "5", category: cat, cost: "380.5", opening_stock: "12", min_stock_level: "3", supplier: supplier.name },
      { sku: s2, name: "Loose sugar", selling_price: "48", unit: "kg", allow_fractional_qty: "yes", category: cat.toUpperCase(), opening_stock: "2.5" },
    ];
    const preview = await call(t.owner, "product_import", { p_rows: rows });
    expect(preview).toMatchObject({ ok: true, committed: false, new_categories: [cat] });
    const done = await call(t.owner, "product_import", { p_rows: rows, p_commit: true });
    expect(done).toMatchObject({ ok: true, committed: true, created: 2 });

    const { data: prods } = await t.owner.from("products").select("id, sku, category_id, allow_fractional_qty").in("sku", [s1, s2]).order("sku");
    expect(new Set(prods!.map((p) => p.category_id)).size).toBe(1);
    const rice = prods!.find((p) => p.sku === s1)!;
    const { data: inv } = await t.owner.from("inventory").select("qty_on_hand").eq("product_id", rice.id).single();
    expect(Number(inv!.qty_on_hand)).toBe(12);
    const { data: cost } = await t.owner.from("product_costs").select("average_cost").eq("product_id", rice.id).single();
    expect(Number(cost!.average_cost)).toBe(380.5);
    const { data: link } = await t.owner.from("product_suppliers").select("supplier_id, is_preferred").eq("product_id", rice.id);
    expect(link).toEqual([{ supplier_id: supplier.id, is_preferred: true }]);
  });

  it("checks permissions per column", async () => {
    const manager = await employeeWith(t, "manager");   // may manage products, not costs or stock
    const v = await call(manager.client, "product_import", { p_rows: [{ sku: sku(), name: "X", selling_price: "1", cost: "1", opening_stock: "1" }] });
    expect(v.errors.map((e: { field: string }) => e.field).sort()).toEqual(["cost", "opening_stock"]);
    expect(await failCode(operator.client, "product_import", { p_rows: [{ sku: sku(), name: "X", selling_price: "1" }] })).toBe("PERMISSION_DENIED");
  });
});
