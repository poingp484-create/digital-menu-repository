import Decimal from "decimal.js";

/**
 * All money arithmetic uses decimal.js — never JavaScript floating point.
 * ROUND_HALF_UP in decimal.js rounds half away from zero, which matches
 * PostgreSQL's round(numeric, n). Amounts travel as strings (as returned by
 * PostgREST for numeric columns) or as numbers parsed with Decimal.
 */
export const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
export type Dec = InstanceType<typeof D>;
export type MoneyInput = string | number | Dec;

export function dec(v: MoneyInput | null | undefined): Dec {
  if (v === null || v === undefined || v === "") return new D(0);
  return new D(v as Decimal.Value);
}

/** Round to paise (2 decimals), half away from zero. */
export function r2(v: MoneyInput): Dec {
  return dec(v).toDecimalPlaces(2, D.ROUND_HALF_UP);
}

/** Round to whole rupees, half away from zero. */
export function r0(v: MoneyInput): Dec {
  return dec(v).toDecimalPlaces(0, D.ROUND_HALF_UP);
}

/** Fixed 2-decimal string, e.g. "1234.50". */
export function toFixed2(v: MoneyInput): string {
  return r2(v).toFixed(2);
}

const inrFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** "₹1,23,456.50" — formatting only; the value is rounded to paise first. */
export function formatINR(v: MoneyInput | null | undefined): string {
  // Intl formats a JS number; the value is already exact to 2 dp here, and every
  // 2-dp value below 2^53 / 100 is represented exactly enough to format correctly.
  return inrFormatter.format(Number(r2(dec(v)).toFixed(2)));
}

const qtyFormatter = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 });
export function formatQty(v: MoneyInput | null | undefined): string {
  return qtyFormatter.format(Number(dec(v).toDecimalPlaces(3).toString()));
}

export function isValidMoney(v: string): boolean {
  return /^\d{1,12}(\.\d{1,2})?$/.test(v.trim());
}

export function isValidQuantity(v: string, allowFractional: boolean): boolean {
  return allowFractional ? /^\d{1,10}(\.\d{1,3})?$/.test(v.trim()) : /^\d{1,10}$/.test(v.trim());
}
