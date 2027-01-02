import { useState } from 'react';
import { ExportButtons, RangePicker, adminApi, rangeQuery, useRange } from './common';
import { Spinner, useAsync } from '../lib/components';
import { formatINR, formatQty } from '../../shared/money';
import { fmtDateTime } from '../lib/api';

const LIST: [string, string, string][] = [
  ['sales-summary', 'Sales summary', 'Daily, weekly, monthly or yearly sales with payment split'],
  ['transactions', 'Transactions', 'Every bill with payment and change'],
  ['employees', 'Employee performance', 'Bills, sales, discounts, refunds and hours per employee'],
  ['payments', 'Payment methods', 'Cash / UPI / card / other breakdown'],
  ['expenses', 'Expenses', 'All expenses with category totals'],
  ['cash', 'Cash reconciliation', 'Drawer sessions: expected vs counted'],
  ['inventory', 'Inventory', 'Current stock, value and low-stock items'],
  ['stock-movements', 'Stock movements', 'Purchases, sales, returns and adjustments'],
  ['refunds', 'Refunds & cancellations', 'Requests, approvals and rejections'],
  ['creditors', 'Credit customers', 'Who owes how much, as of now'],
  ['credit-payments', 'Credit payments received', 'Money collected for earlier credit bills'],
  ['gst', 'GST summary', 'Taxable value and CGST/SGST/IGST by HSN and rate'],
  ['attendance', 'Attendance', 'Shift start and end times'],
  ['audit', 'Audit log', 'Every recorded action'],
];

function cell(v: any, type?: string) {
  if (v === null || v === undefined || v === '') return '—';
  if (type === 'money') return formatINR(v);
  if (type === 'qty') return formatQty(v);
  if (type === 'percent') return `${Number(v).toFixed(1)}%`;
  if (type === 'datetime') return fmtDateTime(v);
  return String(v);
}

export function Reports() {
  const [type, setType] = useState('sales-summary');
  const [range, setRange] = useRange('30d');
  const [groupBy, setGroupBy] = useState('day');
  const extra = type === 'sales-summary' ? `groupBy=${groupBy}` : '';
  const rep = useAsync(() => adminApi.get(`/api/admin/reports/${type}?${rangeQuery(range)}&${extra}`), [type, range.from, range.to, groupBy]);
  const r = rep.data;
  return (
    <div className="page">
      <div className="page-h"><h1>Reports</h1></div>
      <div style={{ display: 'grid', gridTemplateColumns: '260px 1fr', gap: 18, alignItems: 'start' }}>
        <div className="panel">
          {LIST.map(([k, l, d]) => (
            <div key={k} onClick={() => setType(k)} style={{ padding: '10px 14px', borderBottom: '1px solid var(--line)', cursor: 'pointer', background: type === k ? 'var(--navy-50)' : undefined, borderLeft: type === k ? '3px solid var(--navy-700)' : '3px solid transparent' }}>
              <div style={{ fontWeight: 600 }}>{l}</div><div className="small muted">{d}</div>
            </div>
          ))}
        </div>
        <div className="col" style={{ gap: 14, minWidth: 0 }}>
          <div className="filters">
            <RangePicker value={range} onChange={setRange} />
            {type === 'sales-summary' && (
              <div className="seg">{[['day', 'Daily'], ['week', 'Weekly'], ['month', 'Monthly'], ['year', 'Yearly']].map(([k, l]) => <button key={k} className={groupBy === k ? 'on' : ''} onClick={() => setGroupBy(k)}>{l}</button>)}</div>
            )}
            <span className="spacer" />
            <ExportButtons type={type} range={range} extra={extra} />
          </div>
          <div className="panel">
            <div className="panel-h"><div><h2>{r?.title ?? '…'}</h2><div className="small muted">{r?.subtitle}</div></div></div>
            {rep.loading && !r ? <div className="panel-b"><Spinner /></div> : rep.error ? <div className="panel-b alert error">{rep.error}</div> : r && (
              <>
                {r.summary.length > 0 && (
                  <div className="panel-b row wrap" style={{ gap: 24, borderBottom: '1px solid var(--line)' }}>
                    {r.summary.map((s: any) => <div key={s.label} className="col" style={{ gap: 2 }}><span className="small muted">{s.label}</span><b>{cell(s.value, s.type)}</b></div>)}
                  </div>
                )}
                <div className="table-wrap" style={{ maxHeight: 560 }}>
                  <table className="t">
                    <thead><tr>{r.columns.map((c: any) => <th key={c.key} className={['money', 'number', 'qty', 'percent'].includes(c.type) ? 'num' : ''}>{c.label}</th>)}</tr></thead>
                    <tbody>{r.rows.slice(0, 1000).map((row: any, i: number) => <tr key={i}>{r.columns.map((c: any) => <td key={c.key} className={['money', 'number', 'qty', 'percent'].includes(c.type) ? 'num' : ''} style={c.key === 'details' ? { maxWidth: 320, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } : undefined}>{cell(row[c.key], c.type)}</td>)}</tr>)}</tbody>
                  </table>
                  {r.rows.length === 0 && <div className="empty">No records for this period.</div>}
                  {r.rows.length > 1000 && <div className="empty">Showing the first 1,000 rows. Export to see all {r.rows.length}.</div>}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
