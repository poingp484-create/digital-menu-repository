import { describe, expect, it } from 'vitest';
import { calcBill, spreadBillDiscount, type LineInput } from '../../src/shared/billing';
import { parseDelimited, readStockSheet } from '../../src/shared/stockImport';
import { readXlsx } from '../../src/server/xlsxRead';
import { toXlsx, zip } from '../../src/server/exporters';

const L = (name: string, unitPrice: number, qty = 1000, taxRateBp = 0, priceIncludesTax = true, discount = 0): LineInput => ({ name, unitPrice, qtyMilli: qty, discount, taxRateBp, priceIncludesTax });
const opts = { interstate: false, roundToRupee: false };

describe('discount on the whole bill', () => {
  it('quick bill ₹1,550 with ₹50 off → customer pays ₹1,500', () => {
    const b = calcBill(spreadBillDiscount([L('Sale', 155000)], 5000, false), opts);
    expect(b.total).toBe(150000);
    expect(b.discountTotal).toBe(5000);
    expect(b.subtotal).toBe(155000);
  });
  it('is spread in proportion over the lines and reduces the total by exactly the amount (GST-inclusive prices)', () => {
    const lines = [L('A', 100000, 1000, 500), L('B', 30000, 2000, 1800), L('C', 3333, 3000)];
    const before = calcBill(lines, opts).total;
    const after = calcBill(spreadBillDiscount(lines, 12345, false), opts);
    expect(before - after.total).toBe(12345);
    const spread = spreadBillDiscount(lines, 12345, false);
    expect(spread.reduce((a, l) => a + l.discount, 0)).toBe(12345);
    // biggest line takes the biggest share
    expect(spread[0].discount).toBeGreaterThan(spread[1].discount);
    // GST is recalculated on the reduced value
    expect(after.cgst + after.sgst).toBeLessThan(calcBill(lines, opts).cgst + calcBill(lines, opts).sgst);
  });
  it('for prices before GST, the customer total still drops by the amount (within 1 paisa per line)', () => {
    const lines = [L('A', 100000, 1000, 1800, false), L('B', 50000, 1000, 1200, false)];
    const before = calcBill(lines, opts).total;
    const after = calcBill(spreadBillDiscount(lines, 10000, false), opts).total;
    expect(Math.abs(before - after - 10000)).toBeLessThanOrEqual(2);
  });
  it('10% as computed by the screen', () => {
    const lines = [L('A', 52500, 2000), L('B', 4500, 1500)];
    const before = calcBill(lines, opts).total; // 105000 + 6750
    const pct = Math.round(before * 10 / 100);
    expect(calcBill(spreadBillDiscount(lines, pct, false), opts).total).toBe(before - pct);
  });
  it('keeps existing line discounts and refuses a discount as large as the bill', () => {
    expect(spreadBillDiscount([L('A', 10000, 1000, 0, true, 1000)], 1000, false)[0].discount).toBe(2000);
    expect(() => spreadBillDiscount([L('A', 10000)], 10000, false)).toThrow(/less than the bill/);
    expect(() => spreadBillDiscount([L('A', 10000)], -1, false)).toThrow();
    expect(spreadBillDiscount([L('A', 10000)], 0, false)[0].discount).toBe(0);
  });
});

