import { useMemo, useState } from 'react';
import { ExportButtons, RangePicker, adminApi, rangeQuery, useRange } from './common';
import { Confirm, Field, Modal, MoneyInput, errMsg, toast, useAsync } from '../lib/components';
import { formatINR, formatQty, formatRate, parseQty } from '../../shared/money';
import { downloadFile, fmtDate, fmtDateTime, todayStr } from '../lib/api';

const GST_RATES = [0, 25, 100, 150, 300, 500, 1200, 1800, 2800, 4000];

export function Inventory() {
  const [tab, setTab] = useState<'products' | 'purchases' | 'suppliers'>('products');
  return (
    <div className="page">
      <div className="page-h"><h1>Inventory</h1></div>
      <div className="tabs">
        {[['products', 'Products & stock'], ['purchases', 'Purchases'], ['suppliers', 'Suppliers']].map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k as any)}>{l}</button>)}
      </div>
      {tab === 'products' && <Products />}
      {tab === 'purchases' && <Purchases />}
      {tab === 'suppliers' && <Suppliers />}
    </div>
  );
}

function Products() {
  const [q, setQ] = useState('');
  const [lowOnly, setLowOnly] = useState(false);
  const [showDeleted, setShowDeleted] = useState(false);
  const list = useAsync(() => adminApi.get(`/api/admin/products?q=${encodeURIComponent(q)}${showDeleted ? '&deleted=1' : ''}`), [q, showDeleted]);
  const [del, setDel] = useState<any>(null);
  const [edit, setEdit] = useState<any>(null);
  const [adjust, setAdjust] = useState<any>(null);
  const [history, setHistory] = useState<any>(null);
  const [importing, setImporting] = useState(false);
  const [filling, setFilling] = useState(false);
  const [noPriceOnly, setNoPriceOnly] = useState(false);
  const noPriceCount = showDeleted ? 0 : (list.data ?? []).filter((p: any) => p.selling_price === 0).length;
  const rows = (list.data ?? []).filter((p: any) => (!lowOnly || (p.track_stock && p.active && p.stock_milli <= p.low_stock_milli)) && (!noPriceOnly || p.selling_price === 0));
  const [range] = useRange('today');
  return (
    <>
      <div className="filters">
        <input className="input" placeholder="Search name, SKU or barcode" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 280 }} />
        <label className="check"><input type="checkbox" checked={lowOnly} disabled={showDeleted} onChange={(e) => setLowOnly(e.target.checked)} /> Low stock only</label>
        {noPriceCount > 0 && <label className="check" style={{ color: 'var(--red)' }}><input type="checkbox" checked={noPriceOnly} onChange={(e) => setNoPriceOnly(e.target.checked)} /> No price yet ({noPriceCount})</label>}
        <label className="check"><input type="checkbox" checked={showDeleted} onChange={(e) => { setShowDeleted(e.target.checked); setLowOnly(false); setNoPriceOnly(false); }} /> Show deleted</label>
        <span className="spacer" />
        <ExportButtons type="inventory" range={range} />
        <button className="btn" onClick={() => setImporting(true)}>Import existing stock…</button>
        {!showDeleted && (list.data ?? []).length > 0 && <button className={`btn ${noPriceCount ? 'primary' : ''}`} onClick={() => setFilling(true)}>Fill in prices & stock</button>}
        <button className="btn primary" onClick={() => setEdit({})}>Add product</button>
      </div>
      <div className="panel table-wrap">
        <table className="t">
          <thead><tr><th>SKU</th><th>Product</th><th>Category</th><th className="num">Cost</th><th className="num">Price</th><th>GST</th><th className="num">Stock</th><th /></tr></thead>
          <tbody>
            {rows.map((p: any) => {
              const low = p.track_stock && p.stock_milli <= p.low_stock_milli;
              return (
                <tr key={p.id} style={{ opacity: p.active ? 1 : 0.5 }}>
                  <td className="mono small">{p.deleted_at ? p.deleted_sku : p.sku}</td>
                  <td>{p.name}{p.barcode && <div className="small muted mono">{p.barcode}</div>}</td>
                  <td>{p.category}</td>
                  <td className="num">{formatINR(p.purchase_price)}</td>
                  <td className="num">{p.selling_price > 0 || p.deleted_at ? formatINR(p.selling_price) : <span style={{ color: 'var(--red)', fontWeight: 650 }}>Not set</span>}</td>
                  <td className="small">{p.tax_rate_bp ? `${formatRate(p.tax_rate_bp)} ${p.price_includes_tax ? 'incl.' : 'extra'}` : '—'}</td>
                  <td className="num">{p.track_stock ? <span style={{ color: low ? 'var(--red)' : undefined, fontWeight: low ? 650 : undefined }}>{formatQty(p.stock_milli)} {p.unit}</span> : <span className="faint">not tracked</span>}</td>
                  <td>
                    <div className="row" style={{ justifyContent: 'flex-end' }}>
                      {p.deleted_at ? <>
                        <span className="small muted">Deleted {fmtDate(p.deleted_at.slice(0, 10))}</span>
                        <button className="btn sm ghost" onClick={() => setHistory(p)}>History</button>
                        <button className="btn sm" onClick={async () => { try { await adminApi.post(`/api/admin/products/${p.id}/restore`); toast(`${p.name} restored`, 'ok'); list.reload(); } catch (e) { toast(errMsg(e), 'error'); } }}>Restore</button>
                      </> : <>
                        {p.track_stock ? <button className="btn sm" onClick={() => setAdjust(p)}>Add stock</button> : null}
                        <button className="btn sm ghost" onClick={() => setHistory(p)}>History</button>
                        <button className="btn sm ghost" onClick={() => setEdit(p)}>Edit</button>
                        <button className="btn sm ghost danger" onClick={() => setDel(p)} aria-label={`Delete ${p.name}`}>Delete</button>
                      </>}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {rows.length === 0 && <div className="empty">{showDeleted ? (q ? 'No deleted products match.' : 'No deleted products.') : q || lowOnly ? 'No products match.' : 'No products yet. Inventory is optional: quick billing works without any products.'}</div>}
      </div>
      {edit && <ProductEditor p={edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); list.reload(); }} />}
      {adjust && <Adjust p={adjust} onClose={() => setAdjust(null)} onDone={() => { setAdjust(null); list.reload(); }} />}
      {del && <Confirm title={`Delete ${del.name}?`} danger confirmLabel="Delete product" onClose={() => setDel(null)}
        text={<div className="col" style={{ gap: 8 }}>
          <span>It will be removed from Inventory and from billing (search and barcode).</span>
          {del.track_stock && del.stock_milli !== 0 ? <span className="alert warn">It still has <b>{formatQty(del.stock_milli)} {del.unit}</b> in stock. That stock will no longer be shown.</span> : null}
          <span className="small muted">Past bills and its stock history are kept unchanged. Its SKU and barcode can be used for another product. You can bring it back with "Show deleted" → Restore.</span>
        </div>}
        onConfirm={async () => { await adminApi.post(`/api/admin/products/${del.id}/delete`); toast(`${del.name} deleted`, 'ok'); list.reload(); }} />}
      {importing && <ImportStock onClose={() => setImporting(false)} onDone={() => { setImporting(false); list.reload(); }} />}
      {filling && <FillPrices products={(list.data ?? []).filter((p: any) => !p.deleted_at)} onClose={() => { setFilling(false); list.reload(); }} />}
      {history && <History p={history} onClose={() => setHistory(null)} />}
    </>
  );
}

