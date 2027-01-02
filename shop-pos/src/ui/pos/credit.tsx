// Selling on credit at the counter: choosing the customer, seeing what they owe and taking their payments.
import { useEffect, useState } from 'react';
import { posApi, usePos } from './context';
import { Field, Modal, MoneyInput, errMsg, toast, useAsync } from '../lib/components';
import { fmtDateTime, uuid } from '../lib/api';
import { formatINR } from '../../shared/money';
import { CREDIT_METHOD } from '../../shared/credit';
import { BillDetail } from './dialogs';

export interface Creditor { id: number; name: string; phone: string; pending: number; unpaid_bills: number }

/** Search by name or phone, or add a new customer on the spot. */
export function CreditorPicker({ value, onPick, autoFocus }: { value: Creditor | null; onPick: (c: Creditor | null) => void; autoFocus?: boolean }) {
  const [q, setQ] = useState('');
  const [list, setList] = useState<Creditor[]>([]);
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    if (value) return;
    let alive = true;
    const t = setTimeout(() => posApi.get(`/api/pos/creditors?q=${encodeURIComponent(q.trim())}`).then((r) => alive && setList(r)).catch((e) => alive && toast(errMsg(e), 'error')), 120);
    return () => { alive = false; clearTimeout(t); };
  }, [q, value]);
  if (value) {
    return (
      <div className="cr-picked" data-testid="creditor-picked">
        <div className="grow"><b>{value.name}</b>{value.phone && <span className="muted small"> · {value.phone}</span>}<div className="small muted">{value.pending > 0 ? `Already owes ${formatINR(value.pending)}` : 'Owes nothing yet'}</div></div>
        <button className="btn sm" onClick={() => onPick(null)}>Change</button>
      </div>
    );
  }
  return (
    <div className="col" style={{ gap: 6 }}>
      <div className="row">
        <input className="input grow" value={q} autoFocus={autoFocus} placeholder="Customer name or phone" aria-label="Credit customer" onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (list.length === 1) onPick(list[0]); else if (!list.length && q.trim()) setAdding(true); } }} />
        <button className="btn" onClick={() => setAdding(true)}>+ New customer</button>
      </div>
      <div className="cr-list">
        {list.map((c) => <button key={c.id} onClick={() => onPick(c)}><span className="grow ellipsis"><b>{c.name}</b>{c.phone && <span className="muted small"> · {c.phone}</span>}</span><span className="num small">{c.pending > 0 ? `owes ${formatINR(c.pending)}` : ''}</span></button>)}
        {list.length === 0 && <div className="small muted" style={{ padding: 8 }}>{q.trim() ? `No credit customer called "${q.trim()}". Press "+ New customer" to add them.` : 'No credit customers yet. Press "+ New customer".'}</div>}
      </div>
      {adding && <NewCreditor name={/^[\d\s+-]*$/.test(q) ? '' : q.trim()} phone={/^[\d\s+-]+$/.test(q) ? q.trim() : ''} onClose={() => setAdding(false)} onAdded={(c) => { setAdding(false); setQ(''); onPick(c); }} />}
    </div>
  );
}

function NewCreditor(p: { name: string; phone: string; onClose: () => void; onAdded: (c: Creditor) => void }) {
  const [name, setName] = useState(p.name);
  const [phone, setPhone] = useState(p.phone);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    try { p.onAdded(await posApi.post('/api/pos/creditors', { name, phone })); } catch (e) { toast(errMsg(e), 'error'); } finally { setBusy(false); }
  };
  const enter = (e: React.KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); void save(); } };
  return (
    <Modal title="New credit customer" size="narrow" onClose={p.onClose} footer={<><button className="btn" onClick={p.onClose}>Cancel</button><button className="btn primary" disabled={!name.trim() || busy} onClick={save}>Add customer</button></>}>
      <Field label="Customer name"><input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={enter} maxLength={80} /></Field>
      <Field label="Phone (optional)"><input className="input" value={phone} onChange={(e) => setPhone(e.target.value)} onKeyDown={enter} maxLength={30} /></Field>
    </Modal>
  );
}

/** Top bar "Credit": a customer's bills and what is pending, and taking a payment. */
export function CreditDialog({ onClose }: { onClose: () => void }) {
  const [c, setC] = useState<Creditor | null>(null);
  return (
    <Modal title={c ? `Credit · ${c.name}` : 'Credit customers'} size="wide" onClose={onClose}>
      {c ? <CreditorBills id={c.id} onBack={() => setC(null)} /> : <CreditorPicker value={null} onPick={setC} autoFocus />}
    </Modal>
  );
}

