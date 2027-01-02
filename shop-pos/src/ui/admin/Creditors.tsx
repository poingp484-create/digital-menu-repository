import { useEffect, useState } from 'react';
import { ExportButtons, adminApi, presetRange } from './common';
import { Confirm, Field, Modal, MoneyInput, errMsg, toast, useAsync } from '../lib/components';
import { fmtDate, fmtDateTime, uuid } from '../lib/api';
import { formatINR } from '../../shared/money';
import { CREDIT_METHOD } from '../../shared/credit';
import { AdminSale } from './Transactions';

export function Creditors({ initial }: { initial?: { open?: number } }) {
  const list = useAsync(() => adminApi.get('/api/admin/creditors'), []);
  const [q, setQ] = useState('');
  const [onlyPending, setOnlyPending] = useState(false);
  const [open, setOpen] = useState<number | null>(initial?.open ?? null);
  const [edit, setEdit] = useState<any>(null);
  useEffect(() => { if (initial?.open) setOpen(initial.open); }, [initial]);
  const all = (list.data ?? []) as any[];
  const term = q.trim().toLowerCase();
  const rows = all.filter((c) => (!onlyPending || c.pending > 0) && (!term || c.name.toLowerCase().includes(term) || c.phone.includes(term)));
  const owing = all.filter((c) => c.pending > 0);
  if (open) return <CreditorPage id={open} onBack={() => { setOpen(null); list.reload(); }} />;
  return (
    <div className="page">
      <div className="page-h"><h1>Creditors</h1><ExportButtons type="creditors" range={presetRange('today')} /><button className="btn primary" onClick={() => setEdit({})}>Add customer</button></div>
      <div className="kpis" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
        <div className="kpi"><span className="k">Total pending</span><span className="v" data-testid="credit-total">{list.data ? formatINR(owing.reduce((a, c) => a + c.pending, 0)) : '…'}</span></div>
        <div className="kpi"><span className="k">Customers who owe</span><span className="v">{list.data ? owing.length : '…'}</span></div>
        <div className="kpi"><span className="k">Unpaid bills</span><span className="v">{list.data ? owing.reduce((a, c) => a + c.unpaid_bills, 0) : '…'}</span></div>
      </div>
      <div className="filters">
        <input className="input" style={{ width: 260 }} placeholder="Customer name or phone" value={q} onChange={(e) => setQ(e.target.value)} />
        <label className="check"><input type="checkbox" checked={onlyPending} onChange={(e) => setOnlyPending(e.target.checked)} /> Only customers who owe</label>
      </div>
      {list.error && <div className="alert error">{list.error}</div>}
      <div className="panel table-wrap">
        <table className="t">
          <thead><tr><th>Customer</th><th>Phone</th><th className="num">Credit bills</th><th className="num">Given on credit</th><th className="num">Paid</th><th className="num">Pending</th><th>Oldest unpaid</th><th>Last payment</th></tr></thead>
          <tbody>{rows.map((c) => (
            <tr key={c.id} className="click" onClick={() => setOpen(c.id)}>
              <td><b>{c.name}</b></td><td>{c.phone || '—'}</td><td className="num">{c.bills}</td><td className="num">{formatINR(c.credit_total)}</td><td className="num">{formatINR(c.paid_total)}</td>
              <td className="num"><b style={{ color: c.pending > 0 ? 'var(--red)' : 'var(--green)' }}>{formatINR(c.pending)}</b></td><td>{fmtDate(c.oldest_unpaid)}</td><td>{fmtDate(c.last_payment)}</td>
            </tr>
          ))}</tbody>
        </table>
        {list.data && rows.length === 0 && <div className="empty">{all.length ? 'No customers match.' : 'No credit customers yet. Add one here, or choose "Credit" when completing a bill.'}</div>}
      </div>
      {edit && <EditCreditor c={edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); list.reload(); }} />}
    </div>
  );
}

