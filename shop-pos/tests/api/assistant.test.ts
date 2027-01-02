import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { key, posLogin, setupShop, startTestServer, OWNER, type Client } from '../helpers';
import type { Action, Reply } from '../../src/shared/assistant';

let srv: Awaited<ReturnType<typeof startTestServer>>;
let owner: Client;
const say = async (text: string, context: unknown = null): Promise<Reply> => {
  const r = await owner.call('POST', '/api/admin/assistant', { text, context });
  expect(r.status, text + JSON.stringify(r.data)).toBe(200);
  return r.data;
};
/** Does what the dashboard does when an action is carried out. */
const run = async (a: Pick<Action, 'steps'>, prev = '') => {
  for (const s of a.steps) {
    const body = Object.fromEntries(Object.entries(s.body).map(([k, v]) => [k, v === '$prev' ? Number(prev) : v]));
    const r = await owner.call(s.method, s.path.replace('$prev', prev), body);
    expect(r.status, JSON.stringify(r.data)).toBe(200);
    if (r.data.id !== undefined) prev = String(r.data.id);
  }
  return prev;
};
const all = async () => (await owner.call('GET', '/api/admin/products')).data as any[];
const product = async (name: string) => (await all()).find((p) => p.name === name);

beforeAll(async () => {
  srv = await startTestServer();
  owner = await setupShop(srv.url);
  for (const [sku, name, price, stock] of [['101', 'Red Shirt', 50000, 10], ['102', 'Red Shirt Large', 60000, 0], ['103', 'Water Bottle', 20000, 5], ['104', 'Sugar 1kg', 0, 0]] as const) {
    await owner.call('POST', '/api/admin/products', { sku, name, sellingPrice: price, openingStockMilli: stock * 1000 });
  }
});
afterAll(() => srv.close());

describe('adding products', () => {
  const cases: [string, Record<string, unknown>][] = [
    ['Add a new product Blue Pen price 10 cost 6 stock 100', { name: 'Blue Pen', selling_price: 1000, purchase_price: 600, stock_milli: 100000, sku: '105' }],
    ['hey jarvis, please add a new product called "Nike Air 2" to the inventory list, selling price is Rs. 2,499.50 and cost price 1800', { name: 'Nike Air 2', selling_price: 249950, purchase_price: 180000 }],
    ['can you add product Steel Glass with sku SG-9, price 80, 24 pcs in stock, category Kitchen', { name: 'Steel Glass', sku: 'SG-9', selling_price: 8000, stock_milli: 24000, category: 'Kitchen' }],
    ['add Ball Pen 500 for 15 rupees', { name: 'Ball Pen 500', selling_price: 1500 }],
    ['create item Basmati Rice 5kg, mrp 450, gst 5%, quantity 12, category kitchen', { name: 'Basmati Rice 5kg', selling_price: 45000, tax_rate_bp: 500, stock_milli: 12000, category: 'Kitchen' }],
  ];
  for (const [text, want] of cases) {
    it(text, async () => {
      const r = await say(text);
      expect(r.run, JSON.stringify(r)).toBeTruthy();
      await run(r.run!);
      expect(await product(String(want.name))).toMatchObject(want);
    });
  }
  it('asks for what is missing, one thing at a time', async () => {
    const a = await say('add a new product');
    expect(a.text).toContain('called');
    const b = await say('Green Tea', a.context);
    expect(b.text).toContain('selling price of Green Tea');
    const c = await say('120', b.context);
    expect(c.run).toBeTruthy();
    const id = await run(c.run!);
    expect(await product('Green Tea')).toMatchObject({ selling_price: 12000 });
    await run(c.run!.undo!, id);
    expect(await product('Green Tea')).toBeUndefined();
  });
  it('asks before guessing, before a second product with the same name, and when a code is taken', async () => {
    expect((await say('add product Mug at 90')).run).toBeUndefined();
    expect((await say('add product red shirt price 400')).actions?.[0].label).toBe('Add another one');
    const r = await say('add product Cap price 99 sku 101');
    expect(r.text).toContain('already belongs to Red Shirt');
    expect((await say(r.choices![0].text, r.choices![0].context)).run).toBeTruthy();
  });
  it('a question can be cancelled or left for another command', async () => {
    const a = await say('add product Lamp');
    expect((await say('cancel', a.context)).text).toContain('nothing was changed');
    expect((await say('sales today', a.context)).text).toContain('No sales');
  });
});

