// The dashboard assistant. It runs completely on this computer: no internet, no outside AI service.
// It recognises shop requests by their wording, reads the database to answer, and for changes returns the
// ordinary dashboard requests for the owner's screen to send. It never writes to the database itself.
import crypto from 'node:crypto';
import type { Db, Row } from './db';
import { bizDate } from './db';
import { creditorDetail, listCreditors } from './credit';
import { salesTotals, type Range } from './reports';
import { cashBreakdown } from './services';
import { CREDIT_METHOD } from '../shared/credit';
import { checkSkus } from '../shared/skuCheck';
import { formatINR, formatQty, parseQty, parseRupees } from '../shared/money';
import type { Action, Choice, Reply, Step } from '../shared/assistant';

const NUM = String.raw`(?:rs\.?|₹|inr)?\s*(\d[\d,]*(?:\.\d{1,3})?)(?:\s*(?:rs\.?|rupees?|\/-))?`;
const rupees = (s: string) => parseRupees(s);
const qty = (s: string) => parseQty(s.replace(/,/g, ''));
const re = (s: string) => new RegExp(s, 'i');
const post = (path: string, body: Record<string, unknown>): Step => ({ method: 'POST', path, body });
const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const date = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

// ------------------------------------------------------------------ products

const products = (db: Db) => db.all(`SELECT p.*, COALESCE(c.name,'') category FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.deleted_at IS NULL`);
const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}.]+/gu, ' ').trim().split(' ').filter(Boolean);

/** Number of letters to change to turn a into b, or 9 when clearly different. */
function distance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 9;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

