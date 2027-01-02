import { useEffect, useMemo, useRef, useState } from 'react';
import { posApi, printUpiBill, usePos, type PaymentMethod } from './context';
import { qrSvg, upiPayUrl } from '../../shared/upi';
import { MoneyInput, Modal, errMsg, toast } from '../lib/components';
import { uuid } from '../lib/api';
import { formatINR } from '../../shared/money';
import { CREDIT_METHOD } from '../../shared/credit';
import type { DiscountInit, PayInit } from './openBills';
import { CreditorPicker, type Creditor } from './credit';

export interface PaymentLine { method: string; amount: number; tendered?: number; reference?: string }

/** Suggested cash amounts a customer is likely to hand over for a given bill. */
export function tenderSuggestions(total: number): number[] {
  const out = new Set<number>();
  for (const step of [1000, 5000, 10000, 50000, 200000]) {
    const v = Math.ceil(total / step) * step;
    if (v > total) out.add(v);
  }
  return [...out].sort((a, b) => a - b).slice(0, 4);
}

export function usePaymentState(init?: PayInit) {
  const { boot } = usePos();
  const [method, setMethod] = useState<string>(init?.method ?? boot.paymentMethods[0]?.code ?? 'cash');
  const [paid, setPaid] = useState<number | null>(init?.paid ?? null);
  const [reference, setReference] = useState(init?.reference ?? '');
  // Total of the bill last printed with a UPI QR code (so the paid receipt need not be printed again).
  const [qrBillTotal, setQrBillTotal] = useState<number | null>(init?.qrBillTotal ?? null);
  const [creditor, setCreditor] = useState<Creditor | null>(init?.creditor ?? null);
  const m = boot.paymentMethods.find((x) => x.code === method) ?? boot.paymentMethods[0];
  const reset = () => { setPaid(null); setReference(''); setQrBillTotal(null); setCreditor(null); setMethod(boot.paymentMethods[0]?.code ?? 'cash'); };
  return { method, setMethod, paid, setPaid, reference, setReference, qrBillTotal, setQrBillTotal, creditor, setCreditor, credit: m?.code === CREDIT_METHOD, kind: m?.kind ?? 'cash', methodObj: m, reset, methods: boot.paymentMethods };
}

export type PaymentState = ReturnType<typeof usePaymentState>;

/** Builds the payment list for a single-method payment, or returns an error message. */
export function singlePayment(total: number | null, s: PaymentState): { payments?: PaymentLine[]; error?: string } {
  if (!total || total <= 0) return { error: 'Enter the bill amount' };
  if (s.kind === 'cash') {
    const tendered = s.paid ?? total;
    if (tendered < total) return { error: `Customer paid ${formatINR(total - tendered)} less than the bill` };
    return { payments: [{ method: s.method, amount: total, tendered }] };
  }
  if (s.credit && !s.creditor) return { error: 'Choose the customer who is buying on credit' };
  return { payments: [{ method: s.method, amount: total, reference: s.reference.trim() || undefined }] };
}

/** Discount on the whole bill, typed as an amount (₹) or a percentage. */
export function useBillDiscount(init?: DiscountInit) {
  const [mode, setMode] = useState<'amount' | 'percent'>(init?.mode ?? 'amount');
  const [amount, setAmount] = useState<number | null>(init?.amount ?? null);
  const [percent, setPercent] = useState(init?.percent ?? '');
  const reset = () => { setAmount(null); setPercent(''); };
  /** Discount in paise for a bill worth `base` paise (percentages are rounded to the nearest paisa). */
  const paise = (base: number | null): number => {
    if (mode === 'amount') return amount ?? 0;
    const p = Number(percent);
    if (!base || !Number.isFinite(p) || p <= 0) return 0;
    return Math.round((base * Math.min(p, 100)) / 100);
  };
  return { mode, setMode, amount, setAmount, percent, setPercent, reset, paise };
}
export type BillDiscountState = ReturnType<typeof useBillDiscount>;