describe('changing products', () => {
  const confirm = async (text: string, context?: unknown) => { const r = await say(text, context); expect(r.run).toBeUndefined(); expect(r.actions, JSON.stringify(r)).toHaveLength(1); await run(r.actions![0]); return r.actions![0]; };
  it('price, cost, stock, name and code, each after a confirmation', async () => {
    const before = await product('Water Bottle');
    await confirm('change price of water bottle to 220');
    await confirm('set the cost price of water bottle to 150');
    await confirm('add 20 to stock of water bottle');
    await confirm('remove 5 from water bottle');
    expect(await product('Water Bottle')).toMatchObject({ selling_price: 22000, purchase_price: 15000, stock_milli: before.stock_milli + 15000, category_id: before.category_id });
    await confirm('set water bottle stock to 7');
    await confirm('rename water bottle to Flask 1L');
    const undo = await confirm('change sku of flask 1l to 203');
    expect(await product('Flask 1L')).toMatchObject({ sku: '203', stock_milli: 7000 });
    await run(undo.undo!);
    expect(await product('Flask 1L')).toMatchObject({ sku: '103' });
  });
  it('asks which product when several match; the exact name wins', async () => {
    const r = await say('change price of shirt to 700');
    expect(r.choices).toHaveLength(2);
    await run((await say(r.choices![1].text, r.choices![1].context)).actions![0]);
    expect((await all()).filter((p) => p.selling_price === 70000)).toHaveLength(1);
    expect((await say('price of red shirt')).text).toContain('SKU 101');
  });
  it('asks for a missing value', async () => {
    const r = await say('change price of sugar');
    await confirm('45', r.context);
    expect(await product('Sugar 1kg')).toMatchObject({ selling_price: 4500 });
  });
  it('swaps two codes at once', async () => {
    const r = await say('change sku of red shirt to 102');
    expect(r.text).toContain('swap');
    await run(r.actions![0]);
    expect([(await product('Red Shirt')).sku, (await product('Red Shirt Large')).sku]).toEqual(['102', '101']);
  });
  it('delete and undo; unknown products change nothing', async () => {
    const a = await confirm('delete product sugar');
    expect(await product('Sugar 1kg')).toBeUndefined();
    await run(a.undo!);
    expect(await product('Sugar 1kg')).toBeTruthy();
    expect((await say('delete unicorn horn')).actions).toBeUndefined();
  });
  it('finds a product in spite of a spelling mistake', async () => {
    expect((await say('price of suger')).text).toContain('Sugar 1kg');
  });
});

describe('everyday wording', () => {
  // wording → the button offered, or words in the answer
  const offers: [string, string][] = [
    ['flask 1l price to 12', 'Change to ₹12.00'], ['update stock of flask 1l 50', 'Change stock to 50'], ['stock of flask 1l is 40', 'Change stock to 40'],
    ['add 50 flask 1l', 'Change stock to 57'], ['add 5 more flask', 'Change stock to 12'], ['make a backup', 'Make backup'], ['remove flask 1l from inventory', 'Delete product'], ['add category Cups', 'Add category'],
  ];
  for (const [q, label] of offers) it(q, async () => { const r = await say(q); expect(r.actions?.[0].label, r.text).toBe(label); expect(r.run).toBeUndefined(); });
  const answers: [string, RegExp][] = [
    ['flask 1l stock', /In stock: 7/], ['how many flask 1l are left', /In stock: 7/], ['how much did i sell today', /No sales/], ['kitna sale hua', /No sales/], ['profit today', /cannot give the true profit/],
    ['cash in hand', /No cash drawer/], ['total credit', /Nobody owes/], ['pending bills', /Nobody owes/], ['udhaar list', /Nobody owes/], ['give Sita credit', /billing screen/], ['add stock', /For which product/],
    ['i want you to add a new product to the inventory list', /called/], ['add 3 zebra hats', /selling price/],
  ];
  for (const [q, want] of answers) it(q, async () => { const r = await say(q); expect(r.text).toMatch(want); expect(r.run).toBeUndefined(); });
  it('a new customer is a credit customer, not a product', async () => { expect((await say('new customer Sunil')).run!.done).toContain('credit customer Sunil'); });
});