function ProductEditor({ p, onClose, onDone }: { p: any; onClose: () => void; onDone: () => void }) {
  const isNew = !p.id;
  const cats = useAsync(() => adminApi.get('/api/admin/categories'), []);
  const sups = useAsync(() => adminApi.get('/api/admin/suppliers'), []);
  const [f, setF] = useState({
    sku: p.sku ?? '', barcode: p.barcode ?? '', name: p.name ?? '', categoryId: p.category_id ?? '', supplierId: p.supplier_id ?? '', hsn: p.hsn ?? '', unit: p.unit ?? 'pcs',
    purchasePrice: (p.purchase_price ?? null) as number | null, sellingPrice: (p.selling_price ?? null) as number | null, taxRateBp: p.tax_rate_bp ?? 0,
    priceIncludesTax: p.price_includes_tax === undefined ? true : !!p.price_includes_tax, trackStock: p.track_stock === undefined ? true : !!p.track_stock,
    lowStock: p.low_stock_milli !== undefined ? formatQty(p.low_stock_milli) : '0', openingStock: '0', active: p.active === undefined ? true : !!p.active,
  });
  const [newCat, setNewCat] = useState('');
  const set = (k: Partial<typeof f>) => setF({ ...f, ...k });
  const save = async () => {
    try {
      const body = { ...f, categoryId: f.categoryId || null, supplierId: f.supplierId || null, purchasePrice: f.purchasePrice ?? 0, lowStockMilli: parseQty(f.lowStock) ?? 0, openingStockMilli: parseQty(f.openingStock) ?? 0 };
      if (isNew) await adminApi.post('/api/admin/products', body); else await adminApi.put(`/api/admin/products/${p.id}`, body);
      toast('Product saved', 'ok');
      onDone();
    } catch (e) { toast(errMsg(e), 'error'); }
  };
  return (
    <Modal title={isNew ? 'Add product' : `Edit ${p.name}`} size="wide" onClose={onClose} footer={<>
      {!isNew && <label className="check" style={{ marginRight: 'auto' }}><input type="checkbox" checked={f.active} onChange={(e) => set({ active: e.target.checked })} /> Active (can be sold)</label>}
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={!f.sku.trim() || !f.name.trim() || f.sellingPrice === null} onClick={save}>Save</button>
    </>}>
      <div className="grid3">
        <Field label="Product name" className="" ><input className="input" autoFocus value={f.name} onChange={(e) => set({ name: e.target.value })} /></Field>
        <Field label="SKU / item code"><input className="input mono" value={f.sku} onChange={(e) => set({ sku: e.target.value })} /></Field>
        <Field label="Barcode (optional)" hint="Scan it into this box"><input className="input mono" value={f.barcode} onChange={(e) => set({ barcode: e.target.value })} /></Field>
        <Field label="Category">
          <div className="row">
            <select className="select" value={f.categoryId} onChange={(e) => set({ categoryId: e.target.value })}><option value="">None</option>{(cats.data ?? []).map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          </div>
        </Field>
        <Field label="New category">
          <div className="row"><input className="input" value={newCat} onChange={(e) => setNewCat(e.target.value)} /><button className="btn sm" disabled={!newCat.trim()} onClick={async () => { try { const r = await adminApi.post('/api/admin/categories', { name: newCat }); setNewCat(''); cats.reload(); set({ categoryId: r.id }); } catch (e) { toast(errMsg(e), 'error'); } }}>Add</button></div>
        </Field>
        <Field label="Supplier"><select className="select" value={f.supplierId} onChange={(e) => set({ supplierId: e.target.value })}><option value="">None</option>{(sups.data ?? []).map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        <Field label="Purchase price (cost)"><MoneyInput value={f.purchasePrice} onChange={(v) => set({ purchasePrice: v })} /></Field>
        <Field label="Selling price"><MoneyInput value={f.sellingPrice} onChange={(v) => set({ sellingPrice: v })} /></Field>
        <Field label="Unit"><select className="select" value={f.unit} onChange={(e) => set({ unit: e.target.value })}>{['pcs', 'kg', 'g', 'L', 'ml', 'm', 'box', 'pack', 'dozen', 'pair'].map((u) => <option key={u}>{u}</option>)}</select></Field>
        <Field label="GST rate"><select className="select" value={f.taxRateBp} onChange={(e) => set({ taxRateBp: Number(e.target.value) })}>{GST_RATES.map((r) => <option key={r} value={r}>{r === 0 ? 'Nil / exempt' : formatRate(r)}</option>)}</select></Field>
        <Field label="Selling price is"><select className="select" value={f.priceIncludesTax ? '1' : '0'} onChange={(e) => set({ priceIncludesTax: e.target.value === '1' })}><option value="1">Inclusive of GST (MRP style)</option><option value="0">Exclusive: GST added on top</option></select></Field>
        <Field label="HSN / SAC code"><input className="input mono" value={f.hsn} onChange={(e) => set({ hsn: e.target.value })} /></Field>
      </div>
      <div className="grid3">
        <label className="check"><input type="checkbox" checked={f.trackStock} onChange={(e) => set({ trackStock: e.target.checked })} /> Track stock for this product</label>
        {f.trackStock && <Field label="Low stock alert at"><input className="input" value={f.lowStock} onChange={(e) => set({ lowStock: e.target.value })} /></Field>}
        {f.trackStock && isNew && <Field label="Opening stock"><input className="input" value={f.openingStock} onChange={(e) => set({ openingStock: e.target.value })} /></Field>}
      </div>
      {!isNew && <p className="small muted">To change stock, use Adjust or record a purchase. Every change is kept in the history.</p>}
    </Modal>
  );
}

/**
 * Load the shop's existing stock from Excel / CSV / rows pasted from Excel.
 * Step 1 checks every row and shows what will happen; step 2 imports, only when no row has a problem.
 */
function ImportStock({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [file, setFile] = useState<{ name: string; base64: string } | null>(null);
  const [text, setText] = useState('');
  const [existing, setExisting] = useState<'add' | 'set'>('add');
  const [check, setCheck] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const source = () => (file ? { fileName: file.name, fileBase64: file.base64 } : { text });
  const run = async (apply: boolean) => {
    setBusy(true);
    try {
      const r = await adminApi.post('/api/admin/products/import', { ...source(), existing, apply });
      if (apply) {
        toast(`Imported: ${r.counts.create} new product(s), ${r.counts.add + r.counts.set} stock update(s).${r.noPrice ? ` ${r.noPrice} have no selling price yet: use "Fill in prices & stock".` : ''}`, 'ok');
        onDone();
      } else setCheck(r);
    } catch (e) { toast(errMsg(e), 'error'); }
    setBusy(false);
  };
  const pick = (f: File | undefined) => {
    setCheck(null);
    if (!f) { setFile(null); return; }
    if (f.size > 15 * 1024 * 1024) { toast('The file is larger than 15 MB', 'error'); return; }
    const rd = new FileReader();
    rd.onload = () => setFile({ name: f.name, base64: String(rd.result).split(',')[1] ?? '' });
    rd.readAsDataURL(f);
  };
  const ACTION: Record<string, [string, string]> = {
    create: ['New product', 'green'], add: ['Stock added', 'green'], set: ['Stock replaced', 'amber'], unchanged: ['No change', 'grey'], skip: ['Skipped', 'grey'], error: ['Problem', 'red'],
  };
  const c = check?.counts;
  const ready = check?.ok && !busy;
  return (
    <Modal title="Import existing stock" size="wide" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn" disabled={busy || (!file && !text.trim())} onClick={() => run(false)} data-testid="import-check">{busy && !check ? 'Checking…' : 'Check'}</button>
      <button className="btn primary" disabled={!ready} onClick={() => run(true)} data-testid="import-apply">
        {c ? `Import ${c.create + c.add + c.set} product${c.create + c.add + c.set === 1 ? '' : 's'}` : 'Import'}
      </button>
    </>}>
      <ol className="small" style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 4 }}>
        <li>Download the template, or use your own sheet with columns such as <b>Product name</b>, <b>Selling price</b> and <b>Stock</b> (also understood: Item, MRP, Price, Qty, Quantity, GST %, HSN, SKU, Barcode, Category, Unit, Cost). Only the product name is required: a list of names and SKUs without prices also works, and you fill in prices and stock afterwards.</li>
        <li>Choose the file (Excel .xlsx or CSV), <b>or</b> select the rows in Excel (with the heading row), copy, and paste below.</li>
        <li>Press <b>Check</b>. Nothing is saved until you press <b>Import</b>, and only when every row is correct.</li>
      </ol>
      <div className="row wrap">
        <button className="btn sm" onClick={() => downloadFile(adminApi, '/api/admin/products/import-template', 'shoppos-stock-template.xlsx').catch((e) => toast(errMsg(e), 'error'))}>Download Excel template</button>
        <button className="btn sm ghost" onClick={() => downloadFile(adminApi, '/api/admin/products/import-template?format=csv', 'shoppos-stock-template.csv').catch((e) => toast(errMsg(e), 'error'))}>CSV template</button>
      </div>
      <div className="grid2">
        <Field label="File (Excel .xlsx or CSV)">
          <input className="input" type="file" accept=".xlsx,.csv,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => { pick(e.target.files?.[0]); }} style={{ paddingTop: 6 }} />
        </Field>
        <Field label="…or paste rows copied from Excel">
          <textarea className="textarea mono" style={{ minHeight: 36, fontSize: 12 }} value={text} disabled={!!file} onChange={(e) => { setText(e.target.value); setCheck(null); }} placeholder="Product name&#9;Selling price&#9;Stock" />
        </Field>
      </div>
      <Field label="Products that already exist in ShopPOS">
        <div className="seg">
          <button className={existing === 'add' ? 'on' : ''} onClick={() => { setExisting('add'); setCheck(null); }}>Add the quantity to their stock</button>
          <button className={existing === 'set' ? 'on' : ''} onClick={() => { setExisting('set'); setCheck(null); }}>Replace stock with the counted quantity</button>
        </div>
      </Field>
      {check?.error && <div className="alert error">{check.error}</div>}
      {check && !check.error && (
        <>
          <div className="row wrap" data-testid="import-summary">
            {c.create > 0 && <span className="badge green">{c.create} new</span>}
            {c.add > 0 && <span className="badge green">{c.add} stock added</span>}
            {c.set > 0 && <span className="badge amber">{c.set} stock replaced</span>}
            {c.unchanged > 0 && <span className="badge grey">{c.unchanged} unchanged</span>}
            {c.skip > 0 && <span className="badge grey">{c.skip} example rows skipped</span>}
            {check.noPrice > 0 && <span className="badge amber">{check.noPrice} without a selling price (fill in after importing; they cannot be billed until then)</span>}
            {c.error > 0 && <span className="badge red">{c.error} with problems — fix them in the file and check again</span>}
            {check.ignoredHeadings.length > 0 && <span className="small muted">Columns not used: {check.ignoredHeadings.join(', ')}</span>}
          </div>
          {check.skippedSheets?.length > 0 && <div className="alert warn small">Sheets not read (no product headings): {check.skippedSheets.join(' · ')}</div>}
          <div className="table-wrap" style={{ maxHeight: 300, border: '1px solid var(--line)', borderRadius: 8 }}>
            <table className="t">
              <thead><tr><th>Row</th><th>Product</th><th>SKU</th><th className="num">Stock now</th><th className="num">After import</th><th>What happens</th></tr></thead>
              <tbody>{check.rows.map((r: any, i: number) => (
                <tr key={i}>
                  <td className="small muted" style={{ whiteSpace: 'nowrap' }}>{r.where ?? r.line}</td><td>{r.name}</td><td className="mono small">{r.sku || <span className="faint">auto</span>}</td>
                  <td className="num">{r.currentMilli === null ? '—' : formatQty(r.currentMilli)}</td>
                  <td className="num">{r.newMilli === null ? '—' : formatQty(r.newMilli)}</td>
                  <td><span className={`badge ${ACTION[r.action][1]}`}>{ACTION[r.action][0]}</span> <span className="small" style={{ color: r.action === 'error' ? 'var(--red)' : 'var(--muted)' }}>{r.message}</span></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </>
      )}
    </Modal>
  );
}

/**
 * One screen to type cost, selling price and stock for many products (for example after importing a product list
 * without prices). Enter saves the row and moves to the next one.
 */
function FillPrices({ products, onClose }: { products: any[]; onClose: () => void }) {
  const missing = products.filter((p) => p.selling_price === 0).length;
  const [onlyMissing, setOnlyMissing] = useState(missing > 0);
  const [q, setQ] = useState('');
  // The rows shown are fixed when the screen opens (or a filter changes), so a saved row does not jump away.
  // In SKU order (01, 02, … 10 — numbers compared as numbers), like a printed product list.
  const base = useMemo(() => products.filter((p) => !onlyMissing || p.selling_price === 0)
    .sort((a, b) => String(a.sku).localeCompare(String(b.sku), undefined, { numeric: true, sensitivity: 'base' })), [products, onlyMissing]);
  const shown = base.filter((p) => !q.trim() || p.name.toLowerCase().includes(q.trim().toLowerCase()) || String(p.sku).toLowerCase().includes(q.trim().toLowerCase()));
  type Edit = { cost: number | null; sell: number | null; stock: string; state: 'idle' | 'saving' | 'saved' | 'error'; msg: string; saved: any };
  const [edits, setEdits] = useState<Record<number, Edit>>({});
  const initial = (p: any): Edit => ({
    cost: p.purchase_price > 0 ? p.purchase_price : null, sell: p.selling_price > 0 ? p.selling_price : null,
    stock: p.track_stock && p.stock_milli !== 0 ? formatQty(p.stock_milli) : '', state: 'idle', msg: '', saved: p,
  });
  const get = (p: any) => edits[p.id] ?? initial(p);
  const put = (p: any, k: Partial<Edit>) => setEdits((e) => ({ ...e, [p.id]: { ...(e[p.id] ?? initial(p)), ...k } }));
  const changes = (p: any) => {
    const e = get(p);
    const was = e.saved;
    const body: Record<string, number> = {};
    if (e.cost !== null && e.cost !== was.purchase_price) body.purchasePrice = e.cost;
    if (e.sell !== null && e.sell !== was.selling_price) body.sellingPrice = e.sell;
    if (e.stock.trim()) {
      const v = parseQty(e.stock.replace(/,/g, ''));
      if (v === null) return { error: 'Stock is not a valid quantity' };
      if (v !== was.stock_milli) body.stockMilli = v;
    }
    return { body };
  };
  const dirty = shown.filter((p) => { const c = changes(p); return 'error' in c || Object.keys(c.body!).length > 0; });
  const focusNext = (p: any) => {
    const i = shown.findIndex((x) => x.id === p.id);
    const next = shown[i + 1];
    if (next) (document.getElementById(`fill-sell-${next.id}`) as HTMLInputElement | null)?.focus();
  };
  const save = async (p: any, move: boolean): Promise<boolean> => {
    const c = changes(p);
    if ('error' in c) { put(p, { state: 'error', msg: c.error! }); return false; }
    if (Object.keys(c.body!).length === 0) { if (move) focusNext(p); return true; }
    if (c.body!.sellingPrice === 0) { put(p, { state: 'error', msg: 'Selling price must be more than zero' }); return false; }
    put(p, { state: 'saving', msg: '' });
    try {
      const r = await adminApi.post(`/api/admin/products/${p.id}/fill`, c.body);
      put(p, { state: 'saved', msg: '', saved: { ...get(p).saved, ...r.product } });
      if (move) focusNext(p);
      return true;
    } catch (e) { put(p, { state: 'error', msg: errMsg(e) }); return false; }
  };
  const saveAll = async () => {
    let ok = 0, bad = 0;
    for (const p of dirty) (await save(p, false)) ? ok++ : bad++;
    toast(bad ? `${ok} saved, ${bad} with a problem (shown in red)` : `${ok} product(s) saved`, bad ? 'error' : 'ok');
  };
  const doneCount = Object.values(edits).filter((e) => e.state === 'saved').length;
  return (
    <Modal title="Fill in prices & stock" size="wide" onClose={onClose} footer={<>
      <span className="small muted" style={{ marginRight: 'auto' }}>{doneCount ? `${doneCount} saved` : 'Type, then press Enter to save a row and go to the next one.'}</span>
      <button className="btn" onClick={onClose}>Close</button>
      <button className="btn primary" disabled={dirty.length === 0} onClick={saveAll} data-testid="fill-save-all">Save {dirty.length || ''} changed</button>
    </>}>
      <div className="filters" style={{ margin: 0 }}>
        <input className="input" placeholder="Search name or SKU" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 240 }} />
        <label className="check"><input type="checkbox" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} /> Only products with no price yet ({missing} when opened)</label>
      </div>
      <p className="small muted" style={{ margin: 0 }}>Cost price is optional. Stock is the quantity in the shop now (leave empty to keep it as it is). Every stock change is kept in the product's history.</p>
      <div className="table-wrap" style={{ maxHeight: '58vh', border: '1px solid var(--line)', borderRadius: 8 }}>
        <table className="t">
          <thead><tr><th>SKU</th><th>Product</th><th style={{ width: 120 }}>Cost price</th><th style={{ width: 120 }}>Selling price</th><th style={{ width: 110 }}>Stock</th><th style={{ width: 130 }} /></tr></thead>
          <tbody>{shown.map((p) => {
            const e = get(p);
            const enter = () => { void save(p, true); };
            return (
              <tr key={p.id} data-testid={`fill-row-${p.sku}`}>
                <td className="mono small">{p.sku}</td>
                <td>{p.name}</td>
                <td><MoneyInput value={e.cost} onChange={(v) => put(p, { cost: v, state: 'idle' })} onEnter={enter} placeholder="—" ariaLabel={`Cost price of ${p.name}`} /></td>
                <td><MoneyInput id={`fill-sell-${p.id}`} value={e.sell} onChange={(v) => put(p, { sell: v, state: 'idle' })} onEnter={enter} placeholder="Required" ariaLabel={`Selling price of ${p.name}`} /></td>
                <td>{p.track_stock
                  ? <input className="input num" inputMode="decimal" value={e.stock} onChange={(ev) => put(p, { stock: ev.target.value, state: 'idle' })} onKeyDown={(ev) => { if (ev.key === 'Enter') enter(); }} placeholder="0" aria-label={`Stock of ${p.name}`} />
                  : <span className="faint small">not tracked</span>}</td>
                <td>
                  {e.state === 'saved' ? <span className="badge green">Saved</span>
                    : e.state === 'saving' ? <span className="small muted">Saving…</span>
                    : <button className="btn sm" onClick={() => save(p, false)}>Save</button>}
                  {e.state === 'error' && <div className="small" style={{ color: 'var(--red)' }}>{e.msg}</div>}
                </td>
              </tr>
            );
          })}</tbody>
        </table>
        {shown.length === 0 && <div className="empty">{onlyMissing ? 'Every product has a selling price.' : 'No products match.'}</div>}
      </div>
    </Modal>
  );
}

