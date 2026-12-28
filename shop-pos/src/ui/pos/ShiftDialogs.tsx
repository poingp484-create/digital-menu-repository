import { useMemo, useState } from 'react';
import { Field, Modal, MoneyInput, errMsg, toast } from '../lib/components';
import { posApi, usePos } from './context';
import { hasUnfinishedBill } from './drafts';
import { fmtDateTime, fmtTime } from '../lib/api';
import { formatINR } from '../../shared/money';

const NOTES = [200000, 50000, 20000, 10000, 5000, 2000, 1000];

export function useCashCount() {
  const [counts, setCounts] = useState<Record<number, string>>({});
  const [coins, setCoins] = useState<number | null>(null);
  const total = useMemo(() => NOTES.reduce((a, n) => a + n * (Number(counts[n]) || 0), 0) + (coins ?? 0), [counts, coins]);
  return { counts, setCounts, coins, setCoins, total };
}

/** Counting the drawer note by note. */
export function CashCount({ c }: { c: ReturnType<typeof useCashCount> }) {
  return (
    <>
      <div className="denoms">
        {NOTES.map((n) => (
          <div key={n} className="denom">
            <span className="num" style={{ textAlign: 'left' }}>₹{n / 100} ×</span>
            <input className="input" inputMode="numeric" value={c.counts[n] ?? ''} onChange={(e) => c.setCounts({ ...c.counts, [n]: e.target.value.replace(/\D/g, '') })} aria-label={`Number of ${n / 100} rupee notes`} />
            <span className="num">{formatINR(n * (Number(c.counts[n]) || 0))}</span>
          </div>
        ))}
        <div className="denom"><span>Coins</span><MoneyInput value={c.coins} onChange={c.setCoins} ariaLabel="Coins" /><span /></div>
      </div>
      <div className="row" style={{ fontSize: 18 }}><span>Total counted</span><b className="right num">{formatINR(c.total)}</b></div>
    </>
  );
}

/** Shown once at the start of a shift when the drawer is already open. */
export function ShiftOpeningPanel({ onDone }: { onDone: () => void }) {
  const { boot, isAdmin } = usePos();
  const [cash, setCash] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const send = async (body: object) => {
    setBusy(true);
    try { await posApi.post('/api/pos/shift/opening-count', body); onDone(); } catch (e) { toast(errMsg(e), 'error'); } finally { setBusy(false); }
  };
  const save = () => { if (cash !== null && !busy) void send({ countedCash: cash }); };
  return (
    <div className="blocker">
      <div className="panel">
        <div className="panel-h"><h2>Start your shift · {boot.register?.name}</h2></div>
        <div className="panel-b col" style={{ gap: 14 }}>
          <p className="muted">Count all the cash in the drawer now and enter it here. You do this once per shift, not each time you switch or unlock.</p>
          <Field label="Cash in the drawer now"><MoneyInput value={cash} onChange={setCash} big autoFocus onEnter={save} ariaLabel="Cash in the drawer now" /></Field>
          <button className="btn primary lg" disabled={busy || cash === null} onClick={save}>Save count and start billing</button>
          {isAdmin && <button className="btn ghost" disabled={busy} onClick={() => void send({ skip: true })}>Continue without counting (owner only)</button>}
        </div>
      </div>
    </div>
  );
}

export function EndShift({ onClose, onOver, onEnded }: { onClose: () => void; onOver: () => void; onEnded: () => void }) {
  const { boot, can, isAdmin } = usePos();
  const c = useCashCount();
  const [note, setNote] = useState('');
  const [closeDrawer, setCloseDrawer] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<any>(null);
  const count = boot.drawer.open;
  const end = async (counted: boolean) => {
    setBusy(true);
    try {
      const r = await posApi.post('/api/pos/shift/end', counted ? { countedCash: c.total, closeDrawer, note } : { note });
      onOver();
      if (r.summary) setDone(r.summary); else onEnded();
    } catch (e) { toast(errMsg(e), 'error'); } finally { setBusy(false); }
  };
  if (done) {
    const row = (l: string, v: number | null) => <div><span>{l}</span><b>{v === null ? 'Not counted' : formatINR(v)}</b></div>;
    return (
      <Modal title="Shift ended" size="narrow" onClose={onEnded} footer={<button className="btn primary" onClick={onEnded}>Done</button>}>
        <p className="small muted">{boot.user.fullName} · {fmtDateTime(done.started_at)} to {fmtTime(done.ended_at)}</p>
        <div className="totals" data-testid="shift-summary">
          <div><span>Bills</span><b>{done.bills}</b></div>
          {row('Sales', done.sales_total)}
          {row('Cash', done.cash_sales)}
          {row('UPI', done.upi_sales)}
          {row('Card', done.card_sales)}
          {done.other_sales > 0 && row('Other', done.other_sales)}
          {done.discounts > 0 && row('Discounts given', done.discounts)}
          {done.refunds > 0 && row('Refunds', done.refunds)}
          {done.payouts > 0 && row('Paid out', done.payouts)}
          {row('Opening count', done.opening_cash)}
          {row('Closing count', done.closing_cash)}
          {done.closing_expected != null && row('Expected in drawer', done.closing_expected)}
          {done.closing_difference != null && row('Difference', done.closing_difference)}
        </div>
      </Modal>
    );
  }
  return (
    <Modal title="End your shift" onClose={onClose} footer={!count ? <>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={busy} onClick={() => void end(false)}>End shift and log out</button>
    </> : confirm ? <>
      <button className="btn" onClick={() => setConfirm(false)}>Back</button>
      <button className="btn primary" disabled={busy} onClick={() => void end(true)}>Yes, end shift with {formatINR(c.total)}</button>
    </> : <>
      <button className="btn" onClick={onClose}>Cancel</button>
      {isAdmin && <button className="btn" disabled={busy} onClick={() => void end(false)}>End without counting</button>}
      <button className="btn primary" onClick={() => setConfirm(true)}>Continue</button>
    </>}>
      <p>Your shift started at <b>{fmtTime(boot.shift?.started_at)}</b>.</p>
      {hasUnfinishedBill(boot.user.id) && <div className="alert warn">You have an unfinished bill. Ending the shift discards it.</div>}
      {!count && <p className="muted small">The drawer is closed, so there is nothing more to count.</p>}
      {count && confirm && <p>You counted <b>{formatINR(c.total)}</b>{closeDrawer ? ' and the drawer will be closed. Billing on this counter stops until it is opened again.' : '. The drawer stays open for the next cashier.'} The count cannot be changed afterwards.</p>}
      {count && !confirm && (
        <>
          <p className="small muted">Count all the cash in the drawer. {isAdmin ? '' : 'For security, the expected amount is not shown; the owner sees any difference.'}</p>
          <CashCount c={c} />
          {can('pos.drawer_close') && <label className="check"><input type="checkbox" checked={closeDrawer} onChange={(e) => setCloseDrawer(e.target.checked)} /> I am the last one today: close the cash drawer too</label>}
          <Field label="Note (optional)"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        </>
      )}
    </Modal>
  );
}
