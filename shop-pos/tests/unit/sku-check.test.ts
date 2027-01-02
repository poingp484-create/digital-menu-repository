import { describe, expect, it } from 'vitest';
import { checkSkus } from '../../src/shared/skuCheck';

const list = (...skus: string[]) => skus.map((sku, i) => ({ id: i + 1, sku, name: `Item ${i + 1}x` }));
const by = (r: ReturnType<typeof checkSkus>, sku: string) => r.issues.get(r.sorted.find((x) => x.sku === sku)!.id) ?? [];

describe('SKU code check', () => {
  it('sorts by number, not by letters', () => {
    expect(checkSkus(list('10', '2', '1', '100')).sorted.map((x) => x.sku)).toEqual(['1', '2', '10', '100']);
  });
  it('a clean list has no problems', () => {
    const r = checkSkus(list('1', '2', '3', '4'));
    expect([r.issues.size, r.fixes.length, r.missing, r.next]).toEqual([0, 0, 0, '5']);
  });
  it('finds look-alikes and does not offer a fix that would clash', () => {
    const r = checkSkus(list('P001', 'P002', 'P003', 'P004', 'P-3'));
    expect(r.lookAlikes.map((g) => g.map((x) => x.sku).sort())).toEqual([['P-3', 'P003']]);
    expect(r.fixes).toEqual([]);
  });
  it('offers fixes for codes written differently', () => {
    const r = checkSkus(list('P001', 'P002', 'P003', 'p4', 'P-005', 'P6'));
    expect(r.fixes.map((f) => [f.item.sku, f.to]).sort()).toEqual([['P-005', 'P005'], ['P6', 'P006'], ['p4', 'P004']]);
  });
  it('removes stray leading zeros when the list has none', () => {
    const r = checkSkus(list('1', '2', '3', '04', '5', '6'));
    expect(r.fixes.map((f) => [f.item.sku, f.to])).toEqual([['04', '4']]);
  });
  it('codes that outgrew the padding are fine', () => {
    const r = checkSkus(list('01', '02', '03', '04', '98', '99', '100'));
    expect(by(r, '100')).toEqual([]);
    expect(r.next).toBe('101');
  });
  it('reports gaps and a number far above the rest', () => {
    const r = checkSkus(list('1', '2', '3', '6', '7', '8', '9', '10', '11', '1450'));
    expect(r.gaps).toEqual([[4, 5]]);
    expect(by(r, '1450')[0]).toContain('far above');
    expect(r.next).toBe('12');
  });
  it('reports the same product entered twice, and a foreign code', () => {
    const r = checkSkus([...list('1', '2', '3', '4'), { id: 9, sku: 'XYZ', name: 'item 1X' }]);
    expect(r.sameName).toHaveLength(1);
    expect(by(r, 'XYZ').join()).toContain('usual pattern');
  });
  it('never suggests a code of a deleted product', () => {
    expect(checkSkus(list('1', '2'), ['3']).next).toBe('4');
    expect(checkSkus([]).next).toBe('P00001');
  });
});