function cleanTerm(s: string): string {
  return s.trim().replace(/^["'“”]+|["'“”?.!]+$/g, '').replace(/^(?:the|a|an|my|product|item|sku|code)\s+(?=\S)/i, '').replace(/^(?:product|item|code|no\.?|number)\s+(?=\S)/i, '').trim();
}

/** Exact code or name first, then all words, then spelling mistakes. */
function match<T extends Row>(rows: T[], raw: string, label: (r: T) => string, codes: (r: T) => string[]): T[] {
  const term = cleanTerm(raw);
  if (!term) return [];
  const low = term.toLowerCase();
  const code = rows.filter((r) => codes(r).some((c) => c.toLowerCase() === low));
  if (code.length) return code;
  const exact = rows.filter((r) => label(r).toLowerCase() === low);
  if (exact.length) return exact;
  const want = words(term);
  if (!want.length) return [];
  const all = rows.filter((r) => { const have = words(label(r)); return want.every((w) => have.some((h) => h.startsWith(w) || (w.length > 3 && w.endsWith('s') && h === w.slice(0, -1)))); });
  if (all.length) return all;
  return rows.filter((r) => { const have = words(label(r)); return want.every((w) => have.some((h) => h === w || (w.length > 3 && /\D/.test(w) && distance(w, h) <= (w.length > 6 ? 2 : 1)))); });
}
const findProducts = (db: Db, term: string) => match(products(db), term, (p) => p.name, (p) => [p.sku, p.barcode ?? '']);
const findCreditors = (db: Db, term: string) => match(listCreditors(db), term, (c) => c.name, (c) => [c.phone]);

const reservedSkus = (db: Db) => db.all('SELECT deleted_sku FROM products WHERE deleted_sku IS NOT NULL').map((r) => String(r.deleted_sku));
const nextSku = (db: Db) => checkSkus(products(db) as any, reservedSkus(db)).next;

/** Every field the edit request needs, with the changed ones replaced. */
const productBody = (p: Row, change: Record<string, unknown>) => ({
  sku: p.sku, barcode: p.barcode ?? '', name: p.name, categoryId: p.category_id, supplierId: p.supplier_id, hsn: p.hsn, unit: p.unit, purchasePrice: p.purchase_price,
  sellingPrice: p.selling_price, taxRateBp: p.tax_rate_bp, priceIncludesTax: !!p.price_includes_tax, trackStock: !!p.track_stock, lowStockMilli: p.low_stock_milli, active: !!p.active, ...change,
});

const productTable = (rows: Row[]): Reply['table'] => ({
  columns: [{ key: 'sku', label: 'SKU' }, { key: 'name', label: 'Product' }, { key: 'price', label: 'Price', num: true }, { key: 'stock', label: 'Stock', num: true }],
  rows: rows.map((p) => ({ sku: p.sku, name: p.name, price: p.selling_price ? formatINR(p.selling_price) : 'not set', stock: p.track_stock ? `${formatQty(p.stock_milli)} ${p.unit}` : '—' })),
});

type Op = 'show' | 'price' | 'cost' | 'setStock' | 'addStock' | 'takeStock' | 'rename' | 'sku' | 'delete';
interface ProductContext { kind: 'product'; op: Op; value?: string; id?: number }

function onProduct(db: Db, op: Op, term: string, value?: string): Reply {
  const found = findProducts(db, term);
  if (found.length === 1) return doProduct(db, op, found[0], value);
  const ctx: ProductContext = { kind: 'product', op, value };
  if (!found.length) return { text: `I could not find a product called "${cleanTerm(term)}". Type its SKU code, or part of its name as it is written in Inventory.`, context: ctx };
  return {
    text: `${plural(found.length, 'product matches', 'products match')} "${cleanTerm(term)}".${op === 'show' ? '' : ' Which one do you mean?'}`,
    ...(op === 'show' || found.length > 8 ? { table: productTable(found.slice(0, 200)) } : {}),
    choices: found.slice(0, 8).map((p): Choice => ({ label: `${p.sku} · ${p.name}`, text: `${p.sku} ${p.name}`, context: { ...ctx, id: p.id } })),
    context: ctx,
  };
}

function doProduct(db: Db, op: Op, p: Row, value = ''): Reply {
  const title = `${p.name} (SKU ${p.sku})`;
  const edit = (change: Record<string, unknown>): Step => ({ method: 'PUT', path: `/api/admin/products/${p.id}`, body: productBody(p, change) });
  const stock = (body: Record<string, unknown>): Step => post(`/api/admin/products/${p.id}/adjust`, { ...body, reason: 'Changed with the assistant' });
  switch (op) {
    case 'show':
      return {
        text: [title, `Selling price: ${p.selling_price ? formatINR(p.selling_price) : 'not set yet'}`, `Cost price: ${p.purchase_price ? formatINR(p.purchase_price) : 'not set'}`,
          p.track_stock ? `In stock: ${formatQty(p.stock_milli)} ${p.unit}${p.stock_milli <= p.low_stock_milli ? ' (low)' : ''}` : 'Stock is not tracked', ...(p.category ? [`Category: ${p.category}`] : []), ...(p.barcode ? [`Barcode: ${p.barcode}`] : [])].join('\n'),
      };
    case 'price':
    case 'cost': {
      const v = rupees(value);
      if (v === null || (op === 'price' && v <= 0)) return { text: 'What should the new price be? For example: 250' , context: { kind: 'product', op, id: p.id } satisfies ProductContext };
      const [field, was, what] = op === 'price' ? ['sellingPrice', p.selling_price, 'selling price'] : ['purchasePrice', p.purchase_price, 'cost price'];
      if (v === was) return { text: `The ${what} of ${title} is already ${formatINR(v)}.` };
      const below = op === 'price' && p.purchase_price > v ? `\nNote: that is below its cost price of ${formatINR(p.purchase_price)}.` : '';
      return {
        text: `Change the ${what} of ${title} from ${was ? formatINR(was) : 'not set'} to ${formatINR(v)}?${below}`,
        actions: [{ label: `Change to ${formatINR(v)}`, steps: [edit({ [field]: v })], done: `Done. The ${what} of ${p.name} is now ${formatINR(v)}.`, undo: { label: 'Undo', steps: [edit({ [field]: was })], done: `Put back to ${formatINR(was)}.` } }],
      };
    }
    case 'setStock':
    case 'addStock':
    case 'takeStock': {
      const v = qty(value);
      if (v === null || (op !== 'setStock' && v <= 0)) return { text: 'How many? Type just the number.', context: { kind: 'product', op, id: p.id } satisfies ProductContext };
      if (!p.track_stock) return { text: `Stock is not tracked for ${title}. You can switch it on in Inventory.` };
      const delta = op === 'setStock' ? v - p.stock_milli : op === 'addStock' ? v : -v;
      const after = p.stock_milli + delta;
      if (!delta) return { text: `${title} already has ${formatQty(v)} ${p.unit}.` };
      if (after < 0) return { text: `${title} has only ${formatQty(p.stock_milli)} ${p.unit}, so I cannot take away ${formatQty(v)}.` };
      return {
        text: `${title} has ${formatQty(p.stock_milli)} ${p.unit}. Change it to ${formatQty(after)} ${p.unit}?`,
        actions: [{ label: `Change stock to ${formatQty(after)}`, steps: [stock(op === 'setStock' ? { newQtyMilli: v } : { deltaMilli: delta })], done: `Done. ${p.name} now has ${formatQty(after)} ${p.unit}.`, undo: { label: 'Undo', steps: [stock({ deltaMilli: -delta })], done: 'The stock change was reversed.' } }],
      };
    }
    case 'rename': {
      const name = value.trim();
      if (!name) return { text: 'What should the new name be?', context: { kind: 'product', op, id: p.id } satisfies ProductContext };
      return { text: `Rename ${title} to "${name}"?`, actions: [{ label: 'Rename', steps: [edit({ name })], done: `Done. It is now called ${name}.`, undo: { label: 'Undo', steps: [edit({})], done: `The name is ${p.name} again.` } }] };
    }
    case 'sku': {
      const sku = value.trim();
      if (!sku) return { text: 'What should the new SKU code be?', context: { kind: 'product', op, id: p.id } satisfies ProductContext };
      if (sku === p.sku) return { text: `${p.name} already has SKU ${sku}.` };
      const used = products(db).find((x) => x.id !== p.id && x.sku.toLowerCase() === sku.toLowerCase());
      const change = (changes: { id: number; sku: string }[]) => [post('/api/admin/products/skus', { changes })];
      if (used) {
        return {
          text: `SKU ${sku} already belongs to ${used.name}. Shall I swap the two codes, so ${p.name} gets ${sku} and ${used.name} gets ${p.sku}?`,
          actions: [{ label: 'Swap the two codes', steps: change([{ id: p.id, sku }, { id: used.id, sku: p.sku }]), done: `Done. ${p.name} is now ${sku} and ${used.name} is ${p.sku}.`, undo: { label: 'Undo', steps: change([{ id: p.id, sku: p.sku }, { id: used.id, sku: used.sku }]), done: 'The codes were swapped back.' } }],
        };
      }
      return { text: `Change the SKU code of ${p.name} from ${p.sku} to ${sku}?`, actions: [{ label: `Change to ${sku}`, steps: change([{ id: p.id, sku }]), done: `Done. ${p.name} now has SKU ${sku}.`, undo: { label: 'Undo', steps: change([{ id: p.id, sku: p.sku }]), done: `The code is ${p.sku} again.` } }] };
    }
    case 'delete':
      return {
        text: `Delete ${title} from the inventory?${p.stock_milli > 0 ? ` It still has ${formatQty(p.stock_milli)} ${p.unit} in stock.` : ''} Past bills are kept.`,
        actions: [{ label: 'Delete product', danger: true, steps: [post(`/api/admin/products/${p.id}/delete`, { reason: 'Deleted with the assistant' })], done: `${p.name} was deleted.`, undo: { label: 'Undo', steps: [post(`/api/admin/products/${p.id}/restore`, {})], done: `${p.name} is back in the inventory.` } }],
      };
  }
}

// ------------------------------------------------------------------ adding a product

interface Draft { name?: string; price?: number; cost?: number; stock?: number; low?: number; sku?: string; barcode?: string; category?: string; unit?: string; gst?: number; unsure?: boolean }
interface DraftContext { kind: 'newProduct'; ask: 'name' | 'price'; draft: Draft }

function readDraft(text: string): Draft {
  const d: Draft = {};
  let s = ` ${text.replace(/\s+/g, ' ')} `;
  // Each recognised part is cut out; "|" marks the cut, and what is left over is the name.
  const take = (r: RegExp, f: (m: RegExpMatchArray) => boolean | void) => { const m = s.match(r); if (m && f(m) !== false) s = s.slice(0, m.index) + ' | ' + s.slice(m.index! + m[0].length); };
  const is = String.raw`\s*(?:is|of|as|to|at|=|:|-)?\s*`;
  const join = String.raw`(?:\b(?:and|with|having|its|the|a|an|whose)\s+)*`;
  const quoted = s.match(/["“]([^"”]+)["”]/);
  if (quoted) { d.name = quoted[1].trim(); s = s.replace(quoted[0], ' | '); }
  take(re(`${join}\\bbarcode(?:\\s*(?:no\\.?|number))?${is}(\\S+?)(?=[\\s,]|$)`), (m) => { d.barcode = m[1]; });
  take(re(`${join}\\b(?:sku(?:\\s*(?:code|no\\.?|number|id))?|code|item\\s*(?:no\\.?|number))${is}([A-Za-z0-9][\\w./-]*)`), (m) => { d.sku = m[1]; });
  take(re(`${join}\\bgst(?:\\s*rate)?${is}(\\d+(?:\\.\\d+)?)\\s*%?`), (m) => { d.gst = Math.round(Number(m[1]) * 100); });
  take(re(`${join}\\b(\\d+(?:\\.\\d+)?)\\s*%\\s*gst`), (m) => { d.gst = Math.round(Number(m[1]) * 100); });
  take(re(`${join}\\b(?:cost(?:\\s*price)?|cp|purchase\\s*(?:price|rate)?|buying\\s*(?:price|rate)?|bought\\s*(?:at|for))${is}${NUM}`), (m) => { d.cost = rupees(m[1]) ?? undefined; });
  take(re(`${join}\\b(?:sell(?:ing|s|s\\s*at|s\\s*for)?(?:\\s*(?:price|rate|at|for))?|sp|price|mrp|rate|sale\\s*price|priced)${is}${NUM}`), (m) => { d.price = rupees(m[1]) ?? undefined; });
  take(re(`${join}\\b(?:low\\s*stock|alert|minimum(?:\\s*stock)?)(?:\\s*(?:level|at))?${is}(\\d[\\d,.]*)`), (m) => { d.low = qty(m[1]) ?? undefined; });
  const units = String.raw`(pcs|pieces?|units?|nos|kgs?|g|ltrs?|litres?|box(?:es)?|packets?|pkts?|pairs?|dozens?|metres?|mtrs?)`;
  take(re(`${join}\\b(?:opening\\s*)?(?:stock|qty|quantity)(?:\\s*(?:count|amount))?${is}(\\d[\\d,]*(?:\\.\\d+)?)(?:\\s*${units}\\b)?`), (m) => { d.stock = qty(m[1]) ?? undefined; if (m[2]) d.unit = m[2].toLowerCase(); });
  take(re(`${join}\\b(\\d[\\d,]*(?:\\.\\d+)?)\\s*(?:${units}\\s*)?(?:are\\s*)?in\\s*stock`), (m) => { if (d.stock !== undefined) return false; d.stock = qty(m[1]) ?? undefined; if (m[2]) d.unit = m[2].toLowerCase(); });
  take(re(String.raw`${join}\b(?:in|under|to)?\s*(?:the\s+)?category${is}([^|,]+)`), (m) => { d.category = m[1].trim(); });
  if (d.price === undefined) take(/(?:\b(?:at|for)\s+|@\s*)?(?:₹|\brs\.?)\s*(\d[\d,]*(?:\.\d{1,2})?)/i, (m) => { d.price = rupees(m[1]) ?? undefined; });
  if (d.price === undefined) take(/(?:\b(?:at|for)\s+|@\s*)?\b(\d[\d,]*(?:\.\d{1,2})?)\s*(?:rs\b\.?|rupees?\b|\/-)/i, (m) => { d.price = rupees(m[1]) ?? undefined; });
  if (d.price === undefined) take(/(?:\b(?:at|for)\s+|@\s*)(\d[\d,]*(?:\.\d{1,2})?)(?=\s*(?:\||,|$))/i, (m) => { d.price = rupees(m[1]) ?? undefined; d.unsure = true; });
  if (d.unit) d.unit = /^(pcs|pieces?|units?|nos)$/.test(d.unit) ? 'pcs' : /^kgs?$/.test(d.unit) ? 'kg' : d.unit.slice(0, 10);
  if (!d.name) {
    const left = s.split(/[|,\n]/).map((x) => x.replace(/^\s*(?:(?:and|with|having|called|named|name(?:\s+is)?|of|to|in|into|the|my|inventory|stock|list|is|as|for|a|an)\s+)+/i, '').replace(/(?:\s+(?:and|with|having|to|in|into|the|my|inventory(?:\s+list)?|stock|list|at|for|of))+\s*$/i, '').trim())
      .filter((x) => /[\p{L}\p{N}]/u.test(x) && !/^(?:and|with|having|the|a|an|to|in|into|my|inventory(?:\s+list)?|list|stock|at|for|of|please|called|named|is|as)$/i.test(x));
    if (left.length) d.name = left[0];
  }
  return d;
}

function addProduct(db: Db, d: Draft, more: string[] = []): Reply {
  const ask = (q: 'name' | 'price', text: string): Reply => ({ text, context: { kind: 'newProduct', ask: q, draft: d } satisfies DraftContext });
  if (!d.name) return ask('name', 'Sure. What is the product called?');
  if (d.name.length > 120) return { text: 'That name is too long. Product names can have up to 120 letters.' };
  if (d.price === undefined || d.price <= 0) return ask('price', `What is the selling price of ${d.name}? For example: 250`);
  const all = products(db);
  const sku = d.sku ?? nextSku(db);
  const used = all.find((p) => p.sku.toLowerCase() === sku.toLowerCase());
  if (used) return { text: `SKU ${sku} already belongs to ${used.name}. The next free code is ${nextSku(db)}. Add ${d.name} with that one?`, choices: [{ label: `Use ${nextSku(db)}`, text: `Use ${nextSku(db)}`, context: { kind: 'newProduct', ask: 'price', draft: { ...d, sku: nextSku(db) } } }] };
  const cat = d.category ? db.get('SELECT id, name FROM categories WHERE name = ? COLLATE NOCASE', d.category) : undefined;
  const steps: Step[] = [];
  if (d.category && !cat) steps.push(post('/api/admin/categories', { name: d.category }));
  steps.push(post('/api/admin/products', {
    sku, barcode: d.barcode ?? '', name: d.name, categoryId: d.category ? cat?.id ?? '$prev' : null, unit: d.unit ?? 'pcs', purchasePrice: d.cost ?? 0, sellingPrice: d.price,
    taxRateBp: d.gst ?? 0, priceIncludesTax: true, trackStock: true, lowStockMilli: d.low ?? 0, active: true, openingStockMilli: d.stock ?? 0,
  }));
  const facts = [`SKU: ${sku}`, `Selling price: ${formatINR(d.price)}`, `Cost price: ${d.cost ? formatINR(d.cost) : 'not set'}`, `Stock: ${formatQty(d.stock ?? 0)} ${d.unit ?? 'pcs'}`, ...(d.category ? [`Category: ${cat?.name ?? d.category + (cat ? '' : ' (new)')}`] : []), ...(d.gst ? [`GST: ${d.gst / 100}%`] : []), ...(d.barcode ? [`Barcode: ${d.barcode}`] : []), ...more].join('\n');
  const action: Action = { label: `Add ${d.name}`, steps, done: `Added ${d.name}.\n${facts}`, undo: { label: 'Undo', steps: [post('/api/admin/products/$prev/delete', { reason: 'Undone in the assistant' })], done: `${d.name} was removed again.` } };
  const same = all.find((p) => p.name.toLowerCase() === d.name!.toLowerCase());
  if (same) return { text: `There is already a product called ${same.name} (SKU ${same.sku}, ${formatINR(same.selling_price)}). Add another one?\n${facts}`, actions: [{ ...action, label: 'Add another one' }] };
  if (d.cost && d.cost > d.price) return { text: `The cost price is higher than the selling price. Is this right?\n${d.name}\n${facts}`, actions: [action] };
  if (d.unsure) return { text: `Have I understood this correctly?\n${d.name}\n${facts}`, actions: [action] };
  return { text: '', run: action };
}

// ------------------------------------------------------------------ SKU codes

function skuReport(db: Db): Reply {
  const all = products(db);
  if (!all.length) return { text: 'There are no products in the inventory yet.' };
  const r = checkSkus(all as any[], reservedSkus(db));
  const lines = [`I went through all ${plural(all.length, 'SKU code')} and put them in order below.`];
  if (r.lookAlikes.length) lines.push(`• ${plural(r.lookAlikes.length, 'group')} of codes that look the same: ${r.lookAlikes.slice(0, 4).map((g) => g.map((x) => x.sku).join(' / ')).join('; ')}${r.lookAlikes.length > 4 ? '…' : ''}`);
  if (r.sameName.length) lines.push(`• ${plural(r.sameName.length, 'product name')} entered more than once: ${r.sameName.slice(0, 4).map((g) => `${g[0].name} (${g.map((x) => x.sku).join(', ')})`).join('; ')}${r.sameName.length > 4 ? '…' : ''}`);
  const odd = [...r.issues.values()].filter((v) => v.some((s) => /pattern|written like|far above/.test(s))).length;
  if (odd) lines.push(`• ${plural(odd, 'code')} that ${odd === 1 ? 'does' : 'do'} not fit the rest`);
  if (r.gaps.length) lines.push(`• ${plural(r.missing, 'number')} skipped: ${r.gaps.slice(0, 12).map(([a, b]) => (a === b ? a : `${a}–${b}`)).join(', ')}${r.gaps.length > 12 ? '…' : ''} (this is fine if you left them out on purpose)`);
  if (!r.issues.size) lines.push('I found no wrong or repeated codes.');
  lines.push(`Next free code: ${r.next}`);
  const swap = (to: (f: (typeof r.fixes)[0]) => string): Step[] => [post('/api/admin/products/skus', { changes: r.fixes.map((f) => ({ id: f.item.id, sku: to(f) })) })];
  if (r.fixes.length) lines.push(`I can correct ${plural(r.fixes.length, 'code')}: ${r.fixes.slice(0, 6).map((f) => `${f.item.sku} → ${f.to}`).join(', ')}${r.fixes.length > 6 ? '…' : ''}`);
  if (r.issues.size) lines.push('To correct one yourself, type for example: change SKU of ' + `${[...r.sorted].find((x) => r.issues.has(x.id))!.sku} to ${r.next}`);
  return {
    text: lines.join('\n'),
    table: {
      columns: [{ key: 'sku', label: 'SKU' }, { key: 'name', label: 'Product' }, { key: 'note', label: 'Check' }],
      rows: r.sorted.map((p) => ({ sku: p.sku, name: p.name, note: (r.issues.get(p.id) ?? []).join('; ') })),
    },
    ...(r.fixes.length ? { actions: [{ label: `Correct ${plural(r.fixes.length, 'code')}`, steps: swap((f) => f.to), done: `Done. ${plural(r.fixes.length, 'SKU code')} corrected.`, undo: { label: 'Undo', steps: swap((f) => f.item.sku), done: 'The old codes are back.' } }] } : {}),
  };
}

// ------------------------------------------------------------------ figures

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

function period(t: string): Range & { label: string } {
  const now = new Date();
  const day = (n: number) => bizDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + n, 12));
  const at = (y: number, m: number, d: number) => bizDate(new Date(y, m, d, 12));
  const today = bizDate();
  const n = t.match(/\b(?:last|past)\s+(\d{1,3})\s+days?\b/);
  if (n && Number(n[1]) > 0) return { from: day(1 - Number(n[1])), to: today, label: `last ${n[1]} days` };
  if (/\byesterday\b/.test(t)) return { from: day(-1), to: day(-1), label: 'yesterday' };
  const monday = -((now.getDay() + 6) % 7);
  if (/\blast\s+week\b/.test(t)) return { from: day(monday - 7), to: day(monday - 1), label: 'last week' };
  if (/\b(?:this\s+)?week(?:ly)?\b/.test(t)) return { from: day(monday), to: today, label: 'this week' };
  if (/\blast\s+month\b/.test(t)) return { from: at(now.getFullYear(), now.getMonth() - 1, 1), to: at(now.getFullYear(), now.getMonth(), 0), label: 'last month' };
  if (/\blast\s+year\b/.test(t)) return { from: at(now.getFullYear() - 1, 0, 1), to: at(now.getFullYear() - 1, 11, 31), label: 'last year' };
  if (/\b(?:this\s+)?month(?:ly)?\b/.test(t)) return { from: at(now.getFullYear(), now.getMonth(), 1), to: today, label: 'this month' };
  if (/\b(?:this\s+)?year(?:ly)?\b/.test(t)) return { from: at(now.getFullYear(), 0, 1), to: today, label: 'this year' };
  const d = t.match(/\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}))?\b/);
  if (d && Number(d[2]) >= 1 && Number(d[2]) <= 12 && Number(d[1]) >= 1 && Number(d[1]) <= 31) { const x = at(d[3] ? Number(d[3]) : now.getFullYear(), Number(d[2]) - 1, Number(d[1])); return { from: x, to: x, label: x }; }
  // "may" is only a month when it is asked for like one.
  const mi = MONTHS.findIndex((m) => new RegExp(m === 'may' ? '\\b(?:in|of|for|during) may\\b' : `\\b${m}\\b`).test(t));
  if (mi >= 0) { const y = mi > now.getMonth() ? now.getFullYear() - 1 : now.getFullYear(); return { from: at(y, mi, 1), to: at(y, mi + 1, 0), label: `${MONTHS[mi][0].toUpperCase()}${MONTHS[mi].slice(1)} ${y}` }; }
  return { from: today, to: today, label: 'today' };
}