function CreditorPage({ id, onBack }: { id: number; onBack: () => void }) {
  const d = useAsync(() => adminApi.get(`/api/admin/creditors/${id}`), [id]);
  const [pay, setPay] = useState<{ saleId?: number; bill?: string; max: number } | null>(null);
  const [edit, setEdit] = useState(false);
  const [del, setDel] = useState(false);
  const [sale, setSale] = useState<number | null>(null);
  const [cancel, setCancel] = useState<any>(null);
  const [reason, setReason] = useState('');
  const c = d.data;
  if (!c) return <div className="page"><button className="btn sm" style={{ alignSelf: 'flex-start' }} onClick={onBack}>← All creditors</button>{d.error && <div className="alert error">{d.error}</div>}</div>;
  const bills = [...(c.bills as any[])].reverse();
  return (
    <div className="page">
      <div className="page-h">
        <button className="btn sm" onClick={onBack}>← All creditors</button>
        <h1>{c.name}</h1>
        <button className="btn" onClick={() => setEdit(true)}>Change name or phone</button>
        {bills.length === 0 && <button className="btn danger" onClick={() => setDel(true)}>Remove</button>}
        <button className="btn primary" disabled={!c.pending} onClick={() => setPay({ max: c.pending })}>Receive payment</button>
      </div>
      <div className="row"><span className="muted">{[c.phone, c.note].filter(Boolean).join(' · ') || 'No phone number saved'}</span><span className="right">Total pending <b style={{ fontSize: 24, color: c.pending ? 'var(--red)' : 'var(--green)' }} data-testid="creditor-pending">{formatINR(c.pending)}</b></span></div>
      <div className="panel">
        <div className="panel-h"><h3>Credit bills</h3><span className="small muted right">{bills.length} bills · click one to open it</span></div>
        <div className="table-wrap"><table className="t">
          <thead><tr><th>Bill no</th><th>Date</th><th className="num">Bill total</th><th className="num">On credit</th><th className="num">Paid later</th><th className="num">Pending</th><th /></tr></thead>
          <tbody>{bills.map((b) => (
            <tr key={b.id} className="click" onClick={() => setSale(b.id)}>
              <td className="mono">{b.bill_no}</td><td>{fmtDateTime(b.created_at)}</td><td className="num">{formatINR(b.total)}</td><td className="num">{formatINR(b.credit - b.credit_refunded)}</td><td className="num">{formatINR(b.paid)}</td>
              <td className="num"><b>{formatINR(b.pending)}</b></td>
              <td>{b.pending > 0 ? <button className="btn sm" onClick={(e) => { e.stopPropagation(); setPay({ saleId: b.id, bill: b.bill_no, max: b.pending }); }}>Pay this bill</button> : <span className="badge green">Paid</span>}</td>
            </tr>
          ))}</tbody>
        </table></div>
        {bills.length === 0 && <div className="empty">No credit bills yet.</div>}
      </div>
      <div className="panel">
        <div className="panel-h"><h3>Payments received</h3></div>
        <div className="table-wrap"><table className="t">
          <thead><tr><th>Date</th><th className="num">Amount</th><th>Paid by</th><th>Received by</th><th>For bills</th><th /></tr></thead>
          <tbody>{(c.payments as any[]).map((p) => (
            <tr key={p.id} style={p.voided ? { opacity: 0.55 } : undefined}>
              <td>{fmtDateTime(p.created_at)}</td><td className="num">{formatINR(p.amount)}</td><td>{p.method_name}</td><td>{p.received_by}</td><td className="small">{p.bills}{p.note ? ` · ${p.note}` : ''}</td>
              <td>{p.voided ? <span className="badge grey">Cancelled: {p.void_reason}</span> : <button className="btn sm ghost" onClick={() => { setReason(''); setCancel(p); }}>Cancel payment</button>}</td>
            </tr>
          ))}</tbody>
        </table></div>
        {c.payments.length === 0 && <div className="empty">No payments yet.</div>}
      </div>
      {pay && <ReceivePayment creditorId={id} name={c.name} {...pay} onClose={() => setPay(null)} onDone={() => { setPay(null); d.reload(); }} />}
      {edit && <EditCreditor c={c} onClose={() => setEdit(false)} onDone={() => { setEdit(false); d.reload(); }} />}
      {del && <Confirm title={`Remove ${c.name}?`} text="This customer has no credit bills, so nothing else is lost." confirmLabel="Remove" danger onClose={() => setDel(false)} onConfirm={async () => { await adminApi.post(`/api/admin/creditors/${id}/delete`); onBack(); }} />}
      {sale && <AdminSale id={sale} onClose={() => { setSale(null); d.reload(); }} />}
      {cancel && (
        <Modal title="Cancel this payment?" size="narrow" onClose={() => setCancel(null)} footer={<><button className="btn" onClick={() => setCancel(null)}>Keep it</button><button className="btn danger solid" disabled={reason.trim().length < 3} onClick={async () => {
          try { await adminApi.post(`/api/admin/credit-payments/${cancel.id}/void`, { reason }); toast('Payment cancelled', 'ok'); setCancel(null); d.reload(); } catch (e) { toast(errMsg(e), 'error'); }
        }}>Cancel payment</button></>}>
          <p>{formatINR(cancel.amount)} becomes pending again. Use this when the payment was entered by mistake.</p>
          <Field label="Reason"><input className="input" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        </Modal>
      )}
    </div>
  );
}