describe('reading a stock sheet', () => {
  it('pasted from Excel (tabs), with familiar column names and a title row above', () => {
    const text = 'My shop stock\n\nItem\tMRP\tQty\tGST %\tHSN\tCost\tNotes\nRice 5kg\t525\t12\t5%\t1006\t450\tbest seller\nSugar loose\t₹45.50\t25.5\t0.18\t\t39\t\n';
    const s = readStockSheet(parseDelimited(text));
    expect(s.error).toBeUndefined();
    expect(s.ignoredHeadings).toEqual(['Notes']);
    expect(s.rows).toHaveLength(2);
    expect(s.rows[0]).toMatchObject({ name: 'Rice 5kg', sellingPrice: 52500, stockMilli: 12000, taxRateBp: 500, hsn: '1006', purchasePrice: 45000, errors: [] });
    expect(s.rows[1]).toMatchObject({ sellingPrice: 4550, stockMilli: 25500, taxRateBp: 1800, errors: [] });
  });
  it('CSV with quotes and commas inside names; semicolon CSV', () => {
    const s = readStockSheet(parseDelimited('Product name,Selling price,Stock\n"Biscuits, Marie 200g","1,250.00",4\n'));
    expect(s.rows[0]).toMatchObject({ name: 'Biscuits, Marie 200g', sellingPrice: 125000, stockMilli: 4000 });
    const s2 = readStockSheet(parseDelimited('Name;Price;Stock\nTea;120;3\n'));
    expect(s2.rows[0]).toMatchObject({ name: 'Tea', sellingPrice: 12000, stockMilli: 3000 });
  });
  it('explains problems per row', () => {
    const s = readStockSheet(parseDelimited('Product name,Selling price,Stock,GST,Price includes GST\n,10,1,,\nOil,abc,-2,150,maybe\nSoap,40,,,\n'));
    expect(s.rows[0].errors).toContain('Product name is empty');
    expect(s.rows[1].errors.join(' ')).toMatch(/Selling price "abc"/);
    expect(s.rows[1].errors.join(' ')).toMatch(/Stock "-2"/);
    expect(s.rows[1].errors.join(' ')).toMatch(/GST "150"/);
    expect(s.rows[1].errors.join(' ')).toMatch(/Yes or No/);
    expect(s.rows[2].errors).toEqual([]);
    expect(s.rows[2].stockMilli).toBeNull();
  });
  it('needs a name column; price and stock columns are optional (a plain product list works)', () => {
    const list = readStockSheet(parseDelimited('SKU,Product name,Cost price,Selling price,Stock\n01,Paper plate,,,\n02,"7"" plain bagasse",,,\n'));
    expect(list.error).toBeUndefined();
    expect(list.rows).toMatchObject([{ sku: '01', name: 'Paper plate', sellingPrice: null, purchasePrice: null, stockMilli: null, errors: [] }, { sku: '02', name: '7" plain bagasse', errors: [] }]);
    expect(readStockSheet(parseDelimited('SKU,Product name\nA1,Tea\n')).rows[0]).toMatchObject({ sku: 'A1', name: 'Tea', errors: [] });
    expect(readStockSheet(parseDelimited('SKU,Price\nA,1\n')).error).toMatch(/Product name/);
    expect(readStockSheet(parseDelimited('hello\nworld\n')).error).toMatch(/heading row/);
  });
});

describe('reading Excel files', () => {
  it('reads a workbook with shared strings, numbers and blank cells', () => {
    const sst = '<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>Product name</t></si><si><t>Stock</t></si><si><r><t>Dal </t></r><r><t>&amp; Rice</t></r></si><si><t>Price</t></si></sst>';
    const sheet = '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
      + '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>3</v></c><c r="D1" t="s"><v>1</v></c></row>'
      + '<row r="3"><c r="A3" t="s"><v>2</v></c><c r="B3"><v>52.500000000000007</v></c><c r="D3"><v>7</v></c></row></sheetData></worksheet>';
    const wb = '<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Stock" sheetId="1" r:id="rId1"/></sheets></workbook>';
    const rels = '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/></Relationships>';
    const file = zip([
      { name: 'xl/workbook.xml', data: Buffer.from(wb) }, { name: 'xl/_rels/workbook.xml.rels', data: Buffer.from(rels) },
      { name: 'xl/sharedStrings.xml', data: Buffer.from(sst) }, { name: 'xl/worksheets/sheet1.xml', data: Buffer.from(sheet) },
    ]);
    const rows = readXlsx(file);
    expect(rows[0]).toEqual(['Product name', 'Price', '', 'Stock']);
    expect(rows[1]).toEqual([]);
    expect(rows[2]).toEqual(['Dal & Rice', '52.5', '', '7']);
    const s = readStockSheet(rows);
    expect(s.rows[0]).toMatchObject({ name: 'Dal & Rice', sellingPrice: 5250, stockMilli: 7000 });
  });
  it('reads the Excel files ShopPOS itself writes (the template)', () => {
    const x = toXlsx({ title: 'T', subtitle: 'S', columns: [{ key: 'n', label: 'Product name' }, { key: 'p', label: 'Selling price', type: 'money' }, { key: 's', label: 'Stock', type: 'number' }], rows: [{ n: 'Ghee 1L', p: 65000, s: 6 }], summary: [] });
    const s = readStockSheet(readXlsx(x));
    expect(s.error).toBeUndefined();
    expect(s.rows[0]).toMatchObject({ name: 'Ghee 1L', sellingPrice: 65000, stockMilli: 6000 });
  });
  it('refuses files that are not .xlsx', () => {
    expect(() => readXlsx(Buffer.from('not a zip file at all, just text'.repeat(3)))).toThrow(/not an Excel/);
  });
});