function sales(db: Db, t: string): Reply {
  const r = period(t);
  const s = salesTotals(db, r);
  const ways = ([['Cash', s.cash], ['UPI', s.upi], ['Card', s.card], ['Other', s.other], ['On credit (not paid yet)', s.credit]] as [string, number][]).filter(([, v]) => v > 0);
  return {
    text: !s.bills && !s.expenses && !s.creditCollected ? `No sales ${r.label === 'today' ? 'yet today' : `for ${r.label}`}.` : [
      `Sales for ${r.label}: ${formatINR(s.grossSales)} from ${plural(s.bills, 'bill')}`, ...ways.map(([l, v]) => `• ${l}: ${formatINR(v)}`),
      ...(s.refunds ? [`Refunds: ${formatINR(s.refunds)}`] : []), ...(s.discounts ? [`Discounts given: ${formatINR(s.discounts)}`] : []),
      ...(s.creditCollected ? [`Received for earlier credit bills: ${formatINR(s.creditCollected)}`] : []), ...(s.expenses ? [`Expenses: ${formatINR(s.expenses)}`] : []), ...(s.bills ? [`Average bill: ${formatINR(s.averageBill)}`] : []),
    ].join('\n'),
    choices: ['Sales yesterday', 'Sales this month', 'Best sellers this month'].filter((c) => !t.includes(c.toLowerCase())).map((c) => ({ label: c, text: c })),
  };
}

