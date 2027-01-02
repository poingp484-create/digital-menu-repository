import { useEffect, useMemo, useState } from 'react';
import { Field, Modal, MoneyInput, errMsg, toast, useAsync } from '../lib/components';
import { posApi, printSale, usePos } from './context';
import { fmtDateTime, fmtTime, uuid } from '../lib/api';
import { formatINR, formatQty } from '../../shared/money';
import { CREDIT_METHOD } from '../../shared/credit';

export function DrawerOpenPanel({ onOpened }: { onOpened: () => void }) {
  const { can, boot } = usePos();
  const [cash, setCash] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const open = async () => {
    if (cash === null) return;
    setBusy(true);
    try {
      await posApi.post('/api/pos/drawer/open', { openingCash: cash });
      toast('Cash drawer opened', 'ok');
      onOpened();
    } catch (e) { toast(errMsg(e), 'error'); } finally { setBusy(false); }
  };
  return (
    <div className="blocker">
      <div className="panel">
        <div className="panel-h"><h2>Open the cash drawer · {boot.register?.name}</h2></div>
        <div className="panel-b col" style={{ gap: 14 }}>
          {can('pos.drawer_open') ? (
            <>
              <p className="muted">Count the cash in the drawer before the first bill and enter it here. This is the opening balance for reconciliation.</p>
              <Field label="Opening cash in drawer"><MoneyInput value={cash} onChange={setCash} big autoFocus onEnter={open} ariaLabel="Opening cash" /></Field>
              <button className="btn primary lg" disabled={busy || cash === null} onClick={open}>Open drawer and start billing</button>
            </>
          ) : (
            <p>The cash drawer for this counter is closed. Ask the owner or a manager to open it with the opening balance.</p>
          )}
        </div>
      </div>
    </div>
  );
}

const NOTES = [200000, 50000, 20000, 10000, 5000, 2000, 1000];

export function CloseDrawer({ onClose, onClosed }: { onClose: () => void; onClosed: () => void }) {
  const { isAdmin } = usePos();
  const [counts, setCounts] = useState<Record<number, string>>({});
  const [coins, setCoins] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [result, setResult] = useState<any>(null);
  const total = useMemo(() => NOTES.reduce((a, n) => a + n * (Number(counts[n]) || 0), 0) + (coins ?? 0), [counts, coins]);
  const submit = async () => {
    try {
      const r = await posApi.post('/api/pos/drawer/close', { countedCash: total, note });
      if (r.session) setResult(r.session);
      else { toast('Drawer closed. Your count has been recorded.', 'ok'); onClosed(); }
    } catch (e) { toast(errMsg(e), 'error'); }
  };
  if (result) {
    return (
      <Modal title="Drawer closed" size="narrow" onClose={onClosed} footer={<button className="btn primary" onClick={onClosed}>Done</button>}>
        <div className="totals">
          <div><span>Expected</span><b>{formatINR(result.expected_cash)}</b></div>
          <div><span>Counted</span><b>{formatINR(result.counted_cash)}</b></div>
          <div><span>Difference</span><b style={{ color: result.discrepancy === 0 ? 'var(--green)' : 'var(--red)' }}>{formatINR(result.discrepancy)}</b></div>
        </div>
      </Modal>
    );
  }
  return (
    <Modal title="Close cash drawer" onClose={onClose} footer={confirm ? <>
      <button className="btn" onClick={() => setConfirm(false)}>Back</button>
      <button className="btn primary" onClick={submit}>Yes, close drawer with {formatINR(total)}</button>
    </> : <>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" onClick={() => setConfirm(true)}>Continue</button>
    </>}>
      {confirm ? (
        <p>You counted <b>{formatINR(total)}</b>. After closing, billing on this counter stops until the drawer is opened again. Closed counts cannot be changed.</p>
      ) : (
        <>
          <p className="small muted">Count all the cash in the drawer. {isAdmin ? '' : 'For security, the expected amount is not shown; the owner sees any difference.'}</p>
          <div className="denoms">
            {NOTES.map((n) => (
              <div key={n} className="denom">
                <span className="num" style={{ textAlign: 'left' }}>₹{n / 100} ×</span>
                <input className="input" inputMode="numeric" value={counts[n] ?? ''} onChange={(e) => setCounts({ ...counts, [n]: e.target.value.replace(/\D/g, '') })} aria-label={`Number of ${n / 100} rupee notes`} />
                <span className="num">{formatINR(n * (Number(counts[n]) || 0))}</span>
              </div>
            ))}
            <div className="denom"><span>Coins</span><MoneyInput value={coins} onChange={setCoins} /><span /></div>
          </div>
          <div className="row" style={{ fontSize: 18 }}><span>Total counted</span><b className="right num">{formatINR(total)}</b></div>
          <Field label="Note (optional)"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        </>
      )}
    </Modal>
  );
}

