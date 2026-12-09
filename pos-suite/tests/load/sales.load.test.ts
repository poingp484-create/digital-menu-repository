// Load test (opt-in): `npm run load --workspace tests`. Not part of the default run.
// 20 cashiers bill at the same time, each ringing up 25 bills of 3 lines drawn from the
// same 4 products (heavy row-lock contention). Checks correctness under load and prints
// latency percentiles for pos_create_sale measured from the client (through PostgREST).
import { describe, expect, it } from "vitest";
import { addEmployee, createProduct, createTenant, salePayload, sell, startShift, stockOf } from "../helpers";

const CASHIERS = Number(process.env.LOAD_CASHIERS ?? 20);
const BILLS = Number(process.env.LOAD_BILLS ?? 25);

describe("load", () => {
  it(`${CASHIERS} cashiers × ${BILLS} bills on shared products`, async () => {
    const t = await createTenant();
    const products = await Promise.all(Array.from({ length: 4 }, () => createProduct(t, { price: "10.00", gst: 0, stock: 100000 })));
    const staff = await Promise.all(Array.from({ length: CASHIERS }, () => addEmployee(t, "cashier")));
    await Promise.all(staff.map((s) => startShift(s.client, 0)));

    const latencies: number[] = [];
    const errors: string[] = [];
    const invoices: string[] = [];
    const started = performance.now();
    await Promise.all(staff.map(async (s, i) => {
      for (let b = 0; b < BILLS; b++) {
        // Different line order per cashier, so lock ordering is really exercised.
        const lines = [0, 1, 2, 3].filter((k) => k !== (i + b) % 4).map((k) => ({ product_id: products[k].id, quantity: 1 }));
        if (i % 2) lines.reverse();
        const t0 = performance.now();
        const { data, error } = await sell(s.client, salePayload(lines, [{ method: "cash", amount: "30.00" }]));
        latencies.push(performance.now() - t0);
        if (error) errors.push(error.message);
        else invoices.push((data as { document: { sale: { invoice_number: string } } }).document.sale.invoice_number);
      }
    }));
    const seconds = (performance.now() - started) / 1000;

    const total = CASHIERS * BILLS;
    expect(errors).toEqual([]);
    expect(new Set(invoices).size).toBe(total);
    const sold = await Promise.all(products.map((p) => stockOf(t, p.id)));
    expect(sold.reduce((a, q) => a + (100000 - q), 0)).toBe(total * 3);

    latencies.sort((a, b) => a - b);
    const pct = (p: number) => latencies[Math.min(latencies.length - 1, Math.floor((p / 100) * latencies.length))].toFixed(0);
    console.log(`LOAD ${total} bills by ${CASHIERS} concurrent cashiers in ${seconds.toFixed(1)}s = ${(total / seconds).toFixed(1)} bills/s; `
      + `latency ms p50 ${pct(50)} p95 ${pct(95)} p99 ${pct(99)} max ${latencies.at(-1)!.toFixed(0)}`);
  }, 300_000);
});