function Adjust({ p, onClose, onDone }: { p: any; onClose: () => void; onDone: () => void }) {
  const [mode, setMode] = useState<'set' | 'delta'>('delta');
  const [qty, setQty] = useState('');
  const [reason, setReason] = useState('');
  return (
    <Modal title={`Stock · ${p.name}`} size="narrow" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={!qty || reason.trim().length < 3} onClick={async () => {
        const neg = qty.trim().startsWith('-');
        const v = parseQty(qty.replace('-', ''));
        if (v === null) { toast('Enter a valid quantity', 'error'); return; }
        try {
          const r = await adminApi.post(`/api/admin/products/${p.id}/adjust`, mode === 'set' ? { newQtyMilli: v, reason } : { deltaMilli: neg ? -v : v, reason });
          toast(`Stock is now ${formatQty(r.balance)}`, 'ok');
          onDone();
        } catch (e) { toast(errMsg(e), 'error'); }
      }}>Save</button>
    </>}>
      <p>Current stock: <b>{formatQty(p.stock_milli)} {p.unit}</b></p>
      <div className="seg"><button className={mode === 'delta' ? 'on' : ''} onClick={() => setMode('delta')}>Add / remove</button><button className={mode === 'set' ? 'on' : ''} onClick={() => setMode('set')}>Set counted quantity</button></div>
      <Field label={mode === 'set' ? 'Counted quantity' : 'Quantity to add (use − to remove)'}><input className="input" value={qty} onChange={(e) => setQty(e.target.value)} autoFocus /></Field>
      <Field label="Reason"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. existing stock, stock count, damaged" /></Field>
    </Modal>
  );
}

