// All money values in ShopPOS are integers in paise (1 rupee = 100 paise).
// Floating point is never used to store or add money.

export type Paise = number;

/** Parse a user-entered rupee string like "1,550.50" into paise. Returns null if invalid. */
export function parseRupees(input: string | number | null | undefined): Paise | null {
  if (input === null || input === undefined) return null;
  const s = String(input).replace(/[,\s₹]/g, '').replace(/^rs\.?/i, '');
  if (s === '') return null;
  if (!/^-?\d+(\.\d{0,2})?$/.test(s)) return null;
  const neg = s.startsWith('-');
  const [whole, frac = ''] = s.replace('-', '').split('.');
  const p = Number(whole) * 100 + Number((frac + '00').slice(0, 2));
  if (!Number.isSafeInteger(p)) return null;
  return neg ? -p : p;
}

/** Format paise as "₹1,550.00" (Indian digit grouping). */
export function formatINR(paise: Paise, opts: { symbol?: string; decimals?: boolean } = {}): string {
  const symbol = opts.symbol ?? '₹';
  const neg = paise < 0;
  const abs = Math.abs(Math.round(paise));
  const rupees = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  const body = groupIndian(String(rupees)) + (opts.decimals === false ? '' : '.' + frac);
  return (neg ? '-' : '') + symbol + body;
}

/** Plain number formatting without the currency symbol, e.g. "1,550.00". */
export function formatAmount(paise: Paise): string {
  return formatINR(paise, { symbol: '' });
}

export function groupIndian(digits: string): string {
  if (digits.length <= 3) return digits;
  const last3 = digits.slice(-3);
  let rest = digits.slice(0, -3);
  const parts: string[] = [];
  while (rest.length > 2) {
    parts.unshift(rest.slice(-2));
    rest = rest.slice(0, -2);
  }
  if (rest) parts.unshift(rest);
  return parts.join(',') + ',' + last3;
}

/** Round half away from zero to an integer. */
export function roundHalfUp(n: number): number {
  return n < 0 ? -Math.round(-n) : Math.round(n);
}

/** Quantities are stored in thousandths (milli-units) so 1.5 kg = 1500. */
export function parseQty(input: string | number): number | null {
  const s = String(input).trim();
  if (!/^\d+(\.\d{0,3})?$/.test(s)) return null;
  const [w, f = ''] = s.split('.');
  return Number(w) * 1000 + Number((f + '000').slice(0, 3));
}

export function formatQty(milli: number): string {
  const whole = Math.trunc(milli / 1000);
  const frac = Math.abs(milli % 1000);
  if (frac === 0) return String(whole);
  return `${milli < 0 && whole === 0 ? '-' : ''}${whole}.${String(frac).padStart(3, '0').replace(/0+$/, '')}`;
}

/** Tax rates are stored in basis points: 18% = 1800. */
export function formatRate(bp: number): string {
  return (bp / 100).toFixed(bp % 100 === 0 ? 0 : 2) + '%';
}