function bestSellers(db: Db, t: string): Reply {
  const r = /\b(today|yesterday|week|month|year|days?)\b/.test(t) || MONTHS.some((m) => m !== 'may' && t.includes(m)) ? period(t) : period('last 30 days');
  const worst = /\b(worst|slow|least|not selling)\b/.test(t);
  const rows = worst
    ? db.all(`SELECT p.name, p.unit, COALESCE(x.q,0) q, COALESCE(x.v,0) v FROM products p LEFT JOIN (SELECT i.product_id, SUM(i.qty_milli) q, SUM(i.line_total) v FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE s.biz_date BETWEEN ? AND ? GROUP BY i.product_id) x ON x.product_id = p.id WHERE p.deleted_at IS NULL AND p.active = 1 AND p.stock_milli > 0 ORDER BY q, p.name LIMIT 20`, r.from, r.to)
    : db.all(`SELECT i.name, p.unit, SUM(i.qty_milli) q, SUM(i.line_total) v FROM sale_items i JOIN sales s ON s.id = i.sale_id JOIN products p ON p.id = i.product_id WHERE s.biz_date BETWEEN ? AND ? GROUP BY i.product_id ORDER BY v DESC LIMIT 20`, r.from, r.to);
  if (!rows.length) return { text: `No itemised sales for ${r.label}. Only bills made on the Itemised tab say which products were sold.` };
  return {
    text: worst ? `Products in stock that sold the least, ${r.label}:` : `Best sellers, ${r.label} (itemised bills only):`,
    table: { columns: [{ key: 'name', label: 'Product' }, { key: 'q', label: 'Sold', num: true }, { key: 'v', label: 'Amount', num: true }], rows: rows.map((x) => ({ name: x.name, q: `${formatQty(x.q)} ${x.unit}`, v: formatINR(x.v) })) },
  };
}

function listWhere(db: Db, title: string, none: string, test: (p: Row) => boolean): Reply {
  const rows = products(db).filter((p) => p.active && test(p)).sort((a, b) => a.name.localeCompare(b.name));
  return rows.length ? { text: `${plural(rows.length, 'product')} ${title}:`, table: productTable(rows) } : { text: none };
}

function drawers(db: Db): Reply {
  const open = db.all(`SELECT cs.id, r.name FROM cash_sessions cs JOIN registers r ON r.id = cs.register_id WHERE cs.status = 'open'`);
  if (!open.length) return { text: 'No cash drawer is open right now.' };
  return { text: open.map((s) => `${s.name}: ${formatINR(cashBreakdown(db, s.id).expectedCash)} should be in the drawer.`).join('\n'), go: { page: 'cash', label: 'Open Cash & drawers' } };
}

// ------------------------------------------------------------------ credit customers

function owing(db: Db): Reply {
  const rows = listCreditors(db).filter((c) => c.pending > 0);
  if (!rows.length) return { text: 'Nobody owes you anything right now.' };
  return {
    text: `${plural(rows.length, 'customer owes', 'customers owe')} you ${formatINR(rows.reduce((a, c) => a + c.pending, 0))} in total.`,
    table: { columns: [{ key: 'name', label: 'Customer' }, { key: 'bills', label: 'Unpaid bills', num: true }, { key: 'pending', label: 'Pending', num: true }, { key: 'since', label: 'Since' }], rows: rows.map((c) => ({ name: c.name, bills: String(c.unpaid_bills), pending: formatINR(c.pending), since: date(c.oldest_unpaid) })) },
    choices: rows.slice(0, 5).map((c) => ({ label: c.name, text: `Bills of ${c.name}`, context: { kind: 'creditor', op: 'show', id: c.id } satisfies CreditorContext })), go: { page: 'creditors', label: 'Open Creditors' },
  };
}

interface CreditorContext { kind: 'creditor'; op: 'show' | 'pay' | 'rename'; value?: string; method?: string; id?: number }

function onCreditor(db: Db, op: CreditorContext['op'], term: string, value?: string, method?: string): Reply {
  const found = findCreditors(db, term);
  if (found.length === 1) return doCreditor(db, op, found[0].id, value, method);
  const ctx: CreditorContext = { kind: 'creditor', op, value, method };
  if (!found.length) return { text: `I could not find a credit customer called "${cleanTerm(term)}". Type the name as it is in Creditors.`, context: ctx, go: { page: 'creditors', label: 'Open Creditors' } };
  return { text: 'Which customer do you mean?', choices: found.slice(0, 8).map((c) => ({ label: `${c.name}${c.phone ? ` · ${c.phone}` : ''}`, text: c.name, context: { ...ctx, id: c.id } })), context: ctx };
}

