import { beforeAll, describe, expect, it } from "vitest";
import { addEmployee, createProduct, createTenant, mustSell, salePayload, startShift, type Tenant } from "./helpers";

let t: Tenant;
let cashier: Awaited<ReturnType<typeof addEmployee>>;
let manager: Awaited<ReturnType<typeof addEmployee>>;

beforeAll(async () => {
  t = await createTenant();
  cashier = await addEmployee(t, "cashier");
  manager = await addEmployee(t, "manager");
});

async function categoryId(name: string) {
  const { data } = await t.owner.from("expense_categories").select("id").eq("name", name).single();
  return data!.id as string;
}

describe("cash reconciliation (specification example)", () => {
  it("opening 10,000 + cash sales 15,000 − cash expenses 2,000 = expected 23,000; counted 22,500 → −500", async () => {
    const shift = await startShift(cashier.client, 10000);
    const p = await createProduct(t, { price: "5000.00", gst: 0, stock: 10 });
    for (let i = 0; i < 3; i++) {
      await mustSell(cashier.client, salePayload([{ product_id: p.id, quantity: 1 }], [{ method: "cash", amount: "5000.00" }]));
    }
    // A UPI sale does not affect the drawer.
    await mustSell(cashier.client, salePayload([{ product_id: p.id, quantity: 1 }], [{ method: "upi", amount: "5000.00" }]));
    const { error: ee } = await cashier.client.rpc("expense_create", {
      p: { title: "Courier", category_id: await categoryId("Transportation"), amount: "2000.00", payment_method: "cash", paid_from_drawer: true },
    });
    expect(ee).toBeNull();

    const { data: live } = await cashier.client.rpc("shift_summary", { p_shift_id: null });
    expect((live as { figures: Record<string, number> }).figures).toMatchObject({
      opening_cash: 10000, cash_sales: 15000, cash_expenses: 2000, expected_cash: 23000, non_cash_sales: 5000, bill_count: 4,
    });

    const { error: needExplanation } = await cashier.client.rpc("shift_close", { p_shift_id: shift.id, p_counted_cash: 22500 });
    expect(needExplanation?.message).toBe("EXPLANATION_REQUIRED");
    expect(JSON.parse(needExplanation!.details!)).toMatchObject({ expected_cash: 23000, difference: -500 });

    const { data, error } = await cashier.client.rpc("shift_close", {
      p_shift_id: shift.id, p_counted_cash: 22500, p_explanation: "Gave change twice to one customer",
    });
    expect(error).toBeNull();
    const rec = (data as { reconciliation: Record<string, unknown> }).reconciliation;
    expect(rec).toMatchObject({ expected_cash: 23000, counted_cash: 22500, difference: -500, status: "pending_approval" });

    // Completed reconciliation is never silently overwritten.
    const { error: tamper } = await t.owner.from("cash_reconciliations").update({ counted_cash: 23000 }).eq("shift_id", shift.id);
    expect(tamper).not.toBeNull();

    const { data: reqs } = await manager.client.from("approval_requests").select("id, type, amount").eq("entity_id", rec.id as string);
    expect(reqs![0]).toMatchObject({ type: "cash_discrepancy", amount: -500 });
    await manager.client.rpc("approval_decide", { p_request_id: reqs![0]!.id, p_approve: true, p_note: "Accepted" });
    const { data: after } = await t.owner.from("cash_reconciliations").select("status, counted_cash").eq("shift_id", shift.id).single();
    expect(after).toMatchObject({ status: "approved", counted_cash: 22500 });

    const { error: closedAgain } = await cashier.client.rpc("shift_close", { p_shift_id: shift.id, p_counted_cash: 1 });
    expect(closedAgain?.message).toBe("SHIFT_NOT_OPEN");
  });

  it("refunds paid in cash, withdrawals and deposits are in the expected cash", async () => {
    const shift = await startShift(t.owner, 1000);
    const p = await createProduct(t, { price: "100.00", gst: 0, stock: 10 });
    const doc = (await mustSell(t.owner, salePayload([{ product_id: p.id, quantity: 3 }], [{ method: "cash", amount: "300.00" }]))).document;
    await t.owner.rpc("refund_request", { p_sale_id: doc.sale.id, p_items: [{ sale_item_id: doc.items[0]!.id, quantity: 1, disposition: "restock" }], p_reason: "return", p_refund_method: "cash" });
    await t.owner.rpc("cash_record_movement", { p_shift_id: shift.id, p_type: "withdrawal", p_amount: 500, p_reason: "Bank deposit" });
    await t.owner.rpc("cash_record_movement", { p_shift_id: shift.id, p_type: "deposit", p_amount: 50, p_reason: "Float top-up" });
    const { error: tooMuch } = await t.owner.rpc("cash_record_movement", { p_shift_id: shift.id, p_type: "withdrawal", p_amount: 99999, p_reason: "x" });
    expect(tooMuch?.message).toBe("INSUFFICIENT_CASH");
    const { data } = await t.owner.rpc("shift_close", { p_shift_id: shift.id, p_counted_cash: 750 });
    // 1000 + 300 − 100 − 500 + 50 = 750
    expect((data as { reconciliation: Record<string, unknown> }).reconciliation).toMatchObject({
      cash_sales: 300, cash_refunds: 100, withdrawals: 500, deposits: 50, expected_cash: 750, difference: 0, status: "balanced",
    });
  });

  it("cashiers cannot record withdrawals", async () => {
    const shift = await startShift(cashier.client, 0);
    const { error } = await cashier.client.rpc("cash_record_movement", { p_shift_id: shift.id, p_type: "withdrawal", p_amount: 1, p_reason: "x" });
    expect(error?.message).toBe("PERMISSION_DENIED");
    await cashier.client.rpc("shift_close", { p_shift_id: shift.id, p_counted_cash: 0 });
  });
});