function CreditorBills({ id, onBack }: { id: number; onBack: () => void }) {
  const d = useAsync(() => posApi.get(`/api/pos/creditors/${id}`), [id]);
  const { boot } = usePos();
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const [pay, setPay] = useState<{ saleId?: number; bill?: string; max: number } | null>(null);
  const c = d.data;
  if (!c) return d.error ? <div className="alert error">{d.error}</div> : null;
  const bills = (c.bills as any[]).filter((b) => all || b.pending > 0);
  return (
    <>
      <div className="row">
        <button className="btn sm" onClick={onBack}>← All customers</button>
        <span className="muted">{c.phone}</span>
        <span className="right">Pending <b style={{ fontSize: 20 }} data-testid="creditor-pending">{formatINR(c.pending)}</b></span>
        <button className="btn primary" disabled={!c.pending || !boot.register} onClick={() => setPay({ max: c.pending })}>Receive payment</button>
      </div>
      <label className="check"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Also show bills that are fully paid</label>
      <div className="table-wrap" style={{ maxHeight: 380 }}>
        <table className="t">
          <thead><tr><th>Bill no</th><th>Date</th><th className="num">Bill total</th><th className="num">On credit</th><th className="num">Paid later</th><th className="num">Pending</th><th /></tr></thead>
          <tbody>{bills.map((b) => (
            <tr key={b.id} className="click" onClick={() => setOpen(b.id)}>
              <td className="mono">{b.bill_no}</td><td>{fmtDateTime(b.created_at)}</td><td className="num">{formatINR(b.total)}</td><td className="num">{formatINR(b.credit - b.credit_refunded)}</td><td className="num">{formatINR(b.paid)}</td>
              <td className="num"><b>{formatINR(b.pending)}</b></td><td>{b.pending > 0 && <button className="btn sm" onClick={(e) => { e.stopPropagation(); setPay({ saleId: b.id, bill: b.bill_no, max: b.pending }); }}>Pay this bill</button>}</td>
            </tr>
          ))}</tbody>
        </table>
        {bills.length === 0 && <div className="empty">{all ? 'No credit bills.' : 'Nothing pending.'}</div>}
      </div>
      {pay && <PosPayment creditorId={id} name={c.name} {...pay} onClose={() => setPay(null)} onDone={() => { setPay(null); d.reload(); }} />}
      {open && <BillDetail id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function PosPayment(p: { creditorId: number; name: string; saleId?: number; bill?: string; max: number; onClose: () => void; onDone: () => void }) {
  const { boot } = usePos();
  const methods = boot.paymentMethods.filter((m) => m.code !== CREDIT_METHOD);
  const [amount, setAmount] = useState<number | null>(p.max);
  const [method, setMethod] = useState(methods[0]?.code ?? 'cash');
  const [busy, setBusy] = useState(false);
  const [key] = useState(uuid());
  return (
    <Modal title={`Payment from ${p.name}`} size="narrow" onClose={p.onClose} footer={<><button className="btn" onClick={p.onClose}>Cancel</button><button className="btn primary" disabled={!amount || amount > p.max || busy} onClick={async () => {
      setBusy(true);
      try { const r = await posApi.post(`/api/pos/creditors/${p.creditorId}/payments`, { idempotencyKey: key, amount, method, saleId: p.saleId }); toast(`Payment recorded. ${p.name} still owes ${formatINR(r.pending)}.`, 'ok'); p.onDone(); } catch (e) { toast(errMsg(e), 'error'); } finally { setBusy(false); }
    }}>Record payment</button></>}>
      <p className="muted small">{p.bill ? `For bill ${p.bill}: ${formatINR(p.max)} pending.` : `${formatINR(p.max)} pending. The oldest bills are settled first.`}</p>
      <Field label="Amount received"><MoneyInput value={amount} onChange={setAmount} autoFocus /></Field>
      <Field label="Paid by"><select className="select" value={method} onChange={(e) => setMethod(e.target.value)}>{methods.map((m) => <option key={m.code} value={m.code}>{m.name}</option>)}</select></Field>
      {amount !== null && amount > p.max && <span className="small" style={{ color: 'var(--red)' }}>That is more than the {formatINR(p.max)} pending.</span>}
    </Modal>
  );
}