function doCreditor(db: Db, op: CreditorContext['op'], id: number, value = '', method = ''): Reply {
  const c = creditorDetail(db, id);
  if (op === 'rename') {
    if (!value.trim()) return { text: `What should ${c.name} be called?`, context: { kind: 'creditor', op, id } satisfies CreditorContext };
    const to = (name: string): Step[] => [{ method: 'PUT', path: `/api/admin/creditors/${id}`, body: { name, phone: c.phone, note: c.note } }];
    return { text: `Rename ${c.name} to "${value.trim()}"?`, actions: [{ label: 'Rename', steps: to(value.trim()), done: `Done. The customer is now called ${value.trim()}.`, undo: { label: 'Undo', steps: to(c.name), done: `The name is ${c.name} again.` } }] };
  }
  const bills = (c.bills as Row[]).filter((b) => b.pending > 0);
  if (op === 'show') {
    const list = c.bills as Row[];
    return {
      text: c.pending > 0 ? `${c.name} owes ${formatINR(c.pending)} on ${plural(bills.length, 'bill')}.` : `${c.name} owes nothing right now.`,
      ...(list.length ? { table: { columns: [{ key: 'bill', label: 'Bill' }, { key: 'date', label: 'Date' }, { key: 'total', label: 'Total', num: true }, { key: 'paid', label: 'Paid later', num: true }, { key: 'pending', label: 'Pending', num: true }], rows: list.map((b) => ({ bill: b.bill_no, date: date(b.created_at), total: formatINR(b.total), paid: formatINR(b.paid), pending: formatINR(b.pending) })) } } : {}),
      go: { page: 'creditors', arg: { open: id }, label: `Open ${c.name}` },
    };
  }
  if (!c.pending) return { text: `${c.name} owes nothing right now, so there is no payment to record.` };
  const amount = /^(?:all|full|everything)$/i.test(value) ? c.pending : rupees(value);
  if (!amount || amount <= 0) return { text: `How much did ${c.name} pay? ${formatINR(c.pending)} is pending.`, context: { kind: 'creditor', op, id, method } satisfies CreditorContext };
  if (amount > c.pending) return { text: `${c.name} owes only ${formatINR(c.pending)}, so I cannot record ${formatINR(amount)}.` };
  const key = crypto.randomUUID();
  const pay = (label: string, code: string, registerId: number | null, where: string): Action => ({
    label, steps: [post(`/api/admin/creditors/${id}/payments`, { idempotencyKey: key, amount, method: code, registerId })], done: `Recorded ${formatINR(amount)} from ${c.name}${where}. Still pending: ${formatINR(c.pending - amount)}.`,
    undo: { label: 'Undo', steps: [post('/api/admin/credit-payments/$prev/void', { reason: 'Undone in the assistant' })], done: 'The payment was cancelled.' },
  });
  const methods = db.all('SELECT code, name, kind FROM payment_methods WHERE active = 1 AND code <> ? ORDER BY sort, id', CREDIT_METHOD).filter((m) => !method || m.kind === method || m.name.toLowerCase() === method);
  const open = db.all(`SELECT r.id, r.name FROM cash_sessions cs JOIN registers r ON r.id = cs.register_id WHERE cs.status = 'open' ORDER BY r.id`);
  const actions = methods.flatMap((m) => (m.kind === 'cash'
    ? [...open.map((r) => pay(`Cash, into the ${r.name} drawer`, m.code, r.id, ` into the ${r.name} drawer`)), pay('Cash, kept outside the drawers', m.code, null, ' (kept outside the drawers)')]
    : [pay(m.name, m.code, null, ` by ${m.name}`)]));
  return { text: `${c.name} owes ${formatINR(c.pending)}. Record ${formatINR(amount)} as paid? The oldest bill is settled first.${actions.length > 1 ? '\nHow was it paid?' : ''}`, actions };
}

// ------------------------------------------------------------------ expenses

interface ExpenseContext { kind: 'expense'; amount: number; what: string; categoryId?: number }

function expense(db: Db, amount: number, what: string, categoryId?: number): Reply {
  const cats = db.all('SELECT id, name FROM expense_categories WHERE active = 1 ORDER BY name');
  const want = words(what);
  const cat = cats.find((c) => c.id === categoryId) ?? cats.find((c) => words(c.name).some((w) => w.length > 2 && want.includes(w)));
  const ctx: ExpenseContext = { kind: 'expense', amount, what };
  if (!cat) return { text: `${formatINR(amount)} for ${what}. Which kind of expense is it?`, choices: cats.map((c) => ({ label: c.name, text: c.name, context: { ...ctx, categoryId: c.id } })), context: ctx };
  return {
    text: `Record an expense of ${formatINR(amount)} for ${what} (${cat.name}), paid in cash but not from a drawer? If it came out of a drawer, use the Expenses page.`,
    actions: [{ label: 'Record expense', steps: [post('/api/admin/expenses', { amount, method: 'cash', categoryId: cat.id, description: what })], done: `Recorded ${formatINR(amount)} for ${what}.` }], go: { page: 'expenses', label: 'Open Expenses' },
  };
}

// ------------------------------------------------------------------ understanding

const PAGES: [RegExp, string, string][] = [
  [/overview|dashboard|home/, 'overview', 'Overview'], [/transactions?|bills?|sales/, 'transactions', 'Transactions'], [/approvals?/, 'approvals', 'Approvals'], [/creditors?|credit/, 'creditors', 'Creditors'],
  [/cash|drawers?/, 'cash', 'Cash & drawers'], [/expenses?/, 'expenses', 'Expenses'], [/inventory|products?|stock/, 'inventory', 'Inventory'], [/employees?|staff/, 'employees', 'Employees'],
  [/reports?/, 'reports', 'Reports'], [/audit|security/, 'audit', 'Audit & security'], [/settings?|printer/, 'settings', 'Settings'],
];

const EXAMPLES = ['Check my SKU codes', 'Sales today', 'Who owes me money?', 'What is low on stock?', 'Products without a price'];

function help(intro: string): Reply {
  return {
    text: `${intro}\nYou can type things like:\n• Add product Blue Pen price 10 cost 6 stock 100\n• Change price of Blue Pen to 12\n• Add 50 to stock of Blue Pen\n• Change SKU of Blue Pen to 105\n• Rename Blue Pen to Blue Gel Pen\n• Delete product Blue Pen\n• Sales this month, or Best sellers this week\n• Ramesh paid 500 by UPI\n• Bills of Ramesh\n• Add creditor Ramesh 9876543210\n• Add expense 200 for tea\n• Cash in the drawer\n• Make a backup\n• Open Reports`,
    choices: EXAMPLES.map((e) => ({ label: e, text: e })),
  };
}

