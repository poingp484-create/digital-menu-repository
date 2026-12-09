import { D, dec, r0, r2, type Dec, type MoneyInput } from "./money";

/**
 * Bill calculation. This is a line-by-line mirror of public.calc_bill() in
 * supabase/migrations/20261209000300_sales.sql. The database result is
 * authoritative; this runs in the browser for the live preview and offline
 * receipts. tests/parity.test.ts checks both give identical results.
 */
export interface BillLineInput {
  unit_price: MoneyInput;
  quantity: MoneyInput;
  price_includes_tax: boolean;
  gst_rate: MoneyInput;
  discount_amount?: MoneyInput | null;
  discount_percent?: MoneyInput | null;
}

export interface BillDiscount {
  type: "amount" | "percent";
  value: MoneyInput;
}

export interface BillOptions {
  interState: boolean;
  taxEnabled: boolean;
  roundToRupee: boolean;
}

export interface BillLineResult {
  gross_amount: string;
  line_discount: string;
  bill_discount_share: string;
  taxable_value: string;
  gst_rate: string;
  cgst_amount: string;
  sgst_amount: string;
  igst_amount: string;
  tax_amount: string;
  line_total: string;
}

export interface BillResult {
  lines: BillLineResult[];
  gross_total: string;
  line_discount_total: string;
  bill_discount_amount: string;
  discount_total: string;
  taxable_total: string;
  cgst_total: string;
  sgst_total: string;
  igst_total: string;
  tax_total: string;
  round_off: string;
  grand_total: string;
}

export class BillError extends Error {
  constructor(
    public code: "EMPTY_CART" | "INVALID_LINE" | "INVALID_DISCOUNT",
    message: string,
  ) {
    super(message);
    this.name = "BillError";
  }
}

const s2 = (v: Dec) => v.toFixed(2);