function EditCreditor({ c, onClose, onDone }: { c: any; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ name: c.name ?? '', phone: c.phone ?? '', note: c.note ?? '' });
  return (
    <Modal title={c.id ? 'Change customer' : 'New credit customer'} size="narrow" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!f.name.trim()} onClick={async () => {
      try { await (c.id ? adminApi.put(`/api/admin/creditors/${c.id}`, f) : adminApi.post('/api/admin/creditors', f)); toast('Saved', 'ok'); onDone(); } catch (e) { toast(errMsg(e), 'error'); }
    }}>Save</button></>}>
      <Field label="Customer name"><input className="input" autoFocus maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field label="Phone"><input className="input" maxLength={30} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
      <Field label="Note"><input className="input" maxLength={300} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      {c.id && <p className="small muted">Bills already printed keep the old name.</p>}
    </Modal>
  );
}

function ReceivePayment(p: { creditorId: number; name: string; saleId?: number; bill?: string; max: number; onClose: () => void; onDone: () => void }) {
  const methods = useAsync(() => adminApi.get('/api/admin/payment-methods'), []);
  const regs = useAsync(() => adminApi.get('/api/admin/registers'), []);
  const [amount, setAmount] = useState<number | null>(p.max);
  const [method, setMethod] = useState('cash');
  const [drawer, setDrawer] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [key] = useState(uuid());
  const open = ((regs.data ?? []) as any[]).filter((r) => r.openSession);
  const where = drawer ?? String(open[0]?.id ?? '');
  const isCash = (methods.data ?? []).find((m: any) => m.code === method)?.kind === 'cash';
  return (
    <Modal title={`Payment from ${p.name}`} size="narrow" onClose={p.onClose} footer={<><button className="btn" onClick={p.onClose}>Cancel</button><button className="btn primary" disabled={!amount || amount > p.max || busy || !regs.data || !methods.data} onClick={async () => {
      setBusy(true);
      try { await adminApi.post(`/api/admin/creditors/${p.creditorId}/payments`, { idempotencyKey: key, amount, method, saleId: p.saleId, registerId: isCash && where ? Number(where) : null, note }); toast('Payment recorded', 'ok'); p.onDone(); } catch (e) { toast(errMsg(e), 'error'); } finally { setBusy(false); }
    }}>Record payment</button></>}>
      <p className="muted small">{p.bill ? `For bill ${p.bill}: ${formatINR(p.max)} pending.` : `${formatINR(p.max)} pending. The oldest bills are settled first.`}</p>
      <Field label="Amount received"><MoneyInput value={amount} onChange={setAmount} autoFocus /></Field>
      {amount !== null && amount > p.max && <span className="small" style={{ color: 'var(--red)' }}>That is more than the {formatINR(p.max)} pending.</span>}
      <Field label="Paid by"><select className="select" value={method} onChange={(e) => setMethod(e.target.value)}>{(methods.data ?? []).filter((m: any) => m.active && m.code !== CREDIT_METHOD).map((m: any) => <option key={m.code} value={m.code}>{m.name}</option>)}</select></Field>
      {isCash && <Field label="Where is the cash?" hint="Cash put into a drawer is added to the amount that drawer should have."><select className="select" value={where} onChange={(e) => setDrawer(e.target.value)}>{open.map((r) => <option key={r.id} value={r.id}>In the {r.name} drawer</option>)}<option value="">Kept outside the drawers</option></select></Field>}
      <Field label="Note (optional)"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    </Modal>
  );
}
