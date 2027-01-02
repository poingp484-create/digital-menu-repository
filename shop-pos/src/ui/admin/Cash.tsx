import { useState } from 'react';
import { ExportButtons, RangePicker, adminApi, rangeQuery, useRange } from './common';
import { Field, Modal, MoneyInput, errMsg, toast, useAsync } from '../lib/components';
import { formatINR } from '../../shared/money';
import { fmtDateTime } from '../lib/api';

export function CashPage() {
  const [range, setRange] = useRange('7d');
  const list = useAsync(() => adminApi.get(`/api/admin/cash/sessions?${rangeQuery(range)}`), [range.from, range.to]);
  const regs = useAsync(() => adminApi.get('/api/admin/registers'), []);
  const [open, setOpen] = useState<number | null>(null);
  const [opening, setOpening] = useState(false);
  return (
    <div className="page">
      <div className="page-h">
        <h1>Cash & drawers</h1>
        <ExportButtons type="cash" range={range} />
        <button className="btn primary" onClick={() => setOpening(true)}>Open a drawer</button>
      </div>
      <div className="alert info">Expected cash = opening cash + cash received − change returned − cash expenses − withdrawals + deposits − cash refunds + cash received for credit bills. UPI and card payments are never part of drawer cash.</div>
      <RangePicker value={range} onChange={setRange} />
      <div className="panel table-wrap">
        <table className="t">
          <thead><tr><th>#</th><th>Counter</th><th>Opened</th><th>By</th><th className="num">Opening</th><th className="num">Cash sales</th><th className="num">Out / in</th><th className="num">Expected</th><th className="num">Counted</th><th className="num">Difference</th><th>Status</th></tr></thead>
          <tbody>
            {(list.data ?? []).map((s: any) => {
              const b = s.breakdown;
              return (
                <tr key={s.id} className="click" onClick={() => setOpen(s.id)}>
                  <td>{s.id}</td>
                  <td>{s.register_name}</td>
                  <td>{fmtDateTime(s.opened_at)}</td>
                  <td>{s.opened_by_name}</td>
                  <td className="num">{formatINR(s.opening_cash)}</td>
                  <td className="num">{formatINR(b.cashSales)}</td>
                  <td className="num small">−{formatINR(b.cashExpenses + b.withdrawals + b.cashRefunds)} / +{formatINR(b.deposits + b.creditCash)}</td>
                  <td className="num" style={{ fontWeight: 600 }}>{formatINR(s.status === 'closed' ? s.expected_cash : b.expectedCash)}</td>
                  <td className="num">{s.counted_cash === null ? '—' : formatINR(s.counted_cash)}</td>
                  <td className="num" style={{ color: s.discrepancy ? 'var(--red)' : undefined, fontWeight: s.discrepancy ? 650 : undefined }}>{s.discrepancy === null ? '—' : formatINR(s.discrepancy)}</td>
                  <td>{s.status === 'open' ? <span className="badge green">Open</span> : <span className="badge grey">Closed</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {list.data?.length === 0 && <div className="empty">No drawer sessions in this period.</div>}
      </div>
      {open && <SessionDetail id={open} onClose={() => { setOpen(null); list.reload(); }} />}
      {opening && <OpenDrawer regs={regs.data ?? []} onClose={() => setOpening(false)} onDone={() => { setOpening(false); list.reload(); regs.reload(); }} />}
    </div>
  );
}

function OpenDrawer({ regs, onClose, onDone }: { regs: any[]; onClose: () => void; onDone: () => void }) {
  const avail = regs.filter((r) => r.active && !r.openSession);
  const [reg, setReg] = useState(String(avail[0]?.id ?? ''));
  const [cash, setCash] = useState<number | null>(null);
  return (
    <Modal title="Open a cash drawer" size="narrow" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={!reg || cash === null} onClick={async () => {
        try { await adminApi.post('/api/admin/cash/sessions', { registerId: Number(reg), openingCash: cash }); toast('Drawer opened', 'ok'); onDone(); } catch (e) { toast(errMsg(e), 'error'); }
      }}>Open drawer</button>
    </>}>
      {avail.length === 0 ? <p className="muted">All counters already have an open drawer.</p> : (
        <>
          <Field label="Counter"><select className="select" value={reg} onChange={(e) => setReg(e.target.value)}>{avail.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></Field>
          <Field label="Opening cash"><MoneyInput value={cash} onChange={setCash} autoFocus /></Field>
        </>
      )}
    </Modal>
  );
}

function SessionDetail({ id, onClose }: { id: number; onClose: () => void }) {
  const s = useAsync(() => adminApi.get(`/api/admin/cash/sessions/${id}`), [id]);
  const [mv, setMv] = useState<'withdrawal' | 'deposit' | null>(null);
  const [closing, setClosing] = useState(false);
  const d = s.data;
  const b = d?.breakdown;
  return (
    <Modal title={d ? `Drawer session #${d.id} · ${d.register_name}` : 'Drawer'} size="wide" onClose={onClose} footer={d?.status === 'open' && <>
      <button className="btn" onClick={() => setMv('withdrawal')}>Withdraw cash</button>
      <button className="btn" onClick={() => setMv('deposit')}>Add cash</button>
      <span className="spacer" />
      <button className="btn primary" onClick={() => setClosing(true)}>Close drawer</button>
    </>}>
      {d && b && (
        <div className="two">
          <div className="kv">
            <div><span>Opening cash ({d.opened_by_name}, {fmtDateTime(d.opened_at)})</span><span className="num">{formatINR(b.openingCash)}</span></div>
            <div><span>+ Cash received from customers</span><span className="num">{formatINR(b.cashReceived)}</span></div>
            <div><span>− Change returned</span><span className="num">{formatINR(b.changeReturned)}</span></div>
            <div><span>− Cash expenses paid from drawer</span><span className="num">{formatINR(b.cashExpenses)}</span></div>
            <div><span>− Withdrawals</span><span className="num">{formatINR(b.withdrawals)}</span></div>
            <div><span>+ Deposits</span><span className="num">{formatINR(b.deposits)}</span></div>
            <div><span>− Cash refunds</span><span className="num">{formatINR(b.cashRefunds)}</span></div>
            <div><span>+ Cash received for credit bills</span><span className="num">{formatINR(b.creditCash)}</span></div>
            <div className="strong"><span>Expected cash in drawer</span><span className="num">{formatINR(d.status === 'closed' ? d.expected_cash : b.expectedCash)}</span></div>
            {d.status === 'closed' && <>
              <div><span>Counted by {d.closed_by_name} ({fmtDateTime(d.closed_at)})</span><span className="num">{formatINR(d.counted_cash)}</span></div>
              <div className="strong"><span>Difference</span><span className="num" style={{ color: d.discrepancy ? 'var(--red)' : 'var(--green)' }}>{formatINR(d.discrepancy)}</span></div>
              {d.close_note && <div><span className="muted">Note</span><span>{d.close_note}</span></div>}
            </>}
          </div>
          <div className="col">
            <h3>Bills: {d.sales.n} · {formatINR(d.sales.v)}</h3>
            <h3 style={{ marginTop: 8 }}>Movements</h3>
            {[...d.movements.map((m: any) => ({ t: m.created_at, l: `${m.type === 'withdrawal' ? 'Withdrawal' : 'Deposit'}: ${m.reason} (${m.user_name})`, v: m.type === 'withdrawal' ? -m.amount : m.amount })),
              ...d.expenses.map((e: any) => ({ t: e.created_at, l: `Expense: ${e.category} · ${e.description}${e.voided ? ' (voided)' : ''}`, v: -e.amount })),
              ...d.refunds.map((f: any) => ({ t: f.decided_at, l: `Refund ${f.refund_no} on ${f.bill_no}`, v: -f.amount })),
              ...d.creditPayments.map((p: any) => ({ t: p.created_at, l: `Credit payment from ${p.name}`, v: p.amount }))]
              .sort((a, z) => String(a.t).localeCompare(String(z.t)))
              .map((x, i) => <div key={i} className="row small"><span className="muted" style={{ width: 120 }}>{fmtDateTime(x.t)}</span><span className="grow">{x.l}</span><span className="num">{formatINR(x.v)}</span></div>)}
            {d.movements.length + d.expenses.length + d.refunds.length + d.creditPayments.length === 0 && <span className="muted small">No cash movements.</span>}
          </div>
        </div>
      )}
      {mv && <Movement type={mv} sessionId={id} onClose={() => setMv(null)} onDone={() => { setMv(null); s.reload(); }} />}
      {closing && <AdminClose sessionId={id} expected={b?.expectedCash ?? 0} onClose={() => setClosing(false)} onDone={() => { setClosing(false); s.reload(); }} />}
    </Modal>
  );
}

function Movement({ type, sessionId, onClose, onDone }: { type: 'withdrawal' | 'deposit'; sessionId: number; onClose: () => void; onDone: () => void }) {
  const [amount, setAmount] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  return (
    <Modal title={type === 'withdrawal' ? 'Withdraw cash from drawer' : 'Add cash to drawer'} size="narrow" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={!amount || !reason.trim()} onClick={async () => {
        try { await adminApi.post('/api/admin/cash/movements', { sessionId, type, amount, reason }); toast('Recorded', 'ok'); onDone(); } catch (e) { toast(errMsg(e), 'error'); }
      }}>Record</button>
    </>}>
      <Field label="Amount"><MoneyInput value={amount} onChange={setAmount} autoFocus /></Field>
      <Field label="Reason"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={type === 'withdrawal' ? 'e.g. bank deposit, owner took cash' : 'e.g. change float'} /></Field>
    </Modal>
  );
}

function AdminClose({ sessionId, expected, onClose, onDone }: { sessionId: number; expected: number; onClose: () => void; onDone: () => void }) {
  const [counted, setCounted] = useState<number | null>(null);
  const [note, setNote] = useState('');
  return (
    <Modal title="Close drawer" size="narrow" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={counted === null} onClick={async () => {
        try { await adminApi.post(`/api/admin/cash/sessions/${sessionId}/close`, { countedCash: counted, note }); toast('Drawer closed', 'ok'); onDone(); } catch (e) { toast(errMsg(e), 'error'); }
      }}>Close drawer</button>
    </>}>
      <p>Expected: <b>{formatINR(expected)}</b></p>
      <Field label="Cash counted"><MoneyInput value={counted} onChange={setCounted} autoFocus /></Field>
      {counted !== null && <p>Difference: <b style={{ color: counted - expected ? 'var(--red)' : 'var(--green)' }}>{formatINR(counted - expected)}</b></p>}
      <Field label="Note"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    </Modal>
  );
}