function History({ p, onClose }: { p: any; onClose: () => void }) {
  const h = useAsync(() => adminApi.get(`/api/admin/products/${p.id}/movements`), [p.id]);
  return (
    <Modal title={`Stock history · ${p.name}`} size="wide" onClose={onClose}>
      <table className="t">
        <thead><tr><th>When</th><th>Type</th><th className="num">Change</th><th className="num">Balance</th><th>Reference</th><th>By</th></tr></thead>
        <tbody>{(h.data ?? []).map((m: any) => <tr key={m.id}><td>{fmtDateTime(m.created_at)}</td><td>{m.type}</td><td className="num" style={{ color: m.qty_milli < 0 ? 'var(--red)' : 'var(--green)' }}>{m.qty_milli > 0 ? '+' : ''}{formatQty(m.qty_milli)}</td><td className="num">{formatQty(m.balance_after)}</td><td>{m.reason}</td><td>{m.user_name}</td></tr>)}</tbody>
      </table>
      {h.data?.length === 0 && <div className="empty">No stock movements.</div>}
    </Modal>
  );
}

function Purchases() {
  const [range, setRange] = useRange('month');
  const list = useAsync(() => adminApi.get(`/api/admin/purchases?${rangeQuery(range)}`), [range.from, range.to]);
  const [adding, setAdding] = useState(false);
  return (
    <>
      <div className="filters"><RangePicker value={range} onChange={setRange} /><span className="spacer" /><button className="btn primary" onClick={() => setAdding(true)}>Record purchase</button></div>
      <div className="panel table-wrap">
        <table className="t">
          <thead><tr><th>Date</th><th>Supplier</th><th>Invoice</th><th>Items</th><th className="num">Total</th><th>By</th></tr></thead>
          <tbody>{(list.data ?? []).map((p: any) => <tr key={p.id}><td>{fmtDate(p.purchase_date)}</td><td>{p.supplier || '—'}</td><td>{p.invoice_no}</td><td className="small">{p.items.map((i: any) => `${i.name} × ${formatQty(i.qty_milli)}`).join(', ')}</td><td className="num">{formatINR(p.total)}</td><td>{p.user_name}</td></tr>)}</tbody>
        </table>
        {list.data?.length === 0 && <div className="empty">No purchases recorded in this period.</div>}
      </div>
      {adding && <NewPurchase onClose={() => setAdding(false)} onDone={() => { setAdding(false); list.reload(); }} />}
    </>
  );
}

