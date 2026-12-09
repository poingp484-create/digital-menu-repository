import { dec, toFixed2, stateName } from "@pos-suite/shared";

/** Shape returned by the sale_document() database function. */
export interface SaleDoc {
  sale: {
    id: string; invoice_number: string; document_type: "tax_invoice" | "bill_of_supply"; status: string;
    customer_name: string; customer_phone: string; customer_gstin: string | null; place_of_supply: string; is_inter_state: boolean;
    gross_total: number; line_discount_total: number; bill_discount_amount: number; discount_total: number;
    taxable_total: number; cgst_total: number; sgst_total: number; igst_total: number; tax_total: number;
    round_off: number; grand_total: number; amount_paid: number; change_given: number; refunded_total: number;
    notes: string; source: string; sold_at: string; created_at: string;
  };
  items: {
    id: string; line_no: number; sku: string; product_name: string; hsn_sac: string | null; unit: string; quantity: number; unit_price: number;
    price_includes_tax: boolean; gst_rate: number; gross_amount: number; line_discount: number; bill_discount_share: number;
    taxable_value: number; cgst_amount: number; sgst_amount: number; igst_amount: number; tax_amount: number; line_total: number; returned_qty: number;
  }[];
  payments: { method_code: string; method_name?: string; method_kind: string; amount: number; tendered: number | null; change_given: number; reference: string }[];
  business: {
    legal_name: string; display_name: string; address_line1: string; address_line2: string; city: string; state: string; state_code: string;
    postal_code: string; phone: string; email: string; gst_registered: boolean; gstin: string | null; invoice_footer: string; timezone?: string;
  };
  cashier: { id: string; full_name: string; employee_code: string } | null;
}

export interface TaxSummaryRow { hsn: string; rate: string; taxable: string; cgst: string; sgst: string; igst: string; tax: string }

/** HSN/SAC + rate wise tax summary, as printed on GST invoices. */
export function taxSummary(doc: SaleDoc): TaxSummaryRow[] {
  const map = new Map<string, { hsn: string; rate: string; taxable: ReturnType<typeof dec>; cgst: ReturnType<typeof dec>; sgst: ReturnType<typeof dec>; igst: ReturnType<typeof dec> }>();
  for (const i of doc.items) {
    const hsn = i.hsn_sac || "—";
    const rate = dec(i.gst_rate).toString();
    const k = `${hsn}|${rate}`;
    const cur = map.get(k) ?? { hsn, rate, taxable: dec(0), cgst: dec(0), sgst: dec(0), igst: dec(0) };
    cur.taxable = cur.taxable.plus(i.taxable_value);
    cur.cgst = cur.cgst.plus(i.cgst_amount);
    cur.sgst = cur.sgst.plus(i.sgst_amount);
    cur.igst = cur.igst.plus(i.igst_amount);
    map.set(k, cur);
  }
  return [...map.values()].map((r) => ({
    hsn: r.hsn, rate: r.rate,
    taxable: toFixed2(r.taxable), cgst: toFixed2(r.cgst), sgst: toFixed2(r.sgst), igst: toFixed2(r.igst),
    tax: toFixed2(r.cgst.plus(r.sgst).plus(r.igst)),
  }));
}

export function documentTitle(doc: SaleDoc): string {
  return doc.sale.document_type === "tax_invoice" ? "Tax Invoice" : "Bill of Supply";
}

export function businessAddress(b: SaleDoc["business"]): string[] {
  return [
    b.address_line1, b.address_line2,
    [b.city, b.state, b.postal_code].filter(Boolean).join(", "),
    [b.phone && `Ph: ${b.phone}`, b.email].filter(Boolean).join("  "),
  ].filter((l) => l && l.trim());
}

export function placeOfSupplyLabel(code: string): string {
  const n = stateName(code);
  return n && n !== code ? `${code} - ${n}` : code;
}

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen",
  "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function twoDigits(n: number): string {
  if (n < 20) return ONES[n]!;
  return `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ""}`;
}
function threeDigits(n: number): string {
  const h = Math.floor(n / 100);
  const r = n % 100;
  return [h ? `${ONES[h]} Hundred` : "", r ? twoDigits(r) : ""].filter(Boolean).join(" ");
}

/** Whole number in words using the Indian system (thousand, lakh, crore). */
export function numberToIndianWords(n: number): string {
  if (!Number.isInteger(n) || n < 0) throw new Error("non-negative integer expected");
  if (n === 0) return "Zero";
  const parts: string[] = [];
  const crore = Math.floor(n / 10_000_000);
  n %= 10_000_000;
  const lakh = Math.floor(n / 100_000);
  n %= 100_000;
  const thousand = Math.floor(n / 1000);
  n %= 1000;
  if (crore) parts.push(`${numberToIndianWords(crore)} Crore`);
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
  if (n) parts.push(threeDigits(n));
  return parts.join(" ");
}

/** "Rupees One Thousand Two Hundred Thirty Four and Fifty Paise Only" */
export function amountInWords(amount: number | string): string {
  const v = dec(amount).toDecimalPlaces(2);
  const rupees = v.floor().toNumber();
  const paise = v.minus(v.floor()).times(100).round().toNumber();
  return `Rupees ${numberToIndianWords(rupees)}${paise ? ` and ${twoDigits(paise)} Paise` : ""} Only`;
}
