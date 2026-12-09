import { describe, expect, it } from "vitest";
import { amountInWords, numberToIndianWords, taxSummary, type SaleDoc } from "./invoice";

describe("numberToIndianWords", () => {
  it.each([
    [0, "Zero"], [7, "Seven"], [19, "Nineteen"], [20, "Twenty"], [99, "Ninety Nine"], [100, "One Hundred"],
    [101, "One Hundred One"], [1000, "One Thousand"], [1234, "One Thousand Two Hundred Thirty Four"],
    [100000, "One Lakh"], [2350000, "Twenty Three Lakh Fifty Thousand"], [10000000, "One Crore"],
    [123456789, "Twelve Crore Thirty Four Lakh Fifty Six Thousand Seven Hundred Eighty Nine"],
  ])("%i", (n, words) => expect(numberToIndianWords(n)).toBe(words));
});

describe("amountInWords", () => {
  it("rupees and paise", () => {
    expect(amountInWords("1234.50")).toBe("Rupees One Thousand Two Hundred Thirty Four and Fifty Paise Only");
    expect(amountInWords(23000)).toBe("Rupees Twenty Three Thousand Only");
    expect(amountInWords("0.05")).toBe("Rupees Zero and Five Paise Only");
  });
});

describe("taxSummary", () => {
  it("groups by HSN and rate and sums exactly", () => {
    const item = (hsn: string | null, rate: number, taxable: number, c: number, sg: number) => ({
      line_no: 1, sku: "x", product_name: "x", hsn_sac: hsn, unit: "pcs", quantity: 1, unit_price: 0, price_includes_tax: false,
      gst_rate: rate, gross_amount: 0, line_discount: 0, bill_discount_share: 0, taxable_value: taxable, cgst_amount: c, sgst_amount: sg,
      igst_amount: 0, tax_amount: c + sg, line_total: taxable + c + sg, returned_qty: 0,
    });
    const doc = { items: [item("1001", 5, 100.1, 2.5, 2.5), item("1001", 5, 0.2, 0.01, 0.01), item("2002", 18, 50, 4.5, 4.5), item(null, 0, 10, 0, 0)] } as unknown as SaleDoc;
    expect(taxSummary(doc)).toEqual([
      { hsn: "1001", rate: "5", taxable: "100.30", cgst: "2.51", sgst: "2.51", igst: "0.00", tax: "5.02" },
      { hsn: "2002", rate: "18", taxable: "50.00", cgst: "4.50", sgst: "4.50", igst: "0.00", tax: "9.00" },
      { hsn: "—", rate: "0", taxable: "10.00", cgst: "0.00", sgst: "0.00", igst: "0.00", tax: "0.00" },
    ]);
  });
});
