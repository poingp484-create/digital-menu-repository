import { useEffect, useState } from 'react';
import { RangePicker, adminApi, rangeQuery, useAdmin, useRange } from './common';
import { Spinner, errMsg } from '../lib/components';
import { formatINR } from '../../shared/money';
import { fmtTime, fmtDate } from '../lib/api';

function Delta({ cur, prev, invert, what = 'sales' }: { cur: number; prev: number; invert?: boolean; what?: string }) {
  if (!prev && !cur) return <span className="d">No change</span>;
  if (!prev) return <span className="d">No {what} in previous period</span>;
  const pct = ((cur - prev) / Math.abs(prev)) * 100;
  const good = invert ? pct < 0 : pct > 0;
  return <span className={`d delta ${pct === 0 ? '' : good ? 'up' : 'down'}`}>{pct > 0 ? '▲' : pct < 0 ? '▼' : ''} {Math.abs(pct).toFixed(1)}% vs previous period</span>;
}

const METHOD_COLORS: Record<string, string> = { cash: '#1f3556', upi: '#3a5f96', card: '#7d97bf', other: '#b9c6da', credit: '#e0a100' };

export function Overview() {
  const { go } = useAdmin();
  const [range, setRange] = useRange('today');
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState('');
  const [updated, setUpdated] = useState<Date | null>(null);

  useEffect(() => {
    let alive = true;
    const load = (bg: boolean) => adminApi.get(`/api/admin/dashboard?${rangeQuery(range)}`, { background: bg }).then((x) => { if (alive) { setD(x); setErr(''); setUpdated(new Date()); } }).catch((e) => alive && setErr(errMsg(e)));
    load(false);
    // Live: new bills from every terminal appear within seconds.
    const t = setInterval(() => load(true), 10_000);
    return () => { alive = false; clearInterval(t); };
  }, [range.from, range.to]);

  if (!d) return <div className="page">{err ? <div className="alert error">{err}</div> : <Spinner />}</div>;
  const c = d.current;
  const p = d.previous;
  const maxTrend = Math.max(1, ...d.trend.map((t: any) => t.total));
  const methods = [['cash', 'Cash', c.cash], ['upi', 'UPI', c.upi], ['card', 'Card', c.card], ['other', 'Other', c.other], ['credit', 'On credit (not paid yet)', c.credit]] as [string, string, number][];
  const collected = methods.reduce((a, m) => a + m[2], 0);
  const trendLabel = (b: any) => (d.trendUnit === 'hour' ? `${String(b).padStart(2, '0')}` : d.trendUnit === 'day' ? String(b).slice(8) : String(b).slice(5));

  return (
    <div className="page">
      <div className="page-h">
        <h1>Overview</h1>
        <span className="small muted">{updated ? `Updated ${updated.toLocaleTimeString('en-IN')}` : ''}</span>
        <RangePicker value={range} onChange={setRange} />
      </div>
      {err && <div className="alert error">{err}</div>}

      {d.alerts.length > 0 && (
        <div className="alerts">
          {d.alerts.map((a: any, i: number) => (
            <div key={i} className={`alert-row ${a.level}`}>
              <span className="grow">{a.text}</span>
              {a.link && <button className="btn sm" onClick={() => go(a.link)}>View</button>}
            </div>
          ))}
        </div>
      )}

      <div className="kpis">
        <div className="kpi"><span className="k">Total sales</span><span className="v" data-testid="kpi-sales">{formatINR(c.grossSales)}</span><Delta cur={c.grossSales} prev={p.grossSales} /></div>
        <div className="kpi"><span className="k">Transactions</span><span className="v">{c.bills}</span><Delta cur={c.bills} prev={p.bills} /></div>
        <div className="kpi"><span className="k">Average bill</span><span className="v">{formatINR(c.averageBill)}</span><Delta cur={c.averageBill} prev={p.averageBill} /></div>
        <div className="kpi"><span className="k">Net sales (after refunds)</span><span className="v">{formatINR(c.netSales)}</span><span className="d">Refunds {formatINR(c.refunds)} ({c.refundCount}) · <span data-testid="kpi-discounts">Discounts given {formatINR(c.discounts ?? 0)}</span></span></div>
        <div className="kpi"><span className="k">Cash collections</span><span className="v" data-testid="kpi-cash">{formatINR(c.cash)}</span><span className="d">Received {formatINR(c.cashReceived)} · change {formatINR(c.changeReturned)}</span></div>
        <div className="kpi"><span className="k">UPI collections</span><span className="v">{formatINR(c.upi)}</span><Delta cur={c.upi} prev={p.upi} /></div>
        <div className="kpi"><span className="k">Card collections</span><span className="v">{formatINR(c.card)}</span><Delta cur={c.card} prev={p.card} /></div>
        <div className="kpi"><span className="k">Total expenses</span><span className="v">{formatINR(c.expenses)}</span><Delta cur={c.expenses} prev={p.expenses} invert what="expenses" /></div>
      </div>

      <div className="two">
        <div className="panel">
          <div className="panel-h"><h3>Sales {d.trendUnit === 'hour' ? 'by hour' : d.trendUnit === 'day' ? 'by day' : 'by month'}</h3><span className="small muted right">{fmtDate(range.from)}{range.to !== range.from ? ` – ${fmtDate(range.to)}` : ''}</span></div>
          <div className="chart">
            {d.trend.every((t: any) => !t.total) ? <div className="empty">No sales in this period.</div> : (
              <>
                <div className="bars">{d.trend.map((t: any) => <div key={t.bucket} className="bar" style={{ height: `${(t.total / maxTrend) * 100}%` }} title={`${t.bucket}: ${formatINR(t.total)} (${t.bills} bills)`} />)}</div>
                <div className="bar-x">{d.trend.map((t: any, i: number) => <span key={t.bucket}>{i % Math.ceil(d.trend.length / 16) === 0 ? trendLabel(t.bucket) : ''}</span>)}</div>
              </>
            )}
          </div>
        </div>
        <div className="panel">
          <div className="panel-h"><h3>Payment methods</h3><span className="small muted right">{formatINR(collected)}</span></div>
          <div className="panel-b">
            <div className="mix">{methods.map(([k, , v]) => v > 0 && <span key={k} style={{ width: `${(v / Math.max(1, collected)) * 100}%`, background: METHOD_COLORS[k] }} />)}</div>
            <div className="legend">
              {methods.map(([k, l, v]) => <div key={k}><span className="sw" style={{ background: METHOD_COLORS[k] }} /><span className="grow">{l}</span><span className="num">{formatINR(v)}</span><span className="small muted" style={{ width: 48, textAlign: 'right' }}>{collected ? ((v / collected) * 100).toFixed(0) : 0}%</span></div>)}
            </div>
            {c.creditCollected > 0 && <p className="small muted" style={{ marginBottom: 0 }}>Also received {formatINR(c.creditCollected)} for earlier credit bills.</p>}
          </div>
        </div>
      </div>

      <div className="split3">
        <div className="panel">
          <div className="panel-h"><h3>Cash position</h3><button className="btn sm right" onClick={() => go('cash')}>Drawers</button></div>
          <div className="panel-b kv">
            <div><span>Opening cash</span><span className="num">{formatINR(d.cash.opening)}</span></div>
            <div><span>Expected closing cash</span><span className="num strong" data-testid="expected-cash">{formatINR(d.cash.expected)}</span></div>
            <div><span>Actual closing cash (counted)</span><span className="num">{d.cash.closedCount ? formatINR(d.cash.actual) : '—'}</span></div>
            <div><span>Cash discrepancy</span><span className="num strong" style={{ color: d.cash.discrepancy === 0 ? undefined : 'var(--red)' }}>{d.cash.closedCount ? formatINR(d.cash.discrepancy) : '—'}</span></div>
            <div><span className="muted small">Open drawers</span><span className="small">{d.cash.sessions.filter((s: any) => s.status === 'open').map((s: any) => s.register_name).join(', ') || 'None'}</span></div>
          </div>
        </div>
        <div className="panel" style={{ gridColumn: 'span 2' }}>
          <div className="panel-h"><h3>Employee activity</h3><button className="btn sm right" onClick={() => go('employees')}>Employees</button></div>
          <div className="table-wrap">
            <table className="t">
              <thead><tr><th>Employee</th><th>Status</th><th className="num">Bills</th><th className="num">Sales</th><th className="num">Refund requests</th></tr></thead>
              <tbody>
                {d.employees.map((e: any) => (
                  <tr key={e.id}>
                    <td>{e.full_name} <span className="muted small">{e.employee_code}</span></td>
                    <td>{e.on_shift ? <span className="badge green">On shift</span> : <span className="badge grey">Off</span>}</td>
                    <td className="num">{e.bills}</td>
                    <td className="num">{formatINR(e.total)}</td>
                    <td className="num">{e.refund_requests}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="panel">
        <div className="panel-h"><h3>Latest bills</h3><button className="btn sm right" onClick={() => go('transactions')}>All transactions</button></div>
        <table className="t">
          <thead><tr><th>Bill</th><th>Time</th><th>Employee</th><th>Counter</th><th>Payment</th><th className="num">Total</th></tr></thead>
          <tbody>
            {d.recent.map((s: any) => (
              <tr key={s.id} className="click" onClick={() => go('transactions', { open: s.id })}>
                <td className="mono">{s.bill_no}</td><td>{fmtTime(s.created_at)}</td><td>{s.employee}</td><td>{s.register}</td><td>{s.methods}</td><td className="num">{formatINR(s.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {d.recent.length === 0 && <div className="empty">No bills yet.</div>}
      </div>
    </div>
  );
}