export function DiscountField({ d, base }: { d: BillDiscountState; base: number | null }) {
  const value = d.paise(base);
  const tooBig = base !== null && value >= base && value > 0;
  return (
    <div className="col" style={{ gap: 6 }}>
      <label className="qlabel" htmlFor="bill-discount">Discount on the bill</label>
      <div className="row">
        <div className="seg" role="group" aria-label="Discount type">
          <button className={d.mode === 'amount' ? 'on' : ''} onClick={() => d.setMode('amount')}>₹</button>
          <button className={d.mode === 'percent' ? 'on' : ''} onClick={() => d.setMode('percent')}>%</button>
        </div>
        {d.mode === 'amount'
          ? <div className="grow"><MoneyInput id="bill-discount" value={d.amount} onChange={d.setAmount} ariaLabel="Discount on the bill" placeholder="0" /></div>
          : <input id="bill-discount" className="input grow" inputMode="decimal" aria-label="Discount on the bill" placeholder="0" value={d.percent}
              onChange={(e) => { if (/^\d{0,3}(\.\d{0,2})?$/.test(e.target.value)) d.setPercent(e.target.value); }} />}
        {d.mode === 'percent' && value > 0 && <span className="small muted" style={{ whiteSpace: 'nowrap' }}>= {formatINR(value)}</span>}
      </div>
      {tooBig && <span className="small" style={{ color: 'var(--red)' }}>The discount must be less than the bill.</span>}
    </div>
  );
}

/** True when the paid receipt should not auto-print because the customer already has the QR bill for this amount. */
export function skipReceiptAfterQrBill(s: PaymentState, total: number | null, printReceiptAfterQrBill: boolean): boolean {
  return s.kind === 'upi' && total !== null && s.qrBillTotal === total && !printReceiptAfterQrBill;
}