describe("expenses", () => {
  it("cashier records only permitted categories; edits keep history; voids instead of deletes", async () => {
    const { error: denied } = await cashier.client.rpc("expense_create", {
      p: { title: "Rent", category_id: await categoryId("Rent"), amount: "25000.00", payment_method: "bank_transfer" },
    });
    expect(denied?.message).toBe("PERMISSION_DENIED");

    const { data: exp } = await t.owner.rpc("expense_create", {
      p: { title: "Shop rent", category_id: await categoryId("Rent"), amount: "25000.00", payment_method: "bank_transfer", expense_date: "2026-12-01" },
    });
    const id = (exp as { id: string }).id;
    await t.owner.rpc("expense_update", { p_id: id, p: { amount: "26000.00", description: "Includes maintenance" } });
    const { data: revs } = await t.owner.from("expense_revisions").select("version, data").eq("expense_id", id);
    expect(revs).toHaveLength(1);
    expect(Number((revs![0]!.data as { amount: number }).amount)).toBe(25000);
    const { error: del } = await t.owner.from("expenses").delete().eq("id", id);
    expect(del).not.toBeNull();
    await t.owner.rpc("expense_void", { p_id: id, p_reason: "Duplicate entry" });
    const { error: editVoided } = await t.owner.rpc("expense_update", { p_id: id, p: { amount: "1.00" } });
    expect(editVoided?.message).toBe("EXPENSE_VOIDED");
  });

  it("receipt paths must be inside the business's own storage folder (create and update)", async () => {
    const foreign = "00000000-0000-0000-0000-000000000000/receipt.pdf";
    const { error: c } = await t.owner.rpc("expense_create", {
      p: { title: "Tape", category_id: await categoryId("Packaging"), amount: "50.00", payment_method: "upi", receipt_path: foreign },
    });
    expect(c?.message).toBe("INVALID_RECEIPT");
    const { data: ok } = await t.owner.rpc("expense_create", {
      p: { title: "Tape", category_id: await categoryId("Packaging"), amount: "50.00", payment_method: "upi", receipt_path: `${t.tenantId}/r.pdf` },
    });
    const { error: u } = await t.owner.rpc("expense_update", { p_id: (ok as { id: string }).id, p: { receipt_path: foreign } });
    expect(u?.message).toBe("INVALID_RECEIPT");
  });

  it("cashier sees only their own expenses", async () => {
    const { data } = await cashier.client.from("expenses").select("recorded_by");
    expect(new Set(data!.map((e) => e.recorded_by))).toEqual(new Set([cashier.id]));
  });
});

