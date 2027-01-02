import { useEffect, useState } from 'react';
import { ExportButtons, RangePicker, adminApi, rangeQuery, useRange, useAdmin } from './common';
import { Field, Modal, MoneyInput, errMsg, toast, useAsync } from '../lib/components';
import { formatINR } from '../../shared/money';
import { fmtDateTime, uuid } from '../lib/api';
import { CreditRefundHint, SaleBody, refundMethods } from '../pos/dialogs';
import { printSale } from '../pos/context';

export function Transactions({ initial }: { initial?: { open?: number } }) {
  const [range, setRange] = useRange('today');
  const [q, setQ] = useState('');
  const [emp, setEmp] = useState('');
  const [method, setMethod] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<number | null>(initial?.open ?? null);
  const users = useAsync(() => adminApi.get('/api/admin/users'), []);
  const methods = useAsync(() => adminApi.get('/api/admin/payment-methods'), []);
  const list = useAsync(() => adminApi.get(`/api/admin/sales?${rangeQuery(range)}&q=${encodeURIComponent(q)}&employee=${emp}&method=${method}&page=${page}`), [range.from, range.to, q, emp, method, page]);
  useEffect(() => setPage(1), [range.from, range.to, q, emp, method]);
  const d = list.data;
  return (
    <div className="page">
      <div className="page-h">
        <h1>Transactions</h1>
        <ExportButtons type="transactions" range={range} extra={emp ? `employee=${emp}` : ''} />
      </div>
      <div className="filters">
        <RangePicker value={range} onChange={setRange} />
        <input className="input" placeholder="Bill no, customer name or phone" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 260 }} />
        <select className="select" value={emp} onChange={(e) => setEmp(e.target.value)}>
          <option value="">All employees</option>
          {(users.data ?? []).map((u: any) => <option key={u.id} value={u.id}>{u.fullName}</option>)}
        </select>
        <select className="select" value={method} onChange={(e) => setMethod(e.target.value)}>
          <option value="">All payment methods</option>
          {(methods.data ?? []).map((m: any) => <option key={m.code} value={m.code}>{m.name}</option>)}
        </select>
        {d && <span className="right muted">{d.count} bills · <b style={{ color: 'var(--ink)' }}>{formatINR(d.sum)}</b></span>}
      </div>
      <div className="panel table-wrap">
        <table className="t">
          <thead><tr><th>Bill no</th><th>Date & time</th><th>Employee</th><th>Counter</th><th>Type</th><th>Payment</th><th className="num">Total</th><th className="num">Received</th><th className="num">Change</th><th /></tr></thead>
          <tbody>
            {(d?.rows ?? []).map((s: any) => (
              <tr key={s.id} className="click" onClick={() => setOpen(s.id)}>
                <td className="mono">{s.bill_no}</td>
                <td>{fmtDateTime(s.created_at)}</td>
                <td>{s.employee}</td>
                <td>{s.register}</td>
                <td>{s.mode === 'quick' ? 'Quick' : 'Itemised'}</td>
                <td>{s.methods}</td>
                <td className="num">{formatINR(s.total)}</td>
                <td className="num">{formatINR(s.amount_received)}</td>
                <td className="num">{formatINR(s.change_returned)}</td>
                <td>{s.refunded > 0 && <span className="badge amber">−{formatINR(s.refunded)}</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {d && d.rows.length === 0 && <div className="empty">No bills match.</div>}
      </div>
      {d && d.pages > 1 && (
        <div className="row"><button className="btn sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button><span className="muted small">Page {page} of {d.pages}</span><button className="btn sm" disabled={page >= d.pages} onClick={() => setPage(page + 1)}>Next</button></div>
      )}
      {open && <AdminSale id={open} onClose={() => { setOpen(null); list.reload(); }} />}
    </div>
  );
}

export function AdminSale({ id, onClose }: { id: number; onClose: () => void }) {
  const s = useAsync(() => adminApi.get(`/api/admin/sales/${id}`), [id]);
  const [refund, setRefund] = useState(false);
  const d = s.data;
  return (
    <Modal title={d ? `Bill ${d.bill_no}` : 'Bill'} onClose={onClose} footer={d && <>
      {d.refundable > 0 && <button className="btn" onClick={() => setRefund(true)}>Issue refund / cancel…</button>}
      <span className="spacer" />
      <button className="btn primary" onClick={() => printSale(d.id, { admin: true, duplicate: d.prints.some((p: any) => p.status === 'printed') })}>Print {d.prints.some((p: any) => p.status === 'printed') ? 'duplicate' : 'receipt'}</button>
    </>}>
      {s.error && <div className="alert error">{s.error}</div>}
      {d && <SaleBody d={d} />}
      {d && (
        <div className="small muted">
          Prints: {d.prints.length === 0 ? 'none' : d.prints.map((p: any) => `${p.kind} ${p.status} ${fmtDateTime(p.created_at)}`).join(' · ')}
          <br />Record hash: <span className="mono">{d.hash.slice(0, 16)}…</span>
        </div>
      )}
      {refund && d && <AdminRefund sale={d} onClose={() => setRefund(false)} onDone={() => { setRefund(false); s.reload(); }} />}
    </Modal>
  );
}

function AdminRefund({ sale, onClose, onDone }: { sale: any; onClose: () => void; onDone: () => void }) {
  const { refreshBadges } = useAdmin();
  const [type, setType] = useState<'refund' | 'cancellation'>('refund');
  const [amount, setAmount] = useState<number | null>(null);
  const [method, setMethod] = useState(sale.payments[0]?.method_code ?? 'cash');
  const [reason, setReason] = useState('');
  const [registerId, setRegisterId] = useState(String(sale.register_id));
  const [key] = useState(uuid());
  const methods = useAsync(() => adminApi.get('/api/admin/payment-methods'), []);
  const regs = useAsync(() => adminApi.get('/api/admin/registers'), []);
  const isCash = (methods.data ?? []).find((m: any) => m.code === method)?.kind === 'cash';
  return (
    <Modal title="Issue refund or cancellation" size="narrow" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={reason.trim().length < 3 || (type === 'refund' && !amount)} onClick={async () => {
        try {
          const r = await adminApi.post('/api/admin/refunds', { idempotencyKey: key, saleId: sale.id, type, amount: type === 'refund' ? amount : undefined, method, reason, registerId: isCash ? Number(registerId) : undefined });
          toast(`Recorded ${r.refund_no}`, 'ok');
          refreshBadges();
          onDone();
        } catch (e) { toast(errMsg(e), 'error'); }
      }}>Record</button>
    </>}>
      <div className="seg"><button className={type === 'refund' ? 'on' : ''} onClick={() => setType('refund')}>Refund</button><button className={type === 'cancellation' ? 'on' : ''} onClick={() => setType('cancellation')}>Cancel bill ({formatINR(sale.refundable)})</button></div>
      {sale.credit && <CreditRefundHint c={sale.credit} total={sale.total} />}
      {type === 'refund' && <Field label={`Amount (up to ${formatINR(sale.refundable)})`}><MoneyInput value={amount} onChange={setAmount} autoFocus /></Field>}
      <Field label="Pay back by"><select className="select" value={method} onChange={(e) => setMethod(e.target.value)}>{refundMethods((methods.data ?? []).filter((m: any) => m.active), sale).map((m: any) => <option key={m.code} value={m.code}>{m.name}</option>)}</select></Field>
      {isCash && <Field label="Cash paid from which drawer" hint="The drawer must be open; the refund is deducted from its expected cash."><select className="select" value={registerId} onChange={(e) => setRegisterId(e.target.value)}>{(regs.data ?? []).map((r: any) => <option key={r.id} value={r.id}>{r.name}{r.openSession ? '' : ' (closed)'}</option>)}</select></Field>}
      <Field label="Reason"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
    </Modal>
  );
}
