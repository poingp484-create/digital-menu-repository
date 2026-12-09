import { beforeAll, describe, expect, it } from "vitest";
import { addEmployee, createProduct, createTenant, mustSell, salePayload, startShift, type Tenant } from "./helpers";

let t: Tenant;
const from = new Date(Date.now() - 3600_000).toISOString();
const to = new Date(Date.now() + 3600_000).toISOString();

type Rate = Record<string, number>;
type Gst = {
  by_rate: Rate[]; hsn: Record<string, string | number>[]; b2b: Record<string, string | number>[];
  documents: Record<string, number | string>; totals: Record<string, number>;
};

beforeAll(async () => {
  t = await createTenant({ stateCode: "27" });
  await startShift(t.owner, 0);
});

describe("GST report", () => {
  it("splits outward supplies and credit notes by rate, HSN and B2B", async () => {
    // 118.00 incl. 18% -> taxable 100 + 9 + 9; 105.00 incl. 5% -> taxable 100 + 2.50 + 2.50.
    const a = await createProduct(t, { price: "118.00", gst: 18, stock: 20 });
    const b = await createProduct(t, { price: "105.00", gst: 5, stock: 20 });
    await t.owner.from("products").update({ hsn_sac: "0902" }).eq("id", b.id);

    // Intra-state sale: 2 x A + 1 x B = 341.00, then refund one A.
    const s1 = (await mustSell(t.owner, salePayload(
      [{ product_id: a.id, quantity: 2 }, { product_id: b.id, quantity: 1 }], [{ method: "cash", amount: "341.00" }],
    ))).document;
    const lineA = s1.items.find((i) => i.product_id === a.id)!;
    const { error: re } = await t.owner.rpc("refund_request", {
      p_sale_id: s1.sale.id, p_items: [{ sale_item_id: lineA.id, quantity: 1, disposition: "restock" }],
      p_reason: "Returned unopened", p_refund_method: "cash",
    });
    expect(re).toBeNull();

    // Inter-state B2B sale (Karnataka GSTIN): 1 x A with IGST, later cancelled.
    const s2 = (await mustSell(t.owner, salePayload(
      [{ product_id: a.id, quantity: 1 }], [{ method: "cash", amount: "118.00" }],
      { customer: { name: "Acme Traders", gstin: "29ABCDE1234F1Z5" } },
    ))).document;
    const { error: ce } = await t.owner.rpc("sale_cancel", { p_sale_id: s2.sale.id, p_reason: "Wrong customer billed", p_refund_method: "cash" });
    expect(ce).toBeNull();

    const { data, error } = await t.owner.rpc("report_gst", { p_from: from, p_to: to });
    expect(error).toBeNull();
    const g = data as Gst;

    const r18 = g.by_rate.find((r) => Number(r.rate) === 18)!;
    expect(r18).toMatchObject({
      outward_taxable: 300, outward_cgst: 18, outward_sgst: 18, outward_igst: 18,
      credit_taxable: 200, credit_cgst: 9, credit_sgst: 9, credit_igst: 18,
      net_taxable: 100, net_cgst: 9, net_sgst: 9, net_igst: 0,
    });
    const r5 = g.by_rate.find((r) => Number(r.rate) === 5)!;
    expect(r5).toMatchObject({ outward_taxable: 100, outward_cgst: 2.5, outward_sgst: 2.5, credit_taxable: 0, net_taxable: 100 });

    const tea = g.hsn.find((h) => h.hsn === "0902")!;
    expect(tea).toMatchObject({ quantity: 1, taxable: 100, cgst: 2.5, sgst: 2.5, igst: 0, total_tax: 5 });

    expect(g.b2b).toHaveLength(1);
    expect(g.b2b[0]).toMatchObject({ customer_gstin: "29ABCDE1234F1Z5", place_of_supply: "29", is_inter_state: true, igst: 18, cgst: 0, status: "cancelled" });

    expect(g.documents).toMatchObject({ invoices: 2, bills_of_supply: 0, credit_notes: 2 });
    expect(g.totals).toMatchObject({ outward_taxable: 400, credit_taxable: 200, net_taxable: 200, net_cgst: 11.5, net_sgst: 11.5, net_igst: 0 });
  });

  it("is refused to a cashier and for an empty period", async () => {
    const cashier = await addEmployee(t, "cashier");
    const { error } = await cashier.client.rpc("report_gst", { p_from: from, p_to: to });
    expect(error?.message).toBe("PERMISSION_DENIED");
    const { error: e2 } = await t.owner.rpc("report_gst", { p_from: to, p_to: from });
    expect(e2?.message).toBe("INVALID_RANGE");
  });
});