describe("financial report accuracy", () => {
  it("report_summary matches the ledger for a fresh business", async () => {
    const r = await createTenant();
    await startShift(r.owner, 0);
    const p = await createProduct(r, { price: "118.00", gst: 18, stock: 20, cost: 50 });
    const pay = (amt: string) => [{ method: "cash", amount: amt }];
    const s1 = (await mustSell(r.owner, salePayload([{ product_id: p.id, quantity: 2 }], pay("236.00")))).document;
    const s2 = (await mustSell(r.owner, salePayload([{ product_id: p.id, quantity: 1 }], [{ method: "upi", amount: "118.00" }]))).document;
    await mustSell(r.owner, salePayload([{ product_id: p.id, quantity: 3 }], pay("354.00")));
    await r.owner.rpc("sale_cancel", { p_sale_id: s2.sale.id, p_reason: "test", p_refund_method: "upi" });
    await r.owner.rpc("refund_request", { p_sale_id: s1.sale.id, p_items: [{ sale_item_id: s1.items[0]!.id, quantity: 1, disposition: "restock" }], p_reason: "return", p_refund_method: "cash" });
    const { data: cat } = await r.owner.from("expense_categories").select("id").eq("name", "Electricity").single();
    const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
    await r.owner.rpc("expense_create", { p: { title: "Bill", category_id: cat!.id, amount: "100.00", payment_method: "upi", expense_date: today } });

    const from = new Date(Date.now() - 3600_000).toISOString();
    const to = new Date(Date.now() + 3600_000).toISOString();
    const { data, error } = await r.owner.rpc("report_summary", { p_from: from, p_to: to });
    expect(error).toBeNull();
    const s = data as Record<string, number>;
    expect(s.gross_sales).toBe(708);           // 236 + 118 + 354
    expect(s.transaction_count).toBe(3);
    expect(s.cancellations).toBe(118);
    expect(s.refunds).toBe(118);
    expect(s.net_sales).toBe(472);             // 708 − 118 − 118
    expect(s.net_taxable).toBe(400);           // 600 − 100 − 100
    expect(s.cogs).toBe(200);                  // 6 sold × 50 − (1 cancelled + 1 restocked) × 50
    expect(s.gross_profit).toBe(200);
    expect(s.expenses).toBe(100);
    expect(s.net_profit).toBe(100);
    expect(s.average_bill).toBe(236);

    const { data: series } = await r.owner.rpc("report_timeseries", { p_from: from, p_to: to, p_bucket: "day" });
    const totalGross = (series as { gross_sales: number }[]).reduce((a, b) => a + b.gross_sales, 0);
    expect(totalGross).toBe(708);
    const { data: emp } = await r.owner.rpc("report_employee_performance", { p_from: from, p_to: to });
    expect((emp as { bills: number }[])[0]!.bills).toBe(3);
    const { data: prod } = await r.owner.rpc("report_product_performance", { p_from: from, p_to: to, p_limit: 10 });
    expect((prod as { quantity_sold: number; quantity_refunded: number }[])[0]).toMatchObject({ quantity_sold: 5, quantity_refunded: 1 });
    const { data: ops } = await r.owner.rpc("report_operational_status");
    expect((ops as Record<string, number>).inventory_cost_value).toBe(16 * 50);
  });
});
