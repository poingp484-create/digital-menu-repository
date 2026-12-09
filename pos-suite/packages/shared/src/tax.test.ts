import { describe, expect, it } from "vitest";
import { calcBill, BillError, discountPercent, isInterState } from "./tax";
import { formatINR, r2 } from "./money";
import { resolveRange, ymdString } from "./dates";

const intra = { interState: false, taxEnabled: true, roundToRupee: false };

describe("calcBill — GST", () => {
  it("inclusive 18% splits into CGST + SGST", () => {
    const b = calcBill([{ unit_price: "118", quantity: 1, price_includes_tax: true, gst_rate: 18 }], null, intra);
    expect(b.taxable_total).toBe("100.00");
    expect(b.cgst_total).toBe("9.00");
    expect(b.sgst_total).toBe("9.00");
    expect(b.igst_total).toBe("0.00");
    expect(b.grand_total).toBe("118.00");
  });

  it("exclusive 5% adds tax on top", () => {
    const b = calcBill([{ unit_price: "100", quantity: 3, price_includes_tax: false, gst_rate: 5 }], null, intra);
    expect(b.gross_total).toBe("300.00");
    expect(b.tax_total).toBe("15.00");
    expect(b.cgst_total).toBe("7.50");
    expect(b.sgst_total).toBe("7.50");
    expect(b.grand_total).toBe("315.00");
  });

  it("inter-state uses IGST only", () => {
    const b = calcBill([{ unit_price: "118", quantity: 1, price_includes_tax: true, gst_rate: 18 }], null, { ...intra, interState: true });
    expect(b.igst_total).toBe("18.00");
    expect(b.cgst_total).toBe("0.00");
  });

  it("odd paise: CGST takes the rounded half, SGST the rest", () => {
    const b = calcBill([{ unit_price: "10", quantity: 1, price_includes_tax: true, gst_rate: 12 }], null, intra);
    expect(b.taxable_total).toBe("8.93");
    expect(b.tax_total).toBe("1.07");
    expect(b.cgst_total).toBe("0.54");
    expect(b.sgst_total).toBe("0.53");
    expect(b.grand_total).toBe("10.00");
  });

  it("different products keep their own GST rates", () => {
    const b = calcBill(
      [
        { unit_price: "105", quantity: 1, price_includes_tax: true, gst_rate: 5 },
        { unit_price: "100", quantity: 1, price_includes_tax: true, gst_rate: 0 },
        { unit_price: "128", quantity: 1, price_includes_tax: true, gst_rate: 28 },
      ],
      null,
      intra,
    );
    expect(b.lines.map((l) => l.tax_amount)).toEqual(["5.00", "0.00", "28.00"]);
    expect(b.taxable_total).toBe("300.00");
  });

  it("unregistered business charges no tax", () => {
    const b = calcBill([{ unit_price: "100", quantity: 1, price_includes_tax: false, gst_rate: 18 }], null, { ...intra, taxEnabled: false });
    expect(b.tax_total).toBe("0.00");
    expect(b.grand_total).toBe("100.00");
  });
});

describe("calcBill — discounts and rounding", () => {
  it("allocates a bill discount proportionally and exactly", () => {
    const b = calcBill(
      [
        { unit_price: "100", quantity: 1, price_includes_tax: true, gst_rate: 0 },
        { unit_price: "50", quantity: 1, price_includes_tax: true, gst_rate: 0 },
      ],
      { type: "amount", value: "10" },
      intra,
    );
    expect(b.lines.map((l) => l.bill_discount_share)).toEqual(["6.67", "3.33"]);
    expect(b.grand_total).toBe("140.00");
    expect(b.discount_total).toBe("10.00");
  });

  it("puts the rounding remainder on the largest line", () => {
    const b = calcBill(
      [1, 2, 3].map(() => ({ unit_price: "10", quantity: 1, price_includes_tax: true, gst_rate: 0 })),
      { type: "amount", value: "0.02" },
      intra,
    );
    const shares = b.lines.map((l) => l.bill_discount_share);
    expect(shares.reduce((a, s) => a.plus(s), r2(0)).toFixed(2)).toBe("0.02");
    expect(b.grand_total).toBe("29.98");
  });

  it("line percent discount and bill percent discount", () => {
    const b = calcBill(
      [{ unit_price: "200", quantity: 2, price_includes_tax: true, gst_rate: 0, discount_percent: 10 }],
      { type: "percent", value: 5 },
      intra,
    );
    expect(b.line_discount_total).toBe("40.00");
    expect(b.bill_discount_amount).toBe("18.00");
    expect(b.grand_total).toBe("342.00");
    expect(discountPercent(b).toFixed(2)).toBe("14.50");
  });

  it("rounds to the rupee with a visible round-off", () => {
    const b = calcBill([{ unit_price: "10.50", quantity: 1, price_includes_tax: false, gst_rate: 18 }], null, { ...intra, roundToRupee: true });
    expect(b.tax_total).toBe("1.89");
    expect(b.grand_total).toBe("12.00");
    expect(b.round_off).toBe("-0.39");
  });

  it("fractional quantities (weighed goods)", () => {
    const b = calcBill([{ unit_price: "80", quantity: "1.255", price_includes_tax: true, gst_rate: 5 }], null, intra);
    expect(b.gross_total).toBe("100.40");
  });

  it("rejects invalid discounts and empty carts", () => {
    expect(() => calcBill([], null, intra)).toThrow(BillError);
    expect(() =>
      calcBill([{ unit_price: "10", quantity: 1, price_includes_tax: true, gst_rate: 0, discount_amount: "11" }], null, intra),
    ).toThrow(/exceeds/);
    expect(() =>
      calcBill([{ unit_price: "10", quantity: 1, price_includes_tax: true, gst_rate: 0 }], { type: "amount", value: "10.01" }, intra),
    ).toThrow(/exceeds/);
    expect(() =>
      calcBill([{ unit_price: "10", quantity: 0, price_includes_tax: true, gst_rate: 0 }], null, intra),
    ).toThrow(/invalid/);
  });

  it("never uses floating point: 0.1 + 0.2 style values stay exact", () => {
    const b = calcBill(
      [
        { unit_price: "0.10", quantity: 1, price_includes_tax: true, gst_rate: 0 },
        { unit_price: "0.20", quantity: 1, price_includes_tax: true, gst_rate: 0 },
      ],
      null,
      intra,
    );
    expect(b.grand_total).toBe("0.30");
  });
});

describe("helpers", () => {
  it("place of supply", () => {
    expect(isInterState("27", "27", true)).toBe(false);
    expect(isInterState("27", "29", true)).toBe(true);
    expect(isInterState("27", "29", false)).toBe(false);
  });
  it("formats INR with Indian grouping", () => {
    expect(formatINR("123456.5")).toBe("₹1,23,456.50");
  });
  it("business-day ranges are in IST", () => {
    const now = new Date("2026-12-09T20:00:00Z"); // 10 Dec 01:30 IST
    expect(ymdString(now)).toBe("2026-12-10");
    const r = resolveRange("today", now);
    expect(r.from.toISOString()).toBe("2026-12-09T18:30:00.000Z");
    expect(r.to.toISOString()).toBe("2026-12-10T18:30:00.000Z");
    const pm = resolveRange("previous_month", now);
    expect(pm.from.toISOString()).toBe("2026-10-31T18:30:00.000Z");
    expect(pm.to.toISOString()).toBe("2026-11-30T18:30:00.000Z");
  });
});