export function Payout({ onClose }: { onClose: () => void }) {
  const cats = useAsync(() => posApi.get('/api/pos/expense-categories'), []);
  const [amount, setAmount] = useState<number | null>(null);
  const [cat, setCat] = useState('');
  const [desc, setDesc] = useState('');
  const [busy, setBusy] = useState(false);
  const ok = amount && cat && desc.trim();
  return (
    <Modal title="Pay cash out of the drawer" size="narrow" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={!ok || busy} onClick={async () => {
        setBusy(true);
        try { await posApi.post('/api/pos/drawer/payout', { amount, categoryId: Number(cat), description: desc }); toast('Payout recorded', 'ok'); onClose(); } catch (e) { toast(errMsg(e), 'error'); } finally { setBusy(false); }
      }}>Record payout</button>
    </>}>
      <p className="small muted">Use this when cash is taken from the drawer to pay for something (for example, tea or a delivery). The owner sees every payout.</p>
      <Field label="Amount"><MoneyInput value={amount} onChange={setAmount} autoFocus /></Field>
      <Field label="Category">
        <select className="select" value={cat} onChange={(e) => setCat(e.target.value)}>
          <option value="">Choose…</option>
          {(cats.data ?? []).map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </Field>
      <Field label="What was it for?"><input className="input" value={desc} onChange={(e) => setDesc(e.target.value)} /></Field>
    </Modal>
  );
}