export function PaymentFields(props: { total: number | null; s: PaymentState; paidRef: React.RefObject<HTMLInputElement | null>; onEnter: () => void; onSplit: () => void; billBody?: () => Record<string, unknown> | null }) {
  const { total, s } = props;
  const change = total && s.kind === 'cash' && s.paid !== null ? s.paid - total : null;
  const shortcut = (i: number) => (i < 9 ? `Alt+${i + 1}` : '');
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.altKey && /^[1-9]$/.test(e.key)) {
        const m = s.methods[Number(e.key) - 1];
        if (m) { e.preventDefault(); s.setMethod(m.code); }
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  });
  return (
    <>
      <div className="col">
        <span className="qlabel">Payment method</span>
        <div className="methods">
          {s.methods.map((m, i) => (
            <button key={m.code} className={`method ${s.method === m.code ? 'on' : ''}`} onClick={() => { s.setMethod(m.code); if (m.kind === 'cash') setTimeout(() => props.paidRef.current?.focus(), 0); }}>
              {m.name}<kbd>{shortcut(i)}</kbd>
            </button>
          ))}
          <button className="method" onClick={props.onSplit} disabled={!total}>Split…</button>
        </div>
      </div>
      {s.kind === 'cash' ? (
        <div className="col">
          <label className="qlabel" htmlFor="paid">Customer paid</label>
          <div className="qbig">
            <MoneyInput id="paid" inputRef={props.paidRef} value={s.paid} onChange={s.setPaid} big onEnter={props.onEnter} placeholder={total ? (total / 100).toFixed(total % 100 ? 2 : 0) : '0'} ariaLabel="Customer paid" />
          </div>
          {total ? (
            <div className="chips">
              <button className="chip" onClick={() => s.setPaid(total)}>Exact</button>
              {tenderSuggestions(total).map((v) => <button key={v} className="chip" onClick={() => s.setPaid(v)}>{formatINR(v, { decimals: v % 100 !== 0 })}</button>)}
            </div>
          ) : null}
        </div>
      ) : s.credit ? (
        <div className="col">
          <span className="qlabel">Customer who pays later</span>
          <CreditorPicker value={s.creditor} onPick={s.setCreditor} autoFocus />
          <span className="small faint">If they pay a part now, use Split… with Credit for the rest.</span>
        </div>
      ) : (
        <div className="col">
          <label className="qlabel" htmlFor="ref">{s.kind === 'upi' ? 'UPI reference (optional)' : s.kind === 'card' ? 'Card / approval no. (optional)' : 'Reference (optional)'}</label>
          <input id="ref" className="input" value={s.reference} onChange={(e) => s.setReference(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') props.onEnter(); }} />
        </div>
      )}
      {s.kind === 'upi' && <UpiPanel total={total} s={s} billBody={props.billBody} />}
      {s.credit ? (
        <div className="change-box">
          <div className="qlabel">Goes on credit</div>
          <div className="v">{total ? formatINR(total) : '—'}</div>
        </div>
      ) : <div className={`change-box ${change === null ? '' : change >= 0 ? 'ok' : 'short'}`}>
        <div className="qlabel">{change !== null && change < 0 ? 'Amount short' : 'Change to return'}</div>
        <div className="v" data-testid="change">{s.kind !== 'cash' ? formatINR(0) : change === null ? (total ? formatINR(0) : '—') : formatINR(Math.abs(change))}</div>
      </div>}
    </>
  );
}

/**
 * UPI QR for the exact bill amount: shown on screen (turn the screen to the customer) and/or
 * printed on the bill before payment. The software cannot see whether the money arrived:
 * the cashier checks the shop's UPI app or soundbox before pressing Complete.
 */
function UpiPanel({ total, s, billBody }: { total: number | null; s: PaymentState; billBody?: () => Record<string, unknown> | null }) {
  const { boot } = usePos();
  const upi = boot.upi;
  const [big, setBig] = useState(false);
  const [printing, setPrinting] = useState(false);
  const url = useMemo(() => (upi?.upiId && total && total > 0 ? upiPayUrl({ upiId: upi.upiId, payeeName: upi.payeeName, amount: total }) : null), [upi, total]);
  if (!upi?.upiId) {
    return <p className="small muted">To show a UPI QR code with the bill amount, the owner can add the shop's UPI ID in Dashboard → Settings → UPI QR.</p>;
  }
  if (!url) return <p className="small muted">Enter the bill to show the UPI QR code.</p>;
  const print = async () => {
    const body = billBody?.();
    if (!body) return;
    setPrinting(true);
    const t = await printUpiBill(body);
    setPrinting(false);
    if (t !== null) s.setQrBillTotal(t);
  };
  return (
    <div className="upi-panel" data-testid="upi-panel">
      {upi.qrOnScreen && (
        <button className="upi-qr" onClick={() => setBig(true)} title="Show larger for the customer" aria-label="UPI QR code, click to enlarge" dangerouslySetInnerHTML={{ __html: qrSvg(url, 168) }} />
      )}
      <div className="col" style={{ gap: 6, minWidth: 0 }}>
        <span className="qlabel">Pay by UPI</span>
        <span style={{ fontSize: 22, fontWeight: 700 }}>{formatINR(total!)}</span>
        <span className="small muted ellipsis">to {upi.payeeName} · {upi.upiId}</span>
        {upi.qrOnBill && billBody && (
          <button className="btn" disabled={printing} onClick={print} data-testid="print-upi-bill">{printing ? 'Printing…' : 'Print bill with UPI QR'}</button>
        )}
        {s.qrBillTotal !== null && s.qrBillTotal === total && <span className="badge green" style={{ alignSelf: 'flex-start' }}>QR bill printed</span>}
        {s.qrBillTotal !== null && s.qrBillTotal !== total && <span className="badge amber" style={{ alignSelf: 'flex-start' }}>Bill changed after printing: print again</span>}
        <span className="small faint">Check the payment arrived on the shop's UPI app or soundbox, then press Complete.</span>
      </div>
      {big && (
        <Modal title="Scan to pay" size="narrow" onClose={() => setBig(false)} footer={<button className="btn primary" onClick={() => setBig(false)}>Close</button>}>
          <div style={{ display: 'grid', placeItems: 'center', gap: 10 }}>
            <div dangerouslySetInnerHTML={{ __html: qrSvg(url, 320) }} />
            <div style={{ fontSize: 30, fontWeight: 700 }}>{formatINR(total!)}</div>
            <div className="muted">{upi.payeeName} · {upi.upiId}</div>
          </div>
        </Modal>
      )}
    </div>
  );
}

/** Submits a sale with a stable idempotency key: retries after a network error can never create a second bill. */
export function useSubmitSale(key?: { current: string }) {
  const { onSaleDone, reload } = usePos();
  const own = useRef(uuid());
  const keyRef = key ?? own;
  const [busy, setBusy] = useState(false);
  const submit = async (body: Record<string, unknown>, opts?: { skipAutoPrint?: boolean }): Promise<any | null> => {
    if (busy) return null;
    setBusy(true);
    try {
      const r = await posApi.post('/api/pos/sales', { ...body, idempotencyKey: keyRef.current });
      keyRef.current = uuid();
      onSaleDone(r.sale, opts);
      return r.sale;
    } catch (e: any) {
      if (e.code === 'offline') toast('Not saved: the server could not be reached. Check the network and press Complete again; the bill will not be duplicated.', 'error');
      else {
        // A business error (e.g. short payment): this attempt is finished, so use a fresh key next time.
        keyRef.current = uuid();
        toast(errMsg(e), 'error');
        if (e.code === 'drawer_closed') reload();
      }
      return null;
    } finally {
      setBusy(false);
    }
  };
  return { submit, busy };
}

export function SplitDialog(props: { total: number; methods: PaymentMethod[]; onClose: () => void; onConfirm: (p: PaymentLine[], creditorId?: number) => void }) {
  const [lines, setLines] = useState<{ method: string; amount: number | null; tendered: number | null }[]>(() => {
    const upi = props.methods.find((m) => m.kind === 'upi') ?? props.methods[1] ?? props.methods[0];
    const cash = props.methods.find((m) => m.kind === 'cash') ?? props.methods[0];
    return [{ method: upi.code, amount: null, tendered: null }, { method: cash.code, amount: null, tendered: null }];
  });
  const [creditor, setCreditor] = useState<Creditor | null>(null);
  const onCredit = lines.some((l) => l.method === CREDIT_METHOD);
  const kind = (code: string) => props.methods.find((m) => m.code === code)?.kind ?? 'other';
  const assigned = lines.reduce((a, l) => a + (l.amount ?? 0), 0);
  const remaining = props.total - assigned;
  const change = lines.reduce((a, l) => a + (kind(l.method) === 'cash' && l.tendered && l.amount ? Math.max(0, l.tendered - l.amount) : 0), 0);
  const error = useMemo(() => {
    if (remaining !== 0) return remaining > 0 ? `${formatINR(remaining)} still to be paid` : `${formatINR(-remaining)} more than the bill`;
    for (const l of lines) {
      if (!l.amount) return 'Every row needs an amount (remove empty rows)';
      if (kind(l.method) === 'cash' && l.tendered !== null && l.tendered < l.amount) return 'Cash received is less than the cash amount';
    }
    if (onCredit && !creditor) return 'Choose the customer who is buying on credit';
    return null;
  }, [lines, remaining, onCredit, creditor]);
  const set = (i: number, k: Partial<(typeof lines)[0]>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...k } : l)));
  return (
    <Modal title={`Split payment · ${formatINR(props.total)}`} onClose={props.onClose} footer={<>
      <button className="btn" onClick={props.onClose}>Cancel</button>
      <button className="btn primary" disabled={!!error} onClick={() => props.onConfirm(lines.map((l) => ({ method: l.method, amount: l.amount!, ...(kind(l.method) === 'cash' ? { tendered: l.tendered ?? l.amount! } : {}) })), onCredit ? creditor!.id : undefined)}>Complete sale</button>
    </>}>
      {lines.map((l, i) => (
        <div key={i} className="row" style={{ alignItems: 'flex-end' }}>
          <div className="field" style={{ width: 150 }}>
            <label>Method</label>
            <select className="select" value={l.method} onChange={(e) => set(i, { method: e.target.value })}>
              {props.methods.map((m) => <option key={m.code} value={m.code}>{m.name}</option>)}
            </select>
          </div>
          <div className="field grow"><label>Amount</label><MoneyInput value={l.amount} onChange={(v) => set(i, { amount: v })} autoFocus={i === 0} /></div>
          {kind(l.method) === 'cash' && <div className="field grow"><label>Cash received</label><MoneyInput value={l.tendered} onChange={(v) => set(i, { tendered: v })} placeholder="same" /></div>}
          <button className="btn ghost" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} disabled={lines.length <= 2}>✕</button>
        </div>
      ))}
      <div className="row">
        <button className="btn sm" onClick={() => setLines((ls) => [...ls, { method: props.methods[0].code, amount: remaining > 0 ? remaining : null, tendered: null }])}>+ Add method</button>
        {remaining > 0 && <button className="btn sm ghost" onClick={() => { const i = lines.findIndex((l) => !l.amount); if (i >= 0) set(i, { amount: remaining }); }}>Fill remaining {formatINR(remaining)}</button>}
      </div>
      {onCredit && <div className="col" style={{ gap: 6 }}><span className="qlabel">Customer who pays later</span><CreditorPicker value={creditor} onPick={setCreditor} /></div>}
      <div className="row"><span className={error ? 'muted' : ''} style={{ color: error ? 'var(--red)' : 'var(--green)' }}>{error ?? (onCredit ? 'Complete: the credit part stays pending' : 'Fully paid')}</span><span className="right">Change to return: <b>{formatINR(change)}</b></span></div>
    </Modal>
  );
}
