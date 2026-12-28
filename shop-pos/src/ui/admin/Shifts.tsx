import { useState } from 'react';
import { ExportButtons, RangePicker, adminApi, rangeQuery, useRange } from './common';
import { Field, Modal, errMsg, toast, useAsync } from '../lib/components';
import { formatINR } from '../../shared/money';
import { fmtDateTime } from '../lib/api';

const money = (v: number | null | undefined, none = '—') => (v === null || v === undefined ? none : formatINR(v));
const BADGE: Record<string, string> = { 'On shift': 'green', 'Needs review': 'red', Ended: 'grey', 'Not counted': 'amber', 'Not recorded': 'grey' };
const diffStyle = (v: number | null) => ({ color: v ? 'var(--red)' : undefined, fontWeight: v ? 650 : undefined });

export function ShiftsPage() {
  const [range, setRange] = useRange('7d');
  const list = useAsync(() => adminApi.get(`/api/admin/shifts?${rangeQuery(range)}`), [range.from, range.to]);
  const [open, setOpen] = useState<any>(null);
  return (
    <div className="page">
      <div className="page-h"><h1>Shifts</h1><ExportButtons type="shifts" range={range} /></div>
      <div className="alert info">Cashiers count the drawer when their shift starts and ends, without seeing the expected amount. If two cashiers share a drawer, a difference belongs to the drawer, not to one person.</div>
      <RangePicker value={range} onChange={setRange} />
      <div className="panel table-wrap">
        <table className="t">
          <thead><tr><th>Employee</th><th>Counter</th><th>Start</th><th>End</th><th className="num">Opening count</th><th className="num">Bills</th><th className="num">Sales</th><th className="num">Closing count</th><th className="num">Expected</th><th className="num">Difference</th><th>Status</th></tr></thead>
          <tbody>
            {(list.data ?? []).map((s: any) => (
              <tr key={s.id} className="click" onClick={() => setOpen(s)}>
                <td>{s.full_name}</td><td>{s.register || '—'}</td><td>{fmtDateTime(s.started_at)}</td><td>{s.ended_at ? fmtDateTime(s.ended_at) : '—'}</td>
                <td className="num">{money(s.opening_cash)}</td><td className="num">{s.bills ?? '—'}</td><td className="num">{money(s.sales_total)}</td>
                <td className="num">{money(s.closing_cash)}</td><td className="num">{money(s.closing_expected)}</td>
                <td className="num" style={diffStyle(s.closing_difference)}>{money(s.closing_difference)}</td>
                <td><span className={`badge ${BADGE[s.status] ?? 'grey'}`}>{s.status}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.data?.length === 0 && <div className="empty">No shifts in this period.</div>}
      </div>
      {open && <ShiftDetail s={open} onClose={() => setOpen(null)} onReviewed={() => { setOpen(null); list.reload(); }} />}
    </div>
  );
}

function ShiftDetail({ s, onClose, onReviewed }: { s: any; onClose: () => void; onReviewed: () => void }) {
  const [note, setNote] = useState('');
  const canReview = s.status === 'Needs review';
  const none = s.cash_recorded ? 'Not counted' : 'Not recorded';
  const row = (l: string, v: React.ReactNode, style?: React.CSSProperties) => <div><span>{l}</span><b style={style}>{v}</b></div>;
  return (
    <Modal title={`${s.full_name} · ${fmtDateTime(s.started_at)}`} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Close</button>
      {canReview && <button className="btn primary" onClick={async () => {
        try { await adminApi.post(`/api/admin/shifts/${s.id}/review`, { note }); toast('Marked as reviewed', 'ok'); onReviewed(); } catch (e) { toast(errMsg(e), 'error'); }
      }}>Mark as reviewed</button>}
    </>}>
      <div className="totals">
        {row('Ended', s.ended_at ? `${fmtDateTime(s.ended_at)} (${s.end_reason})` : 'Still on shift')}
        {row('Bills', s.bills ?? none)}
        {row('Sales', money(s.sales_total, none))}
        {row('Cash', money(s.cash_sales, none))}
        {row('UPI', money(s.upi_sales, none))}
        {row('Card', money(s.card_sales, none))}
        {s.other_sales > 0 && row('Other', money(s.other_sales))}
        {row('Discounts given', money(s.discounts, none))}
        {row('Refunds', money(s.refunds, none))}
        {row('Paid out of the drawer', money(s.payouts, none))}
        {row('Opening count', money(s.opening_cash, none))}
        {s.opening_cash !== null && row('Expected at start', money(s.opening_expected))}
        {s.opening_cash !== null && row('Difference at start', money(s.opening_difference), diffStyle(s.opening_difference))}
        {row('Closing count', money(s.closing_cash, s.ended_at ? none : 'Still on shift'))}
        {s.closing_cash !== null && row('Expected at end', money(s.closing_expected))}
        {s.closing_cash !== null && row('Difference at end', money(s.closing_difference), diffStyle(s.closing_difference))}
      </div>
      {s.close_note && <p>Cashier's note: {s.close_note}</p>}
      {s.reviewed_at && <p className="small muted">Reviewed by {s.reviewed_by_name} on {fmtDateTime(s.reviewed_at)}{s.review_note ? `: ${s.review_note}` : ''}</p>}
      {canReview && <Field label="Review note (optional)"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. checked with the cashier" /></Field>}
    </Modal>
  );
}
