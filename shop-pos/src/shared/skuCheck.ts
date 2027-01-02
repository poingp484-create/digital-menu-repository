// Looks through the SKU codes for gaps, look-alikes and codes that do not fit the shop's own pattern.

export interface SkuItem { id: number; sku: string; name: string }
export interface SkuReport<T extends SkuItem = SkuItem> {
  /** All items in code order (2 before 10). */
  sorted: T[];
  /** Problems per product id, in plain words. */
  issues: Map<number, string[]>;
  lookAlikes: T[][];
  sameName: T[][];
  /** Codes that can safely be rewritten in the usual pattern. */
  fixes: { item: T; to: string }[];
  /** Unused numbers between the first and the last code of the main series. */
  gaps: [number, number][];
  missing: number;
  pattern: { prefix: string; width: number } | null;
  next: string;
}

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
export const compareSku = (a: string, b: string): number => collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);

/** "p-007 " and "P7" have the same key. */
const key = (sku: string) => sku.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/\d+/g, (d) => d.replace(/^0+(?=\d)/, ''));
const split = (sku: string) => {
  const m = sku.match(/^(.*?)(\d{1,9})$/);
  return m ? { prefix: m[1], digits: m[2], n: Number(m[2]) } : null;
};
const mostCommon = <K,>(xs: K[]): { value: K; n: number } | null => {
  const c = new Map<K, number>();
  for (const x of xs) c.set(x, (c.get(x) ?? 0) + 1);
  let best: { value: K; n: number } | null = null;
  for (const [value, n] of c) if (!best || n > best.n) best = { value, n };
  return best;
};

export function checkSkus<T extends SkuItem>(items: T[], reserved: string[] = []): SkuReport<T> {
  const sorted = [...items].sort((a, b) => compareSku(a.sku, b.sku));
  const issues = new Map<number, string[]>();
  const note = (i: T, s: string) => issues.set(i.id, [...(issues.get(i.id) ?? []), s]);
  const groups = (k: (i: T) => string) => {
    const m = new Map<string, T[]>();
    for (const i of sorted) { const v = k(i); if (v) m.set(v, [...(m.get(v) ?? []), i]); }
    return [...m.values()].filter((g) => g.length > 1);
  };

  const lookAlikes = groups((i) => key(i.sku));
  for (const g of lookAlikes) for (const i of g) note(i, `looks the same as ${g.filter((x) => x !== i).map((x) => x.sku).join(', ')}`);
  const sameName = groups((i) => i.name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim());
  for (const g of sameName) for (const i of g) note(i, `same product name as ${g.filter((x) => x !== i).map((x) => x.sku).join(', ')}`);

  // The shop's usual pattern: most codes share one prefix, and often one length with leading zeros (P00012).
  const parts = sorted.map((i) => ({ i, p: split(i.sku) }));
  const top = mostCommon(parts.flatMap((x) => (x.p ? [x.p.prefix] : [])));
  const main = top ? parts.filter((x) => x.p?.prefix === top.value) : [];
  const width = mostCommon(main.map((x) => x.p!.digits.length));
  const padded = !!width && width.n >= main.length * 0.6 && main.some((x) => x.p!.digits.length === width.value && x.p!.digits.startsWith('0'));
  const pattern = top ? { prefix: top.value, width: padded ? width!.value : 0 } : null;
  const write = (n: number) => pattern!.prefix + String(n).padStart(pattern!.width, '0');

  const fixes: SkuReport<T>['fixes'] = [];
  const clear = !!pattern && main.length >= 3 && main.length >= items.length * 0.6;
  if (clear) {
    const taken = new Set([...items.map((i) => i.sku), ...reserved].map((s) => s.toLowerCase()));
    for (const { i } of parts) {
      const clean = split(i.sku.replace(/[^A-Za-z0-9]/g, ''));
      const samePrefix = clean && clean.prefix.toUpperCase() === pattern.prefix.toUpperCase().replace(/[^A-Z0-9]/g, '');
      const to = samePrefix ? write(clean.n) : null;
      if (to === i.sku) continue;
      const long = padded && main.some((x) => x.i === i) && split(i.sku)!.digits.replace(/^0+/, '').length > pattern.width;
      if (long) continue;
      if (to && !(main.some((x) => x.i === i) && !padded && !/^0/.test(split(i.sku)!.digits))) {
        note(i, `others are written like ${write(clean!.n)}`);
        const free = to.toLowerCase() === i.sku.toLowerCase() || !taken.has(to.toLowerCase());
        if (free) { fixes.push({ item: i, to }); taken.add(to.toLowerCase()); }
      } else if (!to) note(i, `does not follow the usual pattern (${write(main[0].p!.n)})`);
    }
  }

  // Numbers far away from all the others are usually typing mistakes (1450 in a list that ends at 145).
  // Codes that only need rewriting count as present, so their number is not reported as skipped.
  const nums = [...new Set([...main.map((x) => x.p!.n), ...fixes.map((f) => split(f.to)!.n)])].sort((a, b) => a - b);
  let last = nums.length - 1;
  while (last > 3 && nums[last] > nums[Math.floor(last * 0.9)] * 3 + 20) last--;
  for (const x of main) if (x.p!.n > (nums[last] ?? 0)) note(x.i, `number is far above the others (they end at ${nums[last]})`);

  const gaps: [number, number][] = [];
  let missing = 0;
  for (let k = 1; k <= last; k++) if (nums[k] - nums[k - 1] > 1) { gaps.push([nums[k - 1] + 1, nums[k] - 1]); missing += nums[k] - nums[k - 1] - 1; }

  const used = new Set([...items.map((i) => i.sku), ...reserved].map((s) => s.toLowerCase()));
  let next: string;
  let n = nums.length ? nums[last] : 0;
  do { n++; next = pattern ? write(n) : 'P' + String(n).padStart(5, '0'); } while (used.has(next.toLowerCase()));
  return { sorted, issues, lookAlikes, sameName, fixes, gaps, missing, pattern, next };
}