export function MyBills({ onClose, onRefund }: { onClose: () => void; onRefund: (sale: any) => void }) {
  const [days, setDays] = useState(1);
  const list = useAsync(() => posApi.get(`/api/pos/sales/mine?days=${days}`), [days]);
  const [open, setOpen] = useState<number | null>(null);
  return (
    <Modal title="My bills" size="wide" onClose={onClose}>
      <div className="row">
        <div className="seg">
          {[[1, 'Today'], [7, 'Last 7 days']].map(([d, l]) => <button key={d} className={days === d ? 'on' : ''} onClick={() => setDays(d as number)}>{l}</button>)}
        </div>
        <span className="muted small right">{list.data?.length ?? 0} bills</span>
      </div>
      <div className="table-wrap" style={{ maxHeight: 420 }}>
        <table className="t">
          <thead><tr><th>Bill no</th><th>Time</th><th>Payment</th><th className="num">Total</th><th className="num">Change</th><th /></tr></thead>
          <tbody>
            {(list.data ?? []).map((s: any) => (
              <tr key={s.id} className="click" onClick={() => setOpen(s.id)}>
                <td className="mono">{s.bill_no}</td>
                <td>{days === 1 ? fmtTime(s.created_at) : fmtDateTime(s.created_at)}</td>
                <td>{s.methods}</td>
                <td className="num">{formatINR(s.total)}</td>
                <td className="num">{formatINR(s.change_returned)}</td>
                <td>{s.refunded > 0 && <span className="badge amber">Refunded {formatINR(s.refunded)}</span>}{s.pending_refunds > 0 && <span className="badge grey">Refund pending</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.data?.length === 0 && <div className="empty">No bills.</div>}
      </div>
      {open && <BillDetail id={open} onClose={() => setOpen(null)} onRefund={(s) => { setOpen(null); onRefund(s); }} />}
    </Modal>
  );
}

export function BillDetail({ id, onClose, onRefund }: { id: number; onClose: () => void; onRefund?: (sale: any) => void }) {
  const { can } = usePos();
  const s = useAsync(() => posApi.get(`/api/pos/sales/${id}`), [id]);
  const d = s.data;
  const printed = d?.prints?.some((p: any) => p.status === 'printed');
  return (
    <Modal title={d ? `Bill ${d.bill_no}` : 'Bill'} onClose={onClose} footer={d && <>
      {onRefund && can('pos.refund_request') && d.refundable > 0 && <button className="btn" onClick={() => onRefund(d)}>Refund / cancel…</button>}
      <span className="spacer" />
      {(!printed || can('pos.reprint')) && <button className="btn primary" onClick={() => printSale(d.id, { duplicate: printed })}>{printed ? 'Print duplicate' : 'Print receipt'}</button>}
    </>}>
      {s.error && <div className="alert error">{s.error}</div>}
      {d && <SaleBody d={d} />}
    </Modal>
  );
}

export function SaleBody({ d }: { d: any }) {
  return (
    <>
      <div className="row small muted"><span>{fmtDateTime(d.created_at)}</span><span>·</span><span>{d.employee_name} ({d.employee_code})</span><span>·</span><span>{d.register_name}</span></div>
      <table className="t">
        <thead><tr><th>Item</th><th className="num">Qty</th><th className="num">Price</th><th className="num">Amount</th></tr></thead>
        <tbody>
          {d.items.map((i: any) => (
            <tr key={i.id}><td>{i.name}{i.discount > 0 && <span className="small muted"> (−{formatINR(i.discount)})</span>}</td><td className="num">{formatQty(i.qty_milli)}</td><td className="num">{formatINR(i.unit_price)}</td><td className="num">{formatINR(i.line_total)}</td></tr>
          ))}
        </tbody>
      </table>
      <div className="totals">
        {d.cgst + d.sgst + d.igst > 0 && <div><span className="muted">GST included</span><span className="num">{formatINR(d.cgst + d.sgst + d.igst)}</span></div>}
        <div className="grand"><span>Total</span><span className="num">{formatINR(d.total)}</span></div>
        {d.payments.map((p: any) => <div key={p.id}><span className="muted">{p.method_name}{p.reference ? ` (${p.reference})` : ''}</span><span className="num">{formatINR(p.amount)}</span></div>)}
        <div><span className="muted">Received</span><span className="num">{formatINR(d.amount_received)}</span></div>
        <div><span className="muted">Change returned</span><span className="num">{formatINR(d.change_returned)}</span></div>
        {d.credit && <>
          <div><span className="muted">On credit to {d.credit.creditor_name}</span><span className="num">{formatINR(d.credit.credit)}</span></div>
          {d.credit.credit_refunded > 0 && <div><span className="muted">Credit taken back (refund)</span><span className="num">−{formatINR(d.credit.credit_refunded)}</span></div>}
          <div><span className="muted">Paid later</span><span className="num">−{formatINR(d.credit.paid)}</span></div>
          <div className="grand"><span>Still pending</span><span className="num">{formatINR(d.credit.pending)}</span></div>
        </>}
      </div>
      {d.refunds.length > 0 && (
        <div className="col">
          <h3>Refunds and cancellations</h3>
          {d.refunds.map((f: any) => (
            <div key={f.id} className="row small">
              <span className={`badge ${f.status === 'approved' ? 'amber' : f.status === 'rejected' ? 'grey' : ''}`}>{f.status}</span>
              <span>{f.type} {formatINR(f.amount)} by {f.method_code === CREDIT_METHOD ? 'credit' : f.method_code} · {f.reason}</span>
              <span className="muted right">{f.refund_no ?? ''}</span>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

/** "Credit" lowers what the customer owes, so it is offered only on bills sold on credit. */
export function refundMethods<T extends { code: string; name: string }>(methods: T[], sale: any): { code: string; name: string }[] {
  const money = methods.filter((m) => m.code !== CREDIT_METHOD);
  return sale?.credit ? [{ code: CREDIT_METHOD, name: 'Credit (lower what they owe)' }, ...money] : money;
}

export function CreditRefundHint({ c, total }: { c: any; total: number }) {
  return <div className="alert warn">Sold on credit to {c.creditor_name}: {formatINR(c.pending)} is still owed and {formatINR(total - c.credit + c.paid)} was paid. Choose "Credit" to take it off what they owe; give money back only for the part they paid.</div>;
}

export function RefundDialog({ initialSale, onClose }: { initialSale: any; onClose: () => void }) {
  const { boot } = usePos();
  const [billNo, setBillNo] = useState(initialSale?.bill_no ?? '');
  const [sale, setSale] = useState<any>(initialSale);
  const [type, setType] = useState<'refund' | 'cancellation'>('refund');
  const [amount, setAmount] = useState<number | null>(null);
  const [method, setMethod] = useState('cash');
  const [reason, setReason] = useState('');
  const [restock, setRestock] = useState(true);
  const [qty, setQty] = useState<Record<number, string>>({});
  const [approve, setApprove] = useState(false);
  const [appr, setAppr] = useState({ code: '', secret: '' });
  const [busy, setBusy] = useState(false);
  const [key] = useState(uuid());

  useEffect(() => { if (initialSale && initialSale.refundable === undefined) lookup(); }, []);
  const lookup = async () => {
    try { setSale(await posApi.get(`/api/pos/sales/lookup?billNo=${encodeURIComponent(billNo.trim())}`)); } catch (e) { toast(errMsg(e), 'error'); setSale(null); }
  };
  useEffect(() => { if (sale?.payments?.[0]) setMethod(sale.payments[0].method_code); }, [sale?.id]);

  const itemsToReturn = sale?.mode === 'itemized' ? sale.items.filter((i: any) => Number(qty[i.id]) > 0).map((i: any) => ({ saleItemId: i.id, qtyMilli: Math.round(Number(qty[i.id]) * 1000) })) : [];
  const amt = type === 'cancellation' ? sale?.refundable : amount;
  const ok = sale && amt && amt > 0 && reason.trim().length >= 3 && (!approve || (appr.code && appr.secret));

  const submit = async () => {
    setBusy(true);
    try {
      const r = await posApi.post('/api/pos/refunds', {
        idempotencyKey: key, saleId: sale.id, type, amount: type === 'refund' ? amount : undefined, method, reason, restock: restock && itemsToReturn.length > 0,
        items: itemsToReturn, ...(approve ? { approver: appr } : {}),
      });
      if (r.status === 'approved') toast(`${type === 'refund' ? 'Refund' : 'Cancellation'} approved (${r.refund_no}). ${r.kind === 'cash' ? `Give the customer ${formatINR(r.amount)} from the drawer.` : ''}`, 'ok', undefined, 10000);
      else toast('Request sent to the owner for approval. Do not hand over money until it is approved.', 'ok', undefined, 8000);
      onClose();
    } catch (e) { toast(errMsg(e), 'error'); } finally { setBusy(false); }
  };

  return (
    <Modal title="Refund or cancel a bill" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Close</button>
      <button className="btn primary" disabled={!ok || busy} onClick={submit}>{approve ? 'Approve and record' : 'Send for approval'}</button>
    </>}>
      <div className="row" style={{ alignItems: 'flex-end' }}>
        <Field label="Bill number" className="grow"><input className="input mono" value={billNo} onChange={(e) => setBillNo(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && lookup()} placeholder="INV/26-27/00001" autoFocus={!initialSale} /></Field>
        <button className="btn" onClick={lookup}>Find</button>
      </div>
      {sale && (
        <>
          <div className="alert info">Bill total {formatINR(sale.total)} · paid by {sale.payments.map((p: any) => p.method_name).join(' + ')} · can still refund <b>{formatINR(sale.refundable)}</b></div>
          {sale.credit && <CreditRefundHint c={sale.credit} total={sale.total} />}
          {sale.refundable <= 0 ? <div className="alert warn">Nothing left to refund on this bill (or a request is already waiting for approval).</div> : (
            <>
              <div className="seg">
                <button className={type === 'refund' ? 'on' : ''} onClick={() => setType('refund')}>Refund part / all</button>
                <button className={type === 'cancellation' ? 'on' : ''} onClick={() => setType('cancellation')}>Cancel whole bill</button>
              </div>
              <div className="grid2">
                {type === 'refund' ? <Field label="Refund amount"><MoneyInput value={amount} onChange={setAmount} /></Field> : <Field label="Amount"><div className="input" style={{ display: 'flex', alignItems: 'center' }}>{formatINR(sale.refundable)}</div></Field>}
                <Field label="Pay back by">
                  <select className="select" value={method} onChange={(e) => setMethod(e.target.value)}>
                    {refundMethods(boot.paymentMethods, sale).map((m) => <option key={m.code} value={m.code}>{m.name}</option>)}
                  </select>
                </Field>
              </div>
              <Field label="Reason"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. damaged item returned" /></Field>
              {sale.mode === 'itemized' && (
                <div className="col">
                  <label className="check"><input type="checkbox" checked={restock} onChange={(e) => setRestock(e.target.checked)} /> Put returned items back into stock</label>
                  {restock && sale.items.filter((i: any) => i.product_id).map((i: any) => (
                    <div key={i.id} className="row small"><span className="grow">{i.name} (sold {formatQty(i.qty_milli)})</span><input className="input" style={{ width: 80 }} placeholder="qty" value={qty[i.id] ?? ''} onChange={(e) => setQty({ ...qty, [i.id]: e.target.value.replace(/[^\d.]/g, '') })} /></div>
                  ))}
                </div>
              )}
              <label className="check"><input type="checkbox" checked={approve} onChange={(e) => setApprove(e.target.checked)} /> The owner/manager is here and will approve now</label>
              {approve && (
                <div className="grid2">
                  <Field label="Owner/manager code"><input className="input" value={appr.code} onChange={(e) => setAppr({ ...appr, code: e.target.value })} /></Field>
                  <Field label="Their PIN or password"><input className="input" type="password" value={appr.secret} onChange={(e) => setAppr({ ...appr, secret: e.target.value })} /></Field>
                </div>
              )}
            </>
          )}
        </>
      )}
    </Modal>
  );
}