function NewPurchase({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const products = useAsync(() => adminApi.get('/api/admin/products'), []);
  const sups = useAsync(() => adminApi.get('/api/admin/suppliers'), []);
  const [f, setF] = useState({ supplierId: '', invoiceNo: '', date: todayStr(), note: '', updateCost: true });
  const [lines, setLines] = useState<{ productId: string; qty: string; cost: number | null }[]>([{ productId: '', qty: '1', cost: null }]);
  const total = lines.reduce((a, l) => a + Math.round(((parseQty(l.qty) ?? 0) * (l.cost ?? 0)) / 1000), 0);
  const setLine = (i: number, k: Partial<(typeof lines)[0]>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...k } : l)));
  return (
    <Modal title="Record a purchase (stock received)" size="wide" onClose={onClose} footer={<>
      <span className="muted" style={{ marginRight: 'auto' }}>Total {formatINR(total)}</span>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={lines.some((l) => !l.productId || !parseQty(l.qty) || l.cost === null)} onClick={async () => {
        try {
          await adminApi.post('/api/admin/purchases', { ...f, supplierId: f.supplierId || null, items: lines.map((l) => ({ productId: Number(l.productId), qtyMilli: parseQty(l.qty), unitCost: l.cost })) });
          toast('Purchase recorded and stock updated', 'ok');
          onDone();
        } catch (e) { toast(errMsg(e), 'error'); }
      }}>Save purchase</button>
    </>}>
      <div className="grid4">
        <Field label="Supplier"><select className="select" value={f.supplierId} onChange={(e) => setF({ ...f, supplierId: e.target.value })}><option value="">—</option>{(sups.data ?? []).map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        <Field label="Supplier invoice no"><input className="input" value={f.invoiceNo} onChange={(e) => setF({ ...f, invoiceNo: e.target.value })} /></Field>
        <Field label="Date"><input type="date" className="input" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        <label className="check" style={{ alignSelf: 'end', height: 36 }}><input type="checkbox" checked={f.updateCost} onChange={(e) => setF({ ...f, updateCost: e.target.checked })} /> Update product cost</label>
      </div>
      {lines.map((l, i) => (
        <div key={i} className="row" style={{ alignItems: 'flex-end' }}>
          <Field label="Product" className="grow"><select className="select" value={l.productId} onChange={(e) => { const p = products.data?.find((x: any) => String(x.id) === e.target.value); setLine(i, { productId: e.target.value, cost: p?.purchase_price ?? l.cost }); }}><option value="">Choose…</option>{(products.data ?? []).filter((p: any) => p.active).map((p: any) => <option key={p.id} value={p.id}>{p.name} ({p.sku})</option>)}</select></Field>
          <Field label="Quantity"><input className="input" style={{ width: 100 }} value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} /></Field>
          <Field label="Cost per unit"><MoneyInput value={l.cost} onChange={(v) => setLine(i, { cost: v })} /></Field>
          <button className="btn ghost" disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, j) => j !== i))}>✕</button>
        </div>
      ))}
      <div><button className="btn sm" onClick={() => setLines([...lines, { productId: '', qty: '1', cost: null }])}>+ Add line</button></div>
    </Modal>
  );
}