describe('SKU check', () => {
  it('lists every code in order and corrects wrong ones after a confirmation', async () => {
    for (const p of await all()) await owner.call('POST', `/api/admin/products/${p.id}/delete`);
    for (const [sku, name] of [['A010', 'Ten'], ['A002', 'Two'], ['a-3', 'Three'], ['A001', 'One'], ['A4', 'Four'], ['A005', 'Five'], ['A006', 'Six'], ['A007', 'Seven'], ['A008', 'Seven']]) await owner.call('POST', '/api/admin/products', { sku, name, sellingPrice: 100 });
    for (const q of ['go through the sku codes and list all of them chronologically', 'Check my SKU codes', 'are there any wrong sku codes?']) expect((await say(q)).table, q).toBeTruthy();
    const r = await say('go through the SKU codes and list all chronologically');
    expect(r.table!.rows.map((x) => x.sku)).toEqual(['a-3', 'A001', 'A002', 'A4', 'A005', 'A006', 'A007', 'A008', 'A010']);
    expect(r.text).toContain('Seven (A007, A008)');
    expect(r.text).toContain('skipped: 9');
    await run(r.actions![0]);
    expect((await say('check sku codes')).table!.rows.map((x) => x.sku)).toEqual(['A001', 'A002', 'A003', 'A004', 'A005', 'A006', 'A007', 'A008', 'A010']);
    await run(r.actions![0].undo!);
    expect((await product('Four')).sku).toBe('A4');
  });
  it('changing several codes is all or nothing', async () => {
    const [a, b] = await all();
    const r = await owner.call('POST', '/api/admin/products/skus', { changes: [{ id: a.id, sku: 'NEW1' }, { id: b.id, sku: 'A010' }] });
    expect(r.status).toBe(409);
    expect((await all()).some((p) => p.sku === 'NEW1' || p.sku.startsWith('~'))).toBe(false);
  });
});

describe('money and credit questions', () => {
  it('records credit payments and lists who owes', async () => {
    const add = await say('add creditor Ramesh Kumar 98765 43210');
    const id = await run(add.run!);
    const pos = await posLogin(srv.url, OWNER.employeeCode, OWNER.pin);
    await pos.call('POST', '/api/pos/drawer/open', { openingCash: 0 });
    await pos.call('POST', '/api/pos/sales', { idempotencyKey: key(), mode: 'quick', amount: 90000, payments: [{ method: 'on_credit', amount: 90000 }], creditorId: Number(id) });
    expect((await say('who owes me money?')).text).toContain('₹900.00');
    expect((await say('bills of ramesh')).table!.rows).toHaveLength(1);
    expect((await say('how much does ramesh owe')).text).toContain('owes ₹900.00');
    const p = await say('Ramesh paid 500 by upi');
    expect(p.actions).toHaveLength(1);
    await run(p.actions![0]);
    await run(p.actions![0]); // pressed twice: still one payment
    expect((await say('ramesh')).text).toContain('owes ₹400.00');
    expect((await say('ramesh paid 100')).actions!.length).toBeGreaterThan(2);
    expect((await say('ramesh paid 5000')).actions).toBeUndefined();
    expect((await say('sales today')).text).toMatch(/₹900\.00 from 1 bill[\s\S]*On credit \(not paid yet\): ₹900\.00[\s\S]*earlier credit bills: ₹500\.00/);
    expect((await say('cash in drawer')).text).toContain('₹0.00');
  });
  it('expenses ask for a category when it is not clear', async () => {
    let r = await say('add expense 200 for zzz');
    expect(r.choices!.length).toBeGreaterThan(1);
    r = await say(r.choices![0].text, r.choices![0].context);
    await run(r.actions![0]);
    expect((await say('sales today')).text).toContain('Expenses: ₹200.00');
  });
  it('answers the other everyday questions', async () => {
    for (const q of ['sales yesterday', 'sales this month', 'sales last week', 'sales in january', 'sales on 1/1/2026', 'best sellers this week', 'what is low on stock', 'products out of stock', 'products without a price', 'products without cost price', 'who is working now', 'pending refunds', 'show all products', 'how many products do i have', 'next sku code', 'make a backup', 'open reports', 'hello', 'thanks', 'help']) {
      const r = await say(q);
      expect(r.text, q).not.toMatch(/did not understand|could not find/);
      expect(r.run, q).toBeUndefined();
    }
  });
  it('says so when it does not understand, and survives odd input', async () => {
    expect((await say('what is the capital of France')).text).toMatch(/did not understand|could not find/);
    for (const c of [{ kind: 'product', op: 'price', id: 99999, value: '1' }, { kind: 'creditor', op: 'pay', id: 99999, value: '5' }, { kind: 'newProduct', ask: 'price', draft: null }, { kind: 'expense', amount: -5, what: 'x' }, 'x', 7, []]) await say('12', c);
    await say("'; DROP TABLE products; --");
    expect((await owner.call('POST', '/api/admin/assistant', { text: 'a'.repeat(501) })).status).toBe(400);
    expect((await all()).length).toBe(9);
  });
  it('asking never changes anything by itself', async () => {
    const before = srv.db.get('SELECT COUNT(*) n FROM audit_log')!.n;
    await say('delete product ten');
    await say('add product Ghost price 5');
    expect(srv.db.get('SELECT COUNT(*) n FROM audit_log')!.n).toBe(before);
  });
});
