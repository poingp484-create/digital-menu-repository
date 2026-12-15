import { useEffect, useMemo, useRef, useState } from 'react';
import { posApi, usePos, type PaymentMethod } from './context';
import { MoneyInput, Modal, errMsg, toast } from '../lib/components';
import { uuid } from '../lib/api';
import { formatINR } from '../../shared/money';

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

export function usePaymentState() {
  const { boot } = usePos();
  const [method, setMethod] = useState<string>(boot.paymentMethods[0]?.code ?? 'cash');
  const [paid, setPaid] = useState<number | null>(null);
  const [reference, setReference] = useState('');
  const m = boot.paymentMethods.find((x) => x.code === method) ?? boot.paymentMethods[0];
  const reset = () => { setPaid(null); setReference(''); setMethod(boot.paymentMethods[0]?.code ?? 'cash'); };
  return { method, setMethod, paid, setPaid, reference, setReference, kind: m?.kind ?? 'cash', methodObj: m, reset, methods: boot.paymentMethods };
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
  return { payments: [{ method: s.method, amount: total, reference: s.reference.trim() || undefined }] };
}

export function PaymentFields(props: { total: number | null; s: PaymentState; paidRef: React.RefObject<HTMLInputElement | null>; onEnter: () => void; onSplit: () => void }) {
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
      ) : (
        <div className="col">
          <label className="qlabel" htmlFor="ref">{s.kind === 'upi' ? 'UPI reference (optional)' : s.kind === 'card' ? 'Card / approval no. (optional)' : 'Reference (optional)'}</label>
          <input id="ref" className="input" value={s.reference} onChange={(e) => s.setReference(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') props.onEnter(); }} />
        </div>
      )}
      <div className={`change-box ${change === null ? '' : change >= 0 ? 'ok' : 'short'}`}>
        <div className="qlabel">{change !== null && change < 0 ? 'Amount short' : 'Change to return'}</div>
        <div className="v" data-testid="change">{s.kind !== 'cash' ? formatINR(0) : change === null ? (total ? formatINR(0) : '—') : formatINR(Math.abs(change))}</div>
      </div>
    </>
  );
}

/** Submits a sale with a stable idempotency key: retries after a network error can never create a second bill. */
export function useSubmitSale() {
  const { onSaleDone, reload } = usePos();
  const keyRef = useRef(uuid());
  const [busy, setBusy] = useState(false);
  const submit = async (body: Record<string, unknown>): Promise<any | null> => {
    if (busy) return null;
    setBusy(true);
    try {
      const r = await posApi.post('/api/pos/sales', { ...body, idempotencyKey: keyRef.current });
      keyRef.current = uuid();
      onSaleDone(r.sale);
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

export function SplitDialog(props: { total: number; methods: PaymentMethod[]; onClose: () => void; onConfirm: (p: PaymentLine[]) => void }) {
  const [lines, setLines] = useState<{ method: string; amount: number | null; tendered: number | null }[]>(() => {
    const upi = props.methods.find((m) => m.kind === 'upi') ?? props.methods[1] ?? props.methods[0];
    const cash = props.methods.find((m) => m.kind === 'cash') ?? props.methods[0];
    return [{ method: upi.code, amount: null, tendered: null }, { method: cash.code, amount: null, tendered: null }];
  });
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
    return null;
  }, [lines, remaining]);
  const set = (i: number, k: Partial<(typeof lines)[0]>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...k } : l)));
  return (
    <Modal title={`Split payment · ${formatINR(props.total)}`} onClose={props.onClose} footer={<>
      <button className="btn" onClick={props.onClose}>Cancel</button>
      <button className="btn primary" disabled={!!error} onClick={() => props.onConfirm(lines.map((l) => ({ method: l.method, amount: l.amount!, ...(kind(l.method) === 'cash' ? { tendered: l.tendered ?? l.amount! } : {}) })))}>Complete sale</button>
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
      <div className="row"><span className={error ? 'muted' : ''} style={{ color: error ? 'var(--red)' : 'var(--green)' }}>{error ?? 'Fully paid'}</span><span className="right">Change to return: <b>{formatINR(change)}</b></span></div>
    </Modal>
  );
}