function Suppliers() {
  const list = useAsync(() => adminApi.get('/api/admin/suppliers'), []);
  const [edit, setEdit] = useState<any>(null);
  return (
    <>
      <div className="filters"><span className="spacer" /><button className="btn primary" onClick={() => setEdit({})}>Add supplier</button></div>
      <div className="panel table-wrap">
        <table className="t">
          <thead><tr><th>Name</th><th>Phone</th><th>Email</th><th>GSTIN</th><th>Address</th><th /></tr></thead>
          <tbody>{(list.data ?? []).map((s: any) => <tr key={s.id} style={{ opacity: s.active ? 1 : 0.5 }}><td>{s.name}</td><td>{s.phone}</td><td>{s.email}</td><td className="mono small">{s.gstin}</td><td className="small">{s.address}</td><td><button className="btn sm ghost" onClick={() => setEdit(s)}>Edit</button></td></tr>)}</tbody>
        </table>
        {list.data?.length === 0 && <div className="empty">No suppliers yet.</div>}
      </div>
      {edit && <SupplierEditor s={edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); list.reload(); }} />}
    </>
  );
}

function SupplierEditor({ s, onClose, onDone }: { s: any; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ name: s.name ?? '', phone: s.phone ?? '', email: s.email ?? '', gstin: s.gstin ?? '', address: s.address ?? '', active: s.active === undefined ? true : !!s.active });
  return (
    <Modal title={s.id ? 'Edit supplier' : 'Add supplier'} onClose={onClose} footer={<>
      {s.id && <label className="check" style={{ marginRight: 'auto' }}><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Active</label>}
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={!f.name.trim()} onClick={async () => {
        try { if (s.id) await adminApi.put(`/api/admin/suppliers/${s.id}`, f); else await adminApi.post('/api/admin/suppliers', f); onDone(); } catch (e) { toast(errMsg(e), 'error'); }
      }}>Save</button>
    </>}>
      <div className="grid2">
        <Field label="Name"><input className="input" autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Phone"><input className="input" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label="Email"><input className="input" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label="GSTIN"><input className="input mono" maxLength={15} value={f.gstin} onChange={(e) => setF({ ...f, gstin: e.target.value.toUpperCase() })} /></Field>
      </div>
      <Field label="Address"><textarea className="textarea" value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
    </Modal>
  );
}
