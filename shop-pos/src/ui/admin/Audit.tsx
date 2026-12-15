import { useState } from 'react';
import { ExportButtons, RangePicker, adminApi, rangeQuery, useRange } from './common';
import { errMsg, toast, useAsync } from '../lib/components';
import { fmtDateTime } from '../lib/api';

export function AuditPage() {
  const [range, setRange] = useRange('7d');
  const [q, setQ] = useState('');
  const [sev, setSev] = useState('');
  const list = useAsync(() => adminApi.get(`/api/admin/audit?${rangeQuery(range)}&q=${encodeURIComponent(q)}&severity=${sev}`), [range.from, range.to, q, sev]);
  const [check, setCheck] = useState<any>(null);
  const [checking, setChecking] = useState(false);
  const runCheck = async () => {
    setChecking(true);
    try { setCheck(await adminApi.get('/api/admin/integrity')); } catch (e) { toast(errMsg(e), 'error'); } finally { setChecking(false); }
  };
  return (
    <div className="page">
      <div className="page-h">
        <h1>Audit & security</h1>
        <ExportButtons type="audit" range={range} />
      </div>
      <div className="panel">
        <div className="panel-h">
          <div className="grow"><h3>Data integrity check</h3><div className="small muted">Verifies the database file, the linked fingerprints (hash chain) of every bill and of the audit log, and that no record was removed outside the app.</div></div>
          <button className="btn primary" disabled={checking} onClick={runCheck}>{checking ? 'Checking…' : 'Run check now'}</button>
        </div>
        {check && (
          <div className="panel-b col">
            {check.ok ? <div className="alert ok">All checks passed. {check.chains.salesCount} bills and {check.chains.auditCount} audit entries verified.</div> : <div className="alert error">Problem found. {!check.database.ok && 'The database file reports damage. '}{!check.chains.salesOk && `Sales records were altered outside the app (first problem at ${check.chains.salesBrokenAt}). `}{!check.chains.auditOk && `The audit log was altered outside the app (entry #${check.chains.auditBrokenAt}). `}Restore the most recent good backup and contact your technician.</div>}
          </div>
        )}
      </div>
      <div className="filters">
        <RangePicker value={range} onChange={setRange} />
        <input className="input" placeholder="Search action, record or person" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 260 }} />
        <select className="select" value={sev} onChange={(e) => setSev(e.target.value)}>
          <option value="">All levels</option><option value="alert">Alerts</option><option value="warning">Warnings</option><option value="info">Info</option>
        </select>
      </div>
      <div className="panel table-wrap">
        <table className="t">
          <thead><tr><th>Time</th><th>Who</th><th>Action</th><th>Record</th><th>Details</th><th>Device</th><th>Level</th></tr></thead>
          <tbody>
            {(list.data ?? []).map((a: any) => (
              <tr key={a.id}>
                <td>{fmtDateTime(a.ts)}</td>
                <td>{a.user_name || <span className="faint">system</span>}</td>
                <td className="mono small">{a.action}</td>
                <td className="mono small">{a.entity_id}</td>
                <td className="small muted" style={{ maxWidth: 360, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={a.details}>{a.details !== '{}' ? a.details : ''}</td>
                <td className="small">{a.device_name}{a.ip ? <span className="faint"> {a.ip}</span> : null}</td>
                <td><span className={`badge ${a.severity === 'alert' ? 'red' : a.severity === 'warning' ? 'amber' : 'grey'}`}>{a.severity}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.data?.length === 0 && <div className="empty">No entries.</div>}
      </div>
    </div>
  );
}