export function calcBill(lines: BillLineInput[], billDiscount: BillDiscount | null, opts: BillOptions): BillResult {
  const n = lines.length;
  if (n === 0) throw new BillError("EMPTY_CART", "A bill needs at least one item.");

  const gross: Dec[] = [];
  const ldisc: Dec[] = [];
  const net: Dec[] = [];
  let sumNet = new D(0);
  let maxIdx = 0;

  lines.forEach((l, i) => {
    const price = dec(l.unit_price);
    const qty = dec(l.quantity);
    if (price.isNegative() || qty.lte(0)) {
      throw new BillError("INVALID_LINE", `Line ${i + 1} has an invalid price or quantity.`);
    }
    gross[i] = r2(price.times(qty));
    const pct = l.discount_percent === null || l.discount_percent === undefined || l.discount_percent === "" ? null : dec(l.discount_percent);
    const amt = dec(l.discount_amount ?? 0);
    if (pct !== null && !pct.isZero()) {
      if (pct.isNegative() || pct.gt(100)) throw new BillError("INVALID_DISCOUNT", `Line ${i + 1} discount % must be 0–100.`);
      ldisc[i] = r2(gross[i]!.times(pct).div(100));
    } else {
      if (amt.isNegative() || !amt.eq(r2(amt))) throw new BillError("INVALID_DISCOUNT", `Line ${i + 1} discount is invalid.`);
      ldisc[i] = amt;
    }
    if (ldisc[i]!.gt(gross[i]!)) throw new BillError("INVALID_DISCOUNT", `Line ${i + 1} discount exceeds the line amount.`);
    net[i] = gross[i]!.minus(ldisc[i]!);
    sumNet = sumNet.plus(net[i]!);
    if (net[i]!.gt(net[maxIdx]!)) maxIdx = i;
  });

  let bd = new D(0);
  if (billDiscount && !dec(billDiscount.value).isZero()) {
    const v = dec(billDiscount.value);
    if (v.isNegative()) throw new BillError("INVALID_DISCOUNT", "Bill discount cannot be negative.");
    if (billDiscount.type === "percent") {
      if (v.gt(100)) throw new BillError("INVALID_DISCOUNT", "Bill discount % must be 0–100.");
      bd = r2(sumNet.times(v).div(100));
    } else if (billDiscount.type === "amount") {
      if (!v.eq(r2(v))) throw new BillError("INVALID_DISCOUNT", "Bill discount has more than 2 decimals.");
      bd = v;
    } else {
      throw new BillError("INVALID_DISCOUNT", "Bill discount type must be amount or percent.");
    }
  }
  if (bd.gt(sumNet)) throw new BillError("INVALID_DISCOUNT", "Bill discount exceeds the bill amount.");

  const alloc: Dec[] = [];
  let allocSum = new D(0);
  for (let i = 0; i < n; i++) {
    alloc[i] = sumNet.gt(0) ? r2(bd.times(net[i]!).div(sumNet)) : new D(0);
    allocSum = allocSum.plus(alloc[i]!);
  }
  alloc[maxIdx] = alloc[maxIdx]!.plus(bd.minus(allocSum));

  let tGross = new D(0), tLdisc = new D(0), tTaxable = new D(0);
  let tC = new D(0), tS = new D(0), tI = new D(0), tRaw = new D(0);
  const out: BillLineResult[] = [];

  for (let i = 0; i < n; i++) {
    const l = lines[i]!;
    const rate = opts.taxEnabled ? dec(l.gst_rate ?? 0) : new D(0);
    const amount = net[i]!.minus(alloc[i]!);
    let taxable: Dec, tax: Dec;
    if (l.price_includes_tax ?? true) {
      taxable = r2(amount.times(100).div(rate.plus(100)));
      tax = amount.minus(taxable);
    } else {
      taxable = amount;
      tax = r2(amount.times(rate).div(100));
    }
    let c: Dec, s: Dec, g: Dec;
    if (opts.interState) {
      g = tax; c = new D(0); s = new D(0);
    } else {
      g = new D(0); c = r2(tax.div(2)); s = tax.minus(c);
    }
    out.push({
      gross_amount: s2(gross[i]!),
      line_discount: s2(ldisc[i]!),
      bill_discount_share: s2(alloc[i]!),
      taxable_value: s2(taxable),
      gst_rate: rate.toFixed(2),
      cgst_amount: s2(c),
      sgst_amount: s2(s),
      igst_amount: s2(g),
      tax_amount: s2(tax),
      line_total: s2(taxable.plus(tax)),
    });
    tGross = tGross.plus(gross[i]!);
    tLdisc = tLdisc.plus(ldisc[i]!);
    tTaxable = tTaxable.plus(taxable);
    tC = tC.plus(c); tS = tS.plus(s); tI = tI.plus(g);
    tRaw = tRaw.plus(taxable).plus(tax);
  }

  const grand = opts.roundToRupee ? r0(tRaw) : tRaw;
  return {
    lines: out,
    gross_total: s2(tGross),
    line_discount_total: s2(tLdisc),
    bill_discount_amount: s2(bd),
    discount_total: s2(tLdisc.plus(bd)),
    taxable_total: s2(tTaxable),
    cgst_total: s2(tC),
    sgst_total: s2(tS),
    igst_total: s2(tI),
    tax_total: s2(tC.plus(tS).plus(tI)),
    round_off: s2(grand.minus(tRaw)),
    grand_total: s2(grand),
  };
}

/** Discount as % of gross, same formula the server uses for the approval threshold. */
export function discountPercent(bill: BillResult): Dec {
  const gross = dec(bill.gross_total);
  return gross.gt(0) ? dec(bill.discount_total).times(100).div(gross) : new D(0);
}

/** Place of supply decides CGST+SGST (same state) vs IGST (other state). */
export function isInterState(businessStateCode: string, placeOfSupply: string | null | undefined, taxEnabled: boolean): boolean {
  return taxEnabled && !!placeOfSupply && placeOfSupply !== businessStateCode;
}

export const GSTIN_PATTERN = /^[0-9]{2}[A-Z0-9]{13}$/;