/** The request in `raw`, or null when nothing was recognised. */
function command(db: Db, raw: string): Reply | null {
  const s = raw.replace(/^(?:\s*(?:hey|hi|hello|ok|okay|jarvis|please|pls|can you|could you|would you|will you|i want (?:you )?to|i need (?:you )?to|help me(?: to)?|just|now|also)\b[\s,!.:]*)+/i, '').replace(/[\s.!]+$/, '').replace(/\s+(?:please|pls|jarvis|for me)$/i, '').trim();
  const t = s.toLowerCase();
  let m: RegExpMatchArray | null;
  if (!s) return help('Hello! I am your shop assistant.');
  if (/^(?:help|what can you do|what do you do|commands?|who are you)\b/.test(t)) return help('I can look things up and make changes for you.');
  if (/^good (?:morning|afternoon|evening)|^how are you/.test(t)) return help('Hello! Ready when you are.');
  if (/^(?:thanks?|thank you|great|nice|cool|good)\b/.test(t) && t.length < 25) return { text: 'You are welcome.' };

  // --- SKU codes
  if (/\bskus?\b|\bcodes\b/.test(t) && (/\b(?:check|go through|go thru|look through|list|order|sort|arrange|chronolog\w*|wrong\w*|duplicates?|mistakes?|missing|gaps?|verify|review|audit|all|sequence|fix|correct)\b/.test(t)) && !/\b(?:change|set|update|swap)\b.*\bto\b/.test(t)) return skuReport(db);
  if (/\bnext\b.*\b(?:sku|code)\b/.test(t)) return { text: `The next free SKU code is ${nextSku(db)}.` };
  if ((m = s.match(/^(?:change|set|update|correct|fix|make)\s+(?:the\s+)?(?:sku|code)(?:\s+(?:code|no\.?|number))?\s+(?:of|for)\s+(.+?)\s+(?:to|as)\s+(\S+)$/i))) return onProduct(db, 'sku', m[1], m[2]);
  if ((m = s.match(/^(?:change|update|correct|fix)\s+sku(?:\s+code)?\s+(\S+)\s+to\s+(\S+)$/i))) return onProduct(db, 'sku', m[1], m[2]);
  if ((m = s.match(/^swap\s+(?:the\s+)?(?:skus?|codes?)(?:\s+codes?)?\s+(?:of\s+)?(.+?)\s+(?:and|with)\s+(.+)$/i))) {
    const other = findProducts(db, m[2]);
    return other.length === 1 ? onProduct(db, 'sku', m[1], other[0].sku) : onProduct(db, 'show', m[2]);
  }

  // --- credit customers
  if ((m = s.match(/^(?:add|create|new|make)\s+(?:a\s+|new\s+)*(?:creditor|credit\s+customer|credit\s+account|customer|debtor)\s*(?:called|named|:)?\s*(.*)$/i))) {
    const phone = m[1].match(/(?:phone|mobile|no\.?|number)?\s*:?\s*(\+?\d[\d\s-]{7,14}\d)\s*$/i);
    const name = (phone ? m[1].slice(0, phone.index) : m[1]).replace(/[\s,]+$/, '').trim();
    if (!name) return { text: 'What is the customer called? Type for example: Add creditor Ramesh 9876543210' };
    return { text: '', run: { label: 'Add', steps: [post('/api/admin/creditors', { name, phone: phone?.[1].trim() ?? '', note: '' })], done: `Added the credit customer ${name}${phone ? ` (${phone[1].trim()})` : ''}.`, undo: { label: 'Undo', steps: [post('/api/admin/creditors/$prev/delete', {})], done: `${name} was removed again.` } } };
  }
  if ((m = s.match(/^rename\s+(?:the\s+)?(?:creditor|credit\s+customer)\s+(.+?)\s+to\s+(.+)$/i))) return onCreditor(db, 'rename', m[1], m[2]);
  const how = t.match(/\b(?:by|in|via|through|with|on)\s+(cash|upi|card|gpay|phonepe|paytm)\b/)?.[1];
  const method = how ? (['gpay', 'phonepe', 'paytm'].includes(how) ? 'upi' : how) : undefined;
  const plain = s.replace(/\s+(?:by|in|via|through|with|on)\s+(?:cash|upi|card|gpay|phonepe|paytm)\b/i, '');
  if ((m = plain.match(re(`^(.+?)\\s+(?:has\\s+|have\\s+)?(?:paid|gave|cleared|settled)(?:\\s+(?:me|us|back))?\\s+(?:${NUM}|(all|full|everything))(?:\\s+.*)?$`))) && !/^(?:i|we|who|have i|did)\b/i.test(m[1])) return onCreditor(db, 'pay', m[1], m[2] ?? m[3], method);
  if ((m = plain.match(re(`^(?:received|receive|got|collect(?:ed)?|record|add)\\s+(?:a\\s+)?(?:payment\\s+(?:of\\s+)?)?${NUM}\\s+(?:payment\\s+)?from\\s+(.+)$`))) && findCreditors(db, m[2]).length) return onCreditor(db, 'pay', m[2], m[1], method);
  if (/\bwho\s+(?:all\s+)?(?:owes?|has to pay|have to pay|has not paid|hasn'?t paid)\b|\b(?:creditors?|debtors?|udh?aa?r|khata|credit\s+(?:list|customers?)|(?:total|all)\s+credits?|(?:pending|unpaid)\s+(?:payments?|amounts?|credits?|bills?)|outstanding|dues)\b/.test(t) && !/\b(?:open|go to)\b/.test(t) && !/\b(?:of|for)\s+\S/.test(t)) return owing(db);
  if ((m = s.match(/^(?:give|sell|bill)\s+(.+?)\s+(?:on\s+)?credit$/i))) return { text: 'Credit is given when you bill: on the billing screen choose "Credit" as the payment method and pick the customer. I can add the customer for you: type Add creditor, then the name.' };
  if ((m = s.match(/^(?:how much|what)\s+(?:does|do|is)\s+(.+?)\s+(?:owes?|have to pay|has to pay|pending)\b/i)) || (m = s.match(/^how much\s+(.+?)\s+(?:owes?|has to pay|have to pay)\b/i)) || (m = s.match(/^(?:show\s+(?:me\s+)?|list\s+|see\s+|view\s+|open\s+)?(?:all\s+)?(?:the\s+)?(?:credit\s+|pending\s+|unpaid\s+)?(?:bills?|dues|credit|khata|balance|pending(?:\s+amount)?|outstanding|udh?aa?r)\s+(?:of|for|from)\s+(.+)$/i))) {
    if (findCreditors(db, m[1]).length || !/^(?:today|yesterday|this|last)\b/i.test(m[1])) return onCreditor(db, 'show', m[1]);
  }

  // --- changes to products
  if ((m = s.match(re(`^(?:change|set|update|make|increase|decrease|reduce|raise|edit)\\s+(?:the\\s+)?(cost|cost\\s+price|purchase\\s+price|buying\\s+price|price|selling\\s+price|rate|mrp)\\s+(?:of|for)\\s+(.+?)\\s+(?:to|as|=|at)\\s*${NUM}$`)))) return onProduct(db, /cost|purchase|buying/i.test(m[1]) ? 'cost' : 'price', m[2], m[3]);
  if ((m = s.match(re(`^(?:change|set|update|make|edit)\\s+(.+?)(?:'s)?\\s+(cost|cost\\s+price|purchase\\s+price|price|selling\\s+price|rate|mrp)\\s+(?:to|as|=|at)?\\s*${NUM}$`)))) return onProduct(db, /cost|purchase/i.test(m[2]) ? 'cost' : 'price', m[1].replace(/^(?:the\s+)?(?:selling|sale)\s+/i, ''), m[3]);
  if ((m = s.match(/^(?:change|set|update|edit)\s+(?:the\s+)?(?:selling\s+)?price\s+(?:of|for)\s+(.+)$/i))) return onProduct(db, 'price', m[1]);
  if ((m = s.match(/^(?:change|set|update|make|correct)\s+(?:the\s+)?(?:stock|qty|quantity)\s+(?:of|for)\s+(.+?)\s+(?:to|as|=|at)?\s*(\d[\d,.]*)(?:\s*(?:pcs|pieces?|units?|nos|kgs?))?$/i))) return onProduct(db, 'setStock', m[1], m[2]);
  if ((m = s.match(/^(?:the\s+)?(?:stock|qty|quantity)\s+(?:of|for)\s+(.+?)\s+(?:is|=|should be)\s+(\d[\d,.]*)(?:\s*(?:pcs|pieces?|units?|nos|kgs?))?$/i))) return onProduct(db, 'setStock', m[1], m[2]);
  if ((m = s.match(/^(?:change|set|update|make|correct)\s+(.+?)(?:'s)?\s+(?:stock|qty|quantity)\s+(?:to|as|=|at)?\s*(\d[\d,.]*)(?:\s*\w+)?$/i))) return onProduct(db, 'setStock', m[1], m[2]);
  const unit = String.raw`(?:\s*(?:more|pcs|pieces?|units?|nos|kgs?|stock|qty)\b)*`;
  const some = String.raw`(\d[\d,]*(?:\.\d+)?)${unit}`;
  if ((m = s.match(re(`^(?:add|increase|put|received?|got)\\s+${some}\\s+(?:in|to|of|for|into)\\s+(?:the\\s+)?(?:stock|inventory|qty|quantity)\\s+(?:of|for)\\s+(.+)$`)))) return onProduct(db, 'addStock', m[2], m[1]);
  if ((m = s.match(re(`^(?:add|increase|put)\\s+${some}\\s+(?:in|to|into|of)\\s+(.+?)(?:\\s+(?:stock|inventory))?$`))) && findProducts(db, m[2]).length) return onProduct(db, 'addStock', m[2], m[1]);
  if ((m = s.match(re(`^(?:received?|got|restock(?:ed)?)\\s+${some}(?:\\s+of)?\\s+(.+)$`))) && findProducts(db, m[2]).length) return onProduct(db, 'addStock', m[2], m[1]);
  if ((m = s.match(re(`^(?:add|increase)\\s+(?:the\\s+)?stock\\s+(?:of|for|to)\\s+(.+?)\\s+(?:by|with|:)?\\s*(\\d[\\d,.]*)(?:\\s*\\w+)?$`)))) return onProduct(db, 'addStock', m[1], m[2]);
  if ((m = s.match(re(`^(?:remove|reduce|take|take away|subtract|deduct|minus)\\s+${some}\\s+(?:from|of)\\s+(?:(?:the\\s+)?stock\\s+(?:of|for)\\s+)?(.+?)(?:\\s+stock)?$`))) && findProducts(db, m[2]).length) return onProduct(db, 'takeStock', m[2], m[1]);
  if ((m = s.match(/^(?:rename|change\s+(?:the\s+)?name\s+of)\s+(.+?)\s+(?:to|as)\s+(.+)$/i))) return findProducts(db, m[1]).length || !findCreditors(db, m[1]).length ? onProduct(db, 'rename', m[1], m[2].replace(/^["“]|["”]$/g, '')) : onCreditor(db, 'rename', m[1], m[2]);
  if ((m = s.match(re(`^(?:add|record|enter|new|create)\\s+(?:an?\\s+|new\\s+)*expense\\s+(?:of\\s+)?${NUM}(?:\\s+(?:for|on|:))?\\s*(.*)$`))) || (m = s.match(re(`^(?:spent|paid)\\s+${NUM}\\s+(?:for|on)\\s+(.+)$`)))) {
    const amount = rupees(m[1]);
    if (amount && m[2].trim()) return expense(db, amount, m[2].trim());
    return { text: 'What was it for? Type for example: Add expense 200 for tea' };
  }
  if ((m = s.match(/^(?:delete|remove)\s+(?:the\s+)?(?:product|item|sku)?\s*(.+?)(?:\s+from\s+(?:the\s+|my\s+)?(?:inventory|stock|products?)(?:\s+list)?)?$/i))) return onProduct(db, 'delete', m[1]);
  if (/^(?:add|increase|update|change)\s+(?:more\s+|the\s+)?stock$/.test(t)) return { text: 'For which product, and how many? Type for example: Add 50 to stock of Blue Pen' };
  // "add 50 tissue box": a product that exists already, and no price given, means more stock.
  if ((m = s.match(re(`^add\\s+${some}(?:\\s+of)?\\s+(.+)$`))) && !/^(?:new|products?|items?)\b/i.test(m[2]) && readDraft(m[2]).price === undefined && findProducts(db, m[2]).length) return onProduct(db, 'addStock', m[2], m[1]);
  if ((m = s.match(/^(?:add|create|new|make)\s+(?:an?\s+|new\s+)*(employee|cashier|staff|user|supplier|counter|purchase)\b/i))) {
    const [page, label] = /supplier|purchase/i.test(m[1]) ? ['inventory', 'Inventory'] : /counter/i.test(m[1]) ? ['settings', 'Settings'] : ['employees', 'Employees'];
    return { text: `That needs a few details I cannot take here. You can do it on the ${label} page.`, go: { page, label: `Open ${label}` } };
  }
  if ((m = s.match(/^(?:add|create|new|make)\s+(?:an?\s+|new\s+)*(?:product\s+)?category\s+(?:called\s+|named\s+)?(.+)$/i))) {
    const name = m[1].replace(/^["“]|["”]$/g, '').trim();
    if (db.get('SELECT 1 x FROM categories WHERE name = ? COLLATE NOCASE', name)) return { text: `The category ${name} already exists.` };
    return { text: `Add a new product category called ${name}?`, actions: [{ label: 'Add category', steps: [post('/api/admin/categories', { name })], done: `Added the category ${name}.` }] };
  }
  if ((m = s.match(/^(?:add|create|insert|enter|make|new)\b\s*(.*)$/i)) && !/\bback\s*up\b/.test(t)) {
    const rest = m[1].replace(/^(?:(?:a|an|the|this|new|another)\s+)*(?:(?:product|item)s?\b(?:\s+(?:to|in|into|on)\s+(?:the\s+|my\s+)?(?:inventory|stock|product)(?:\s+list)?)?)?\s*[:,-]?\s*/i, '');
    return addProduct(db, readDraft(rest));
  }

  // --- lists and figures
  if (/\bback\s*up\b/.test(t) && !/\brestore\b/.test(t)) return { text: 'Make a backup of all shop data now?', actions: [{ label: 'Make backup', steps: [post('/api/admin/backups', {})], done: 'Done. The backup was saved. You can copy it to a pen drive from Settings → Backups.' }], go: { page: 'settings', arg: 'backups', label: 'Open Settings' } };
  if (/\bout of stock\b|\bno stock\b|\bfinished\b/.test(t)) return listWhere(db, 'out of stock', 'Nothing is out of stock.', (p) => p.track_stock && p.stock_milli <= 0);
  if (/\blow\b.*\bstock\b|\bstock\b.*\blow\b|\brunning (?:low|out)\b|\breorder\b|\bwhat.*\border\b/.test(t)) return listWhere(db, 'low on stock', 'Nothing is low on stock.', (p) => p.track_stock && p.stock_milli <= p.low_stock_milli);
  if (/\b(?:without|no|missing|not set)\b.*\bcost\b/.test(t)) return listWhere(db, 'without a cost price', 'Every product has a cost price.', (p) => !p.purchase_price);
  if (/\b(?:without|no|missing|zero|not set)\b.*\bprices?\b|\bprices?\b.*\b(?:missing|not set)\b/.test(t)) return listWhere(db, 'without a selling price', 'Every product has a selling price.', (p) => !p.selling_price);
  if (/\b(?:best|top|most)\b.*\b(?:sell\w*|sold|products?|items?)\b|\b(?:worst|slow|least)\b.*\b(?:sell\w*|sold|moving)\b|\bnot selling\b/.test(t)) return bestSellers(db, t);
  if (/\b(?:cash|money|amount)\b.*\bdrawers?\b|\bdrawers?\b.*\b(?:cash|money|balance)\b|\bcash\s+(?:in\s+hand|balance|position)\b/.test(t)) return drawers(db);
  if (/\b(?:who|anyone|staff|employees?)\b.*\b(?:working|shift|on duty)\b/.test(t)) {
    const on = db.all('SELECT u.full_name, s.started_at FROM shifts s JOIN users u ON u.id = s.user_id WHERE s.ended_at IS NULL');
    return { text: on.length ? `On shift now: ${on.map((u) => u.full_name).join(', ')}.` : 'Nobody is on shift right now.' };
  }
  if (/\b(?:refunds?|approvals?)\b.*\b(?:waiting|pending)\b|\b(?:waiting|pending)\b.*\b(?:refunds?|approvals?)\b/.test(t)) {
    const n = db.get<{ n: number }>(`SELECT COUNT(*) n FROM refunds WHERE status = 'pending'`)!.n;
    return { text: n ? `${plural(n, 'refund request is', 'refund requests are')} waiting for you.` : 'No refund requests are waiting.', go: { page: 'approvals', label: 'Open Approvals' } };
  }
  if ((m = s.match(/^(?:what(?:'s| is)?\s+(?:the\s+)?|show\s+(?:me\s+)?(?:the\s+)?|tell me\s+(?:the\s+)?)?(?:selling\s+|cost\s+)?(?:price|rate|stock|sku|code|barcode|details?|cost)(?:\s+code)?\s+(?:of|for)\s+(.+)$/i)) || (m = s.match(/^how\s+(?:much\s+(?:is|does|for)|many)\s+(.+?)(?:\s+(?:cost|(?:do|are)\s+.*|is\s+left|left|in\s+stock))?$/i)) || (m = s.match(/^(?:find|search|look\s*up|look\s+for|show(?:\s+me)?\s+(?:the\s+)?(?:product|item))\s+(?:for\s+)?(.+)$/i))) {
    if (!/^(?:products?|items?)$/i.test(m[1]) && !(/^sales?\b/i.test(m[1]))) return onProduct(db, 'show', m[1]);
  }
  if (/\bhow many\b.*\b(?:products?|items?)\b|\b(?:list|show|all)\b.*\b(?:products?|inventory|items)\b/.test(t) && !/\bopen\b/.test(t)) {
    const all = products(db).sort((a, b) => a.name.localeCompare(b.name));
    const value = all.reduce((a, p) => a + (p.track_stock && p.stock_milli > 0 ? Math.round((p.stock_milli * p.purchase_price) / 1000) : 0), 0);
    return { text: `You have ${plural(all.length, 'product')}. Stock value at cost price: ${formatINR(value)}.`, table: productTable(all), go: { page: 'inventory', label: 'Open Inventory' } };
  }
  if ((m = t.match(/^(?:open|go to|take me to|show(?: me)?)\s+(?:the\s+)?(.+?)(?:\s+page)?$/))) { const page = PAGES.find(([r]) => new RegExp(`^(?:${r.source})$`).test(m![1])); if (page) return { text: `Opening ${page[2]}.`, go: { page: page[1], label: page[2] }, context: { kind: 'opened' } }; }
  if (/\b(?:profit|margin|loss)\b/.test(t)) {
    const p = period(t);
    const x = salesTotals(db, p);
    return { text: `For ${p.label}: sales after refunds ${formatINR(x.netSales)}, expenses ${formatINR(x.expenses)}, leaving ${formatINR(x.netSales - x.expenses)} before what the goods cost you.\nI cannot give the true profit, because quick bills do not say which products were sold.` };
  }
  // No verb: "tissue box stock", "paper plate price to 12". Only when the product exists.
  if ((m = s.match(re(`^(.+?)(?:'s)?\\s+(cost\\s+price|cost|selling\\s+price|price|rate|mrp)\\s+(?:is|to|=|at)?\\s*${NUM}$`))) && findProducts(db, m[1]).length) return onProduct(db, /cost/i.test(m[2]) ? 'cost' : 'price', m[1], m[3]);
  if ((m = s.match(/^(.+?)(?:'s)?\s+(?:stock|qty|quantity)\s+(?:is|to|=)?\s*(\d[\d,.]*)$/i)) && findProducts(db, m[1]).length) return onProduct(db, 'setStock', m[1], m[2]);
  if ((m = s.match(/^(.+?)(?:'s)?\s+(?:stock|price|rate|sku|code|cost|details?)$/i)) && findProducts(db, m[1]).length) return onProduct(db, 'show', m[1]);
  if (/\b(?:sales?|sold|sell|revenue|turnover|business|earn(?:ed|ings?)?|collections?|collected|income|expenses?|spent)\b/.test(t)) return sales(db, t);
  return null;
}

export function ask(db: Db, raw: string, ctx: any): Reply {
  const text = raw.trim();
  // A suggested answer that names exactly what to work on.
  const id = Number.isInteger(ctx?.id) ? (ctx.id as number) : null;
  const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
  const OPS: Op[] = ['show', 'price', 'cost', 'setStock', 'addStock', 'takeStock', 'rename', 'sku', 'delete'];
  if (ctx && /^(?:cancel|no|stop|never ?mind|leave it|forget it)\W*$/i.test(text)) return { text: 'Okay, nothing was changed.' };

  if (ctx?.kind === 'newProduct') {
    const d: Draft = ctx.draft && typeof ctx.draft === 'object' ? { ...ctx.draft } : {};
    if (ctx.ask === 'price' && d.price === undefined) {
      const got = readDraft(text);
      const only = text.match(re(`^\\s*(?:it\\s+is\\s+|it's\\s+)?${NUM}\\s*$`));
      const price = only ? rupees(only[1]) : got.price;
      if (price) { const { name: _n, unsure: _u, ...rest } = got; return addProduct(db, only ? { ...d, price } : { ...d, ...rest, price }); }
    } else if (ctx.ask === 'price') return addProduct(db, d);
    else if (!/^(?:add|create|delete|remove|show|list|change|set|update|rename|open|help|check|find|what|who|how)\b/i.test(text)) {
      const got = readDraft(text.replace(/^(?:it\s+is\s+|it's\s+|call\s+it\s+|name\s+(?:is\s+)?)/i, ''));
      return addProduct(db, { ...d, ...got });
    }
  }
  if (ctx?.kind === 'product' && OPS.includes(ctx.op)) {
    const p = id ? products(db).find((x) => x.id === id) : undefined;
    const op = ctx.op as Op;
    if (p && str(ctx.value) !== undefined) return doProduct(db, op, p, str(ctx.value));
    if (p && (op === 'show' || op === 'delete')) return doProduct(db, op, p);
    // Chosen from a list, but the new value was not given yet.
    if (p && text.startsWith(p.sku + ' ')) return doProduct(db, op, p);
    const value = op === 'rename' || op === 'sku' ? text : text.match(re(`^\\s*(?:to\\s+)?${NUM}\\s*(?:pcs|pieces|units?)?\\s*$`))?.[1];
    if (p && value && !(op === 'rename' && command(db, text))) return doProduct(db, op, p, value);
    if (!p && findProducts(db, text).length && !command(db, text)) return onProduct(db, op, text, str(ctx.value));
  }
  if (ctx?.kind === 'creditor' && ['show', 'pay', 'rename'].includes(ctx.op)) {
    const known = id && db.get('SELECT id FROM creditors WHERE id = ?', id);
    if (known && (ctx.op === 'show' || str(ctx.value) !== undefined)) return doCreditor(db, ctx.op, id!, str(ctx.value), str(ctx.method));
    if (known && ctx.op === 'rename') return doCreditor(db, 'rename', id!, text);
    const amount = text.match(re(`^\\s*(?:${NUM}|(all|full))\\s*$`));
    if (known && amount) return doCreditor(db, 'pay', id!, amount[1] ?? amount[2], str(ctx.method));
    if (!known && findCreditors(db, text).length && !command(db, text)) return onCreditor(db, ctx.op, text, str(ctx.value), str(ctx.method));
  }
  if (ctx?.kind === 'expense' && Number.isInteger(ctx.amount) && ctx.amount > 0 && str(ctx.what)) {
    const cat = db.all('SELECT id, name FROM expense_categories WHERE active = 1').find((c) => c.id === ctx.categoryId || c.name.toLowerCase() === text.toLowerCase());
    if (cat) return expense(db, ctx.amount, ctx.what, cat.id);
  }

  const reply = command(db, text);
  if (reply) return reply;
  // Just a name or a code: show what it is.
  if (findCreditors(db, text).length) return onCreditor(db, 'show', text);
  if (findProducts(db, text).length) return onProduct(db, 'show', text);
  return help('Sorry, I did not understand that. I know shop tasks, not general questions.');
}
