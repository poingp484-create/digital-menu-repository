import { beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { calcBill, type BillLineInput } from "@pos-suite/shared";
import { addEmployee, createProduct, createTenant, mustSell, salePayload, sell, startShift, stockOf, type Tenant } from "./helpers";

let t: Tenant;
let cashier: Awaited<ReturnType<typeof addEmployee>>;

beforeAll(async () => {
  t = await createTenant();
  cashier = await addEmployee(t, "cashier");
});

describe("offline transactions and synchronisation", () => {
  it("an offline sale keeps the device sale time and links to its shift", async () => {
    const shift = await startShift(cashier.client, 0);
    const p = await createProduct(t, { stock: 5 });
    const soldAt = new Date(Date.now() - 20 * 60_000).toISOString();
    const res = await mustSell(cashier.client, salePayload([{ product_id: p.id, quantity: 1, unit_price: "100.00" }], [{ method: "cash", amount: "100.00" }], {
      offline: { device_id: "tablet-1", created_at: soldAt, shift_id: shift.id },
    }));
    expect(res.document.sale).toMatchObject({ source: "offline", device_id: "tablet-1", shift_id: shift.id, synced_after_shift_close: false });
    expect(new Date(res.document.sale.sold_at).toISOString()).toBe(soldAt);
    expect(await stockOf(t, p.id)).toBe(4);
  });

  it("retrying the same offline sale (duplicate sync) is idempotent", async () => {
    const p = await createProduct(t, { stock: 5 });
    const payload = salePayload([{ product_id: p.id, quantity: 2, unit_price: "100.00" }], [{ method: "cash", amount: "200.00" }], {
      offline: { device_id: "tablet-1", created_at: new Date().toISOString() },
    });
    const first = await mustSell(cashier.client, payload);
    const results = await Promise.all([sell(cashier.client, payload), sell(cashier.client, payload), sell(cashier.client, payload)]);
    for (const r of results) {
      expect(r.error).toBeNull();
      expect((r.data as { replayed: boolean; document: { sale: { id: string } } }).replayed).toBe(true);
      expect((r.data as { document: { sale: { id: string } } }).document.sale.id).toBe(first.document.sale.id);
    }
    expect(await stockOf(t, p.id)).toBe(3);
  });

  it("an offline sale billed at an old price keeps that price and raises an alert", async () => {
    const p = await createProduct(t, { price: "100.00", stock: 5 });
    await t.owner.from("products").update({ selling_price: "120.00" }).eq("id", p.id);
    const res = await mustSell(cashier.client, salePayload([{ product_id: p.id, quantity: 1, unit_price: "100.00" }], [{ method: "cash", amount: "100.00" }], {
      offline: { device_id: "tablet-1", created_at: new Date().toISOString() },
    }));
    expect(res.document.items[0]).toMatchObject({ unit_price: 100, price_source: "offline_client" });
    const { data: alerts } = await t.owner.from("alerts").select("type").eq("entity_id", res.document.sale.id);
    expect(alerts!.map((a) => a.type)).toContain("offline_price_mismatch");
  });

  it("an offline sale synced after its shift closed is recorded and flagged, not lost", async () => {
    const { data: open } = await cashier.client.from("shifts").select("id").eq("status", "open").single();
    const p = await createProduct(t, { stock: 5 });
    const payload = salePayload([{ product_id: p.id, quantity: 1, unit_price: "100.00" }], [{ method: "cash", amount: "100.00" }], {
      offline: { device_id: "tablet-1", created_at: new Date().toISOString(), shift_id: open!.id },
    });
    await cashier.client.rpc("shift_close", { p_shift_id: open!.id, p_counted_cash: 400, p_explanation: "Counted before sync" });
    const res = await mustSell(cashier.client, payload);
    expect(res.document.sale.synced_after_shift_close).toBe(true);
    const { data: alerts } = await t.owner.from("alerts").select("type").eq("entity_id", res.document.sale.id);
    expect(alerts!.map((a) => a.type)).toContain("late_offline_sync");
  });

  it("a rejected offline sale (stock sold elsewhere) is recorded for review, never silently dropped", async () => {
    const p = await createProduct(t, { stock: 1 });
    await startShift(t.owner, 0);
    await mustSell(t.owner, salePayload([{ product_id: p.id, quantity: 1 }], [{ method: "cash", amount: "100.00" }]));
    const payload = salePayload([{ product_id: p.id, quantity: 1, unit_price: "100.00" }], [{ method: "cash", amount: "100.00" }], {
      offline: { device_id: "tablet-2", created_at: new Date().toISOString() },
    });
    const { error } = await sell(cashier.client, payload);
    expect(error?.message).toBe("INSUFFICIENT_STOCK");
    const { error: e2 } = await cashier.client.rpc("pos_record_offline_rejection", { p_payload: payload, p_error_code: error!.message, p_error_detail: error!.details });
    expect(e2).toBeNull();
    // Recording twice (retry) keeps one row and counts attempts.
    await cashier.client.rpc("pos_record_offline_rejection", { p_payload: payload, p_error_code: error!.message, p_error_detail: error!.details });
    const { data: rej } = await t.owner.from("offline_sync_rejections").select("id, attempts, status").eq("client_txn_id", payload.client_txn_id).single();
    expect(rej).toMatchObject({ attempts: 2, status: "open" });
    const { data: alerts } = await t.owner.from("alerts").select("type, status").eq("type", "offline_sync_rejected").eq("status", "open");
    expect(alerts!.length).toBeGreaterThanOrEqual(1);
    await t.owner.rpc("pos_resolve_offline_rejection", { p_id: rej!.id, p_resolution: "Customer refunded in cash, recorded as expense" });
    const { data: after } = await t.owner.from("offline_sync_rejections").select("status").eq("id", rej!.id).single();
    expect(after!.status).toBe("resolved");
  });

  it("a confirmed sale cannot be recorded as rejected", async () => {
    const p = await createProduct(t, { stock: 2 });
    const payload = salePayload([{ product_id: p.id, quantity: 1 }], [{ method: "cash", amount: "100.00" }]);
    await mustSell(t.owner, payload);
    const { error } = await t.owner.rpc("pos_record_offline_rejection", { p_payload: payload, p_error_code: "X", p_error_detail: "" });
    expect(error?.message).toBe("ALREADY_SYNCED");
  });

  it("implausible device clocks are not trusted", async () => {
    const p = await createProduct(t, { stock: 2 });
    const res = await mustSell(t.owner, salePayload([{ product_id: p.id, quantity: 1, unit_price: "100.00" }], [{ method: "cash", amount: "100.00" }], {
      offline: { device_id: "x", created_at: "2001-01-01T00:00:00Z" },
    }));
    expect(Math.abs(new Date(res.document.sale.sold_at).getTime() - Date.now())).toBeLessThan(60_000);
  });
});

describe("tax calculation parity: database calc_bill === shared TypeScript calcBill", () => {
  function rand(seed: number) {
    let x = seed;
    return () => {
      x = (x * 1103515245 + 12345) % 2147483648;
      return x / 2147483648;
    };
  }

  it("matches on 300 random bills", async () => {
    const rnd = rand(42);
    const rates = [0, 0.25, 3, 5, 12, 18, 28, 40];
    const cases = Array.from({ length: 300 }, () => {
      const n = 1 + Math.floor(rnd() * 6);
      const lines: BillLineInput[] = Array.from({ length: n }, () => {
        const price = (Math.floor(rnd() * 500000) / 100).toFixed(2);
        const frac = rnd() < 0.2;
        const qty = frac ? (Math.floor(rnd() * 5000) / 1000 + 0.001).toFixed(3) : String(1 + Math.floor(rnd() * 9));
        const l: BillLineInput = { unit_price: price, quantity: qty, price_includes_tax: rnd() < 0.6, gst_rate: rates[Math.floor(rnd() * rates.length)]! };
        const d = rnd();
        if (d < 0.2) l.discount_percent = Math.floor(rnd() * 30);
        else if (d < 0.35) l.discount_amount = (Math.floor(rnd() * Number(price) * 0.3 * 100) / 100).toFixed(2);
        return l;
      });
      const bdr = rnd();
      const bd = bdr < 0.2 ? { type: "percent" as const, value: String(Math.floor(rnd() * 20)) } : bdr < 0.35 ? { type: "amount" as const, value: (Math.floor(rnd() * 1000) / 100).toFixed(2) } : null;
      return { lines, bd, opts: { interState: rnd() < 0.3, taxEnabled: rnd() < 0.9, roundToRupee: rnd() < 0.5 } };
    });

    let compared = 0;
    for (const c of cases) {
      let ts: ReturnType<typeof calcBill> | null = null;
      let tsErr: string | null = null;
      try {
        ts = calcBill(c.lines, c.bd, c.opts);
      } catch (e) {
        tsErr = (e as { code: string }).code;
      }
      const { data, error } = await t.owner.rpc("calc_bill", {
        p_lines: c.lines, p_bill_discount_type: c.bd?.type ?? null, p_bill_discount_value: c.bd?.value ?? 0,
        p_inter_state: c.opts.interState, p_tax_enabled: c.opts.taxEnabled, p_round_to_rupee: c.opts.roundToRupee,
      });
      if (tsErr) {
        expect(error?.message, JSON.stringify(c)).toBe(tsErr);
        continue;
      }
      expect(error, JSON.stringify(c)).toBeNull();
      const db = data as Record<string, unknown> & { lines: Record<string, unknown>[] };
      const fix = (v: unknown) => Number(v).toFixed(2);
      for (const k of ["gross_total", "line_discount_total", "bill_discount_amount", "discount_total", "taxable_total", "cgst_total", "sgst_total", "igst_total", "tax_total", "round_off", "grand_total"] as const) {
        expect(fix(db[k]), `${k} ${JSON.stringify(c)}`).toBe(ts![k]);
      }
      db.lines.forEach((l, i) => {
        for (const k of ["gross_amount", "line_discount", "bill_discount_share", "taxable_value", "cgst_amount", "sgst_amount", "igst_amount", "tax_amount", "line_total"] as const) {
          expect(fix(l[k]), `line ${i} ${k}`).toBe(ts!.lines[i]![k]);
        }
      });
      compared++;
    }
    expect(compared).toBeGreaterThan(250);
  });

  it("a real sale stores exactly what the client previewed", async () => {
    const p1 = await createProduct(t, { price: "249.99", gst: 12, stock: 10 });
    const p2 = await createProduct(t, { price: "75.50", gst: 5, inclusive: false, stock: 10 });
    const preview = calcBill([
      { unit_price: "249.99", quantity: 3, price_includes_tax: true, gst_rate: 12, discount_percent: 5 },
      { unit_price: "75.50", quantity: 2, price_includes_tax: false, gst_rate: 5 },
    ], { type: "amount", value: "20.00" }, { interState: false, taxEnabled: true, roundToRupee: true });
    const res = await mustSell(t.owner, salePayload(
      [{ product_id: p1.id, quantity: 3, discount_percent: 5 }, { product_id: p2.id, quantity: 2 }],
      [{ method: "card", amount: preview.grand_total }],
      { bill_discount: { type: "amount", value: "20.00" }, client_txn_id: randomUUID() },
    ));
    expect(Number(res.document.sale.grand_total).toFixed(2)).toBe(preview.grand_total);
    expect(Number(res.document.sale.cgst_total).toFixed(2)).toBe(preview.cgst_total);
    expect(Number(res.document.sale.round_off).toFixed(2)).toBe(preview.round_off);
  });
});
