import { useEffect, useMemo, useRef, useState } from 'react';
import { Field, MoneyInput, Modal, errMsg, toast } from '../lib/components';
import { DiscountField, PaymentFields, SplitDialog, singlePayment, skipReceiptAfterQrBill, useBillDiscount, usePaymentState, useSubmitSale, type PaymentLine } from './payment';
import { posApi, usePos } from './context';
import { LastBill } from './QuickBill';
import { billCompleted, saveBill, type CartLine, type OpenBill } from './openBills';
import { calcBill, spreadBillDiscount, type LineInput } from '../../shared/billing';
import { formatINR, formatQty, formatRate, parseQty } from '../../shared/money';

/** One open bill. It starts from what its tab remembers (bill0) and reports every change back to it. */
export function Itemized({ bill0, lastSale }: { bill0: OpenBill; lastSale: any }) {
  const { boot, can } = usePos();
  const [q, setQ] = useState('');
  const [results, setResults] = useState<any[]>([]);
  const [sel, setSel] = useState(0);
  const [lines, setLines] = useState<CartLine[]>(bill0.lines);
  const [custom, setCustom] = useState(false);
  const [customer, setCustomer] = useState(bill0.customer);
  const [interstate, setInterstate] = useState(bill0.interstate);
  const [showCustomer, setShowCustomer] = useState(!!(bill0.customer.name || bill0.customer.phone));
  const [split, setSplit] = useState(false);
  const pay = usePaymentState(bill0.pay);
  const searchRef = useRef<HTMLInputElement>(null);
  const paidRef = useRef<HTMLInputElement>(null);
  const { submit, busy } = useSubmitSale(bill0.saleKey);
  const gst = boot.shop.gstRegistered;

  useEffect(() => { searchRef.current?.focus(); }, []);
  useEffect(() => {
    if (!q.trim()) { setResults([]); return; }
    const t = setTimeout(() => posApi.get(`/api/pos/products?q=${encodeURIComponent(q.trim())}`).then((r) => { setResults(r); setSel(0); }).catch(() => {}), 120);
    return () => clearTimeout(t);
  }, [q]);

  const add = (p: any) => {
    if (!(p.selling_price > 0)) {
      toast(`"${p.name}" has no selling price yet. Ask the owner to set it in Inventory.`, 'error');
      setQ('');
      searchRef.current?.focus();
      return;
    }
    setLines((ls) => {
      const i = ls.findIndex((l) => l.productId === p.id);
      if (i >= 0) {
        const cur = parseQty(ls[i].qtyText) ?? 0;
        return ls.map((l, j) => (j === i ? { ...l, qtyText: formatQty(cur + 1000) } : l));
      }
      return [...ls, {
        key: `${p.id}-${Date.now()}`, productId: p.id, name: p.name, sku: p.sku, unit: p.unit, unitPrice: p.selling_price, qtyText: '1', discount: 0,
        taxRateBp: gst ? p.tax_rate_bp : 0, priceIncludesTax: !!p.price_includes_tax, stock: p.stock_milli,
      }];
    });
    setQ('');
    setResults([]);
    searchRef.current?.focus();
  };

  // A bill may have waited a while: take over prices the owner changed meanwhile, as the server would charge them.
  useEffect(() => {
    let alive = true;
    for (const l of bill0.lines) {
      if (!l.productId || !l.sku) continue;
      posApi.get(`/api/pos/products/barcode/${encodeURIComponent(l.sku)}`).then((p) => {
        if (!alive || p.id !== l.productId || (p.selling_price === l.unitPrice && !!p.price_includes_tax === l.priceIncludesTax && (gst ? p.tax_rate_bp : 0) === l.taxRateBp)) return;
        if (!(p.selling_price > 0)) return;
        setLines((ls) => ls.map((x) => (x.key === l.key ? { ...x, unitPrice: p.selling_price, priceIncludesTax: !!p.price_includes_tax, taxRateBp: gst ? p.tax_rate_bp : 0 } : x)));
        if (p.selling_price !== l.unitPrice) toast(`The price of ${l.name} is now ${formatINR(p.selling_price)} (it was ${formatINR(l.unitPrice)}).`);
      }).catch(() => {});
    }
    return () => { alive = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const onSearchEnter = async () => {
    if (results[sel]) { add(results[sel]); return; }
    const code = q.trim();
    if (!code) { if (lines.length) (pay.kind === 'cash' ? paidRef.current?.focus() : complete()); return; }
    try { add(await posApi.get(`/api/pos/products/barcode/${encodeURIComponent(code)}`)); } catch (e) { toast(errMsg(e), 'error'); setQ(''); }
  };

  const disc = useBillDiscount(bill0.discount);
  const bill = useMemo(() => {
    const inputs: LineInput[] = [];
    for (const l of lines) {
      const qty = parseQty(l.qtyText);
      if (!qty) return { error: `Check the quantity for ${l.name}` };
      inputs.push({ name: l.name, unitPrice: l.unitPrice, qtyMilli: qty, discount: l.discount, taxRateBp: l.taxRateBp, priceIncludesTax: l.priceIncludesTax });
    }
    if (!inputs.length) return { error: 'Add items to the bill' };
    let before: number | undefined;
    try {
      const opts = { interstate: gst && interstate, roundToRupee: boot.billing.roundToRupee };
      // Same calculation as the server: the bill discount is spread over the lines before GST.
      before = calcBill(inputs, { ...opts, roundToRupee: false }).total;
      const billDiscount = disc.paise(before);
      return { result: calcBill(spreadBillDiscount(inputs, billDiscount, opts.interstate), opts), billDiscount, before };
    } catch (e) {
      return { error: errMsg(e), before };
    }
  }, [lines, interstate, gst, boot.billing.roundToRupee, disc]);

  const total = bill.result?.total ?? null;

  useEffect(() => {
    saveBill(boot.user.id, bill0.id, {
      lines, customer, interstate, total, discount: { mode: disc.mode, amount: disc.amount, percent: disc.percent },
      pay: { method: pay.method, paid: pay.paid, reference: pay.reference, qrBillTotal: pay.qrBillTotal, creditor: pay.creditor },
    });
  }, [lines, customer, interstate, total, disc.mode, disc.amount, disc.percent, pay.method, pay.paid, pay.reference, pay.qrBillTotal, pay.creditor]); // eslint-disable-line react-hooks/exhaustive-deps

  const billBody = () => ({
    mode: 'itemized',
    items: lines.map((l) => (l.productId
      ? { productId: l.productId, qtyMilli: parseQty(l.qtyText), discount: l.discount }
      : { name: l.name, unitPrice: l.unitPrice, qtyMilli: parseQty(l.qtyText), discount: l.discount, taxRateBp: l.taxRateBp, priceIncludesTax: true })),
    customer,
    interstate: gst && interstate,
    billDiscount: bill.billDiscount || undefined,
  });

  const finish = async (payments: PaymentLine[], creditorId?: number) => {
    if (bill0.saving.current) return; // still being saved from before this tab was reopened
    bill0.saving.current = true;
    const sale = await submit({ ...billBody(), payments, creditorId }, { skipAutoPrint: payments.length === 1 && skipReceiptAfterQrBill(pay, total, boot.upi.printReceiptAfterQrBill) });
    bill0.saving.current = false;
    if (sale) billCompleted(boot.user.id, bill0.id); // its tab makes way for an empty one
  };

  const complete = () => {
    if (bill.error) { toast(bill.error, 'error'); return; }
    const r = singlePayment(total, pay);
    if (r.error) { toast(r.error, 'error'); return; }
    void finish(r.payments!, pay.credit ? pay.creditor?.id : undefined);
  };

  const setLine = (k: string, patch: Partial<CartLine>) => setLines((ls) => ls.map((l) => (l.key === k ? { ...l, ...patch } : l)));
  const r = bill.result;

  return (
    <div className="itemized">
      <div className="cart">
        <div className="cart-search">
          <div className="row">
            <input ref={searchRef} className="input" style={{ height: 42, fontSize: 15 }} placeholder="Search product name or SKU, or scan a barcode…" value={q} aria-label="Search products"
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); void onSearchEnter(); }
                else if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(s + 1, results.length - 1)); }
                else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); }
              }} />
            <button className="btn" onClick={() => setCustom(true)}>+ Item not in list</button>
          </div>
          {results.length > 0 && (
            <div className="results">
              {results.map((p, i) => (
                <div key={p.id} className={`result ${i === sel ? 'on' : ''}`} onMouseDown={(e) => { e.preventDefault(); add(p); }}>
                  <div className="grow"><div style={{ fontWeight: 560 }}>{p.name}</div><div className="small muted">{p.sku}{p.category ? ` · ${p.category}` : ''}{p.stock_milli !== undefined && p.track_stock ? ` · stock ${formatQty(p.stock_milli)} ${p.unit}` : ''}</div></div>
                  <span className="num">{p.selling_price > 0 ? formatINR(p.selling_price) : <span style={{ color: 'var(--red)' }}>No price</span>}</span>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="cart-lines">
          {lines.length === 0 ? (
            <div className="col" style={{ gap: 16 }}>
              <div className="empty">Search or scan to add items. Barcode scanners work like a keyboard: scan, and the item is added.</div>
              {lastSale && <div style={{ maxWidth: 360, margin: '0 auto', width: '100%' }}><LastBill sale={lastSale} /></div>}
            </div>
          ) : (
            <table className="t">
              <thead><tr><th>Item</th><th className="num">Price</th><th>Qty</th>{can('pos.discount') && <th className="num">Discount</th>}{gst && <th className="num">GST</th>}<th className="num">Amount</th><th /></tr></thead>
              <tbody>
                {lines.map((l, i) => {
                  const lr = r?.lines[i];
                  return (
                    <tr key={l.key}>
                      <td><div style={{ fontWeight: 560 }}>{l.name}</div><div className="small muted">{l.sku || 'Custom item'}{l.stock !== undefined && l.productId ? ` · stock ${formatQty(l.stock)}` : ''}</div></td>
                      <td className="num">{formatINR(l.unitPrice)}</td>
                      <td>
                        <div className="qty">
                          <button onClick={() => setLine(l.key, { qtyText: formatQty(Math.max(1000, (parseQty(l.qtyText) ?? 1000) - 1000)) })} aria-label="Decrease">−</button>
                          <input className="input" value={l.qtyText} onChange={(e) => setLine(l.key, { qtyText: e.target.value })} aria-label="Quantity" />
                          <button onClick={() => setLine(l.key, { qtyText: formatQty((parseQty(l.qtyText) ?? 0) + 1000) })} aria-label="Increase">+</button>
                          <span className="small muted">{l.unit}</span>
                        </div>
                      </td>
                      {can('pos.discount') && <td style={{ width: 110 }}><MoneyInput value={l.discount || null} onChange={(v) => setLine(l.key, { discount: v ?? 0 })} ariaLabel="Discount" /></td>}
                      {gst && <td className="num small muted">{l.taxRateBp ? formatRate(l.taxRateBp) : '—'}{l.taxRateBp && !l.priceIncludesTax ? ' extra' : ''}</td>}
                      <td className="num" style={{ fontWeight: 600 }}>{lr ? formatINR(lr.total) : '—'}</td>
                      <td><button className="btn ghost sm" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} aria-label="Remove">✕</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
        <div className="panel-b" style={{ borderTop: '1px solid var(--line)' }}>
          <button className="btn sm ghost" onClick={() => setShowCustomer((x) => !x)}>{showCustomer ? '▾' : '▸'} Customer details (optional){customer.name ? `: ${customer.name}` : ''}</button>
          {showCustomer && (
            <div className="grid3" style={{ marginTop: 10 }}>
              <Field label="Name"><input className="input" value={customer.name} onChange={(e) => setCustomer({ ...customer, name: e.target.value })} /></Field>
              <Field label="Phone"><input className="input" value={customer.phone} onChange={(e) => setCustomer({ ...customer, phone: e.target.value })} /></Field>
              {gst && <Field label="Customer GSTIN (B2B)"><input className="input" value={customer.gstin} onChange={(e) => setCustomer({ ...customer, gstin: e.target.value.toUpperCase() })} maxLength={15} /></Field>}
              {gst && <label className="check"><input type="checkbox" checked={interstate} onChange={(e) => setInterstate(e.target.checked)} /> Customer is in another state (IGST)</label>}
            </div>
          )}
        </div>
      </div>
      <div className="pay-side">
        <div className="totals">
          <div><span className="muted">Subtotal</span><span className="num">{r ? formatINR(r.subtotal) : '—'}</span></div>
          {r && r.discountTotal > 0 && <div data-testid="itemized-discount"><span className="muted">Discount</span><span className="num">−{formatINR(r.discountTotal)}</span></div>}
          {r && r.cgst > 0 && <div><span className="muted">CGST</span><span className="num">{formatINR(r.cgst)}</span></div>}
          {r && r.sgst > 0 && <div><span className="muted">SGST</span><span className="num">{formatINR(r.sgst)}</span></div>}
          {r && r.igst > 0 && <div><span className="muted">IGST</span><span className="num">{formatINR(r.igst)}</span></div>}
          {r && r.roundOff !== 0 && <div><span className="muted">Round off</span><span className="num">{r.roundOff > 0 ? '+' : ''}{formatINR(r.roundOff)}</span></div>}
          <div className="grand"><span>Total</span><span className="num" data-testid="itemized-total">{r ? formatINR(r.total) : '—'}</span></div>
        </div>
        {can('pos.discount') && lines.length > 0 && <DiscountField d={disc} base={bill.before ?? null} />}
        <PaymentFields total={total} s={pay} paidRef={paidRef} onEnter={complete} onSplit={() => total && setSplit(true)} billBody={() => (bill.error || !total ? null : billBody())} />
        <button className="btn primary complete" disabled={busy || !total} onClick={complete}>{busy ? 'Saving…' : 'Complete sale'}</button>
      </div>
      {custom && <CustomItem onClose={() => setCustom(false)} onAdd={(name, price) => {
        setLines((ls) => [...ls, { key: `c-${Date.now()}`, productId: null, name, sku: '', unit: 'pcs', unitPrice: price, qtyText: '1', discount: 0, taxRateBp: boot.billing.quickTaxRateBp, priceIncludesTax: true }]);
        setCustom(false);
        searchRef.current?.focus();
      }} />}
      {split && total && <SplitDialog total={total} methods={boot.paymentMethods} onClose={() => setSplit(false)} onConfirm={finish} />}
    </div>
  );
}

function CustomItem({ onClose, onAdd }: { onClose: () => void; onAdd: (name: string, price: number) => void }) {
  const [name, setName] = useState('');
  const [price, setPrice] = useState<number | null>(null);
  const ok = name.trim() && price && price > 0;
  return (
    <Modal title="Add an item that is not in the product list" size="narrow" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={!ok} onClick={() => onAdd(name.trim(), price!)}>Add to bill</button>
    </>}>
      <Field label="Item name"><input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Price per unit"><MoneyInput value={price} onChange={setPrice} onEnter={() => ok && onAdd(name.trim(), price!)} /></Field>
    </Modal>
  );
}
