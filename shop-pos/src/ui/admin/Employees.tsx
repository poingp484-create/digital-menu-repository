import { useState } from 'react';
import { ExportButtons, RangePicker, adminApi, useAdmin, useRange } from './common';
import { Field, Modal, errMsg, toast, useAsync } from '../lib/components';
import { fmtDateTime } from '../lib/api';
import { formatINR } from '../../shared/money';

export function Employees() {
  const { user } = useAdmin();
  const list = useAsync(() => adminApi.get('/api/admin/users'), []);
  const perms = useAsync(() => adminApi.get('/api/admin/permissions'), []);
  const [edit, setEdit] = useState<any>(null);
  const [pin, setPin] = useState<any>(null);
  const [activity, setActivity] = useState<any>(null);
  const [range, setRange] = useRange('7d');
  return (
    <div className="page">
      <div className="page-h">
        <h1>Employees</h1>
        <button className="btn primary" onClick={() => setEdit({ role: 'cashier', permissions: perms.data?.defaults ?? [] })}>Add employee</button>
      </div>
      <div className="panel table-wrap">
        <table className="t">
          <thead><tr><th>Name</th><th>Code</th><th>Role</th><th>Status</th><th>Last login</th><th /></tr></thead>
          <tbody>
            {(list.data ?? []).map((u: any) => {
              const locked = u.lockedUntil && Date.parse(u.lockedUntil) > Date.now();
              const canEdit = u.role === 'cashier' || user.role === 'owner' || u.id === user.id;
              return (
                <tr key={u.id} style={{ opacity: u.active ? 1 : 0.5 }}>
                  <td>{u.fullName}{u.phone && <div className="small muted">{u.phone}</div>}</td>
                  <td className="mono">{u.employeeCode}</td>
                  <td>{u.role === 'owner' ? 'Owner' : u.role === 'admin' ? 'Administrator' : 'Cashier'}</td>
                  <td>
                    {!u.active ? <span className="badge grey">Disabled</span> : locked ? <span className="badge red">Locked</span> : u.onShift ? <span className="badge green">On shift</span> : <span className="badge grey">Off shift</span>}
                  </td>
                  <td>{fmtDateTime(u.lastLogin)}</td>
                  <td>
                    <div className="row" style={{ justifyContent: 'flex-end' }}>
                      <button className="btn sm ghost" onClick={() => setActivity(u)}>Activity</button>
                      {locked && canEdit && <button className="btn sm" onClick={async () => { await adminApi.post(`/api/admin/users/${u.id}/unlock`); list.reload(); }}>Unlock</button>}
                      {u.onShift && <button className="btn sm" onClick={async () => { await adminApi.post(`/api/admin/users/${u.id}/end-shift`); toast('Shift ended', 'ok'); list.reload(); }}>End shift</button>}
                      {canEdit && <button className="btn sm" onClick={() => setPin(u)}>Reset PIN</button>}
                      {canEdit && <button className="btn sm" onClick={() => setEdit(u)}>Edit</button>}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="panel">
        <div className="panel-h"><h3>Attendance and performance reports</h3><span className="spacer" /><RangePicker value={range} onChange={setRange} /></div>
        <div className="panel-b row wrap">
          <span className="muted">Attendance (shift times):</span><ExportButtons type="attendance" range={range} />
          <span className="muted" style={{ marginLeft: 24 }}>Employee performance:</span><ExportButtons type="employees" range={range} />
        </div>
      </div>
      {edit && perms.data && <EmployeeEditor u={edit} perms={perms.data.permissions} isOwner={user.role === 'owner'} onClose={() => setEdit(null)} onDone={() => { setEdit(null); list.reload(); }} />}
      {pin && <ResetPin u={pin} onClose={() => setPin(null)} />}
      {activity && <Activity u={activity} onClose={() => setActivity(null)} />}
    </div>
  );
}

function EmployeeEditor({ u, perms, isOwner, onClose, onDone }: { u: any; perms: Record<string, string>; isOwner: boolean; onClose: () => void; onDone: () => void }) {
  const isNew = !u.id;
  const [f, setF] = useState({
    fullName: u.fullName ?? '', employeeCode: u.employeeCode ?? '', phone: u.phone ?? '', role: u.role ?? 'cashier', pin: '', password: '', username: u.username ?? '',
    permissions: (u.permissions ?? []) as string[], active: u.active === undefined ? true : u.active,
  });
  const set = (k: Partial<typeof f>) => setF({ ...f, ...k });
  const togglePerm = (p: string) => set({ permissions: f.permissions.includes(p) ? f.permissions.filter((x) => x !== p) : [...f.permissions, p] });
  const save = async () => {
    try {
      if (isNew) await adminApi.post('/api/admin/users', f);
      else await adminApi.put(`/api/admin/users/${u.id}`, { fullName: f.fullName, phone: f.phone, role: f.role, permissions: f.permissions, active: f.active, ...(f.password ? { password: f.password } : {}) });
      toast('Employee saved', 'ok');
      onDone();
    } catch (e) { toast(errMsg(e), 'error'); }
  };
  return (
    <Modal title={isNew ? 'Add employee' : `Edit ${u.fullName}`} onClose={onClose} footer={<>
      {!isNew && u.role !== 'owner' && <label className="check" style={{ marginRight: 'auto' }}><input type="checkbox" checked={f.active} onChange={(e) => set({ active: e.target.checked })} /> Account active</label>}
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={!f.fullName.trim() || (isNew && (!f.employeeCode.trim() || !f.pin))} onClick={save}>Save</button>
    </>}>
      <div className="grid2">
        <Field label="Full name"><input className="input" autoFocus value={f.fullName} onChange={(e) => set({ fullName: e.target.value })} /></Field>
        <Field label="Employee code" hint="Used to log in at the counter"><input className="input mono" disabled={!isNew} value={f.employeeCode} onChange={(e) => set({ employeeCode: e.target.value.toUpperCase() })} /></Field>
        <Field label="Phone"><input className="input" value={f.phone} onChange={(e) => set({ phone: e.target.value })} /></Field>
        {u.role !== 'owner' && (
          <Field label="Role">
            <select className="select" value={f.role} disabled={!isOwner} onChange={(e) => set({ role: e.target.value })}>
              <option value="cashier">Cashier (billing only)</option>
              <option value="admin">Administrator (full dashboard)</option>
            </select>
          </Field>
        )}
        {isNew && <Field label="PIN (4–8 digits)"><input className="input" type="password" inputMode="numeric" maxLength={8} value={f.pin} onChange={(e) => set({ pin: e.target.value.replace(/\D/g, '') })} /></Field>}
        {f.role !== 'cashier' && (
          <>
            {isNew && <Field label="Dashboard username"><input className="input" value={f.username} onChange={(e) => set({ username: e.target.value })} /></Field>}
            <Field label={isNew ? 'Dashboard password' : 'New dashboard password (optional)'} hint="At least 8 characters, letters and numbers"><input className="input" type="password" value={f.password} onChange={(e) => set({ password: e.target.value })} autoComplete="new-password" /></Field>
          </>
        )}
      </div>
      {f.role === 'cashier' && (
        <div className="col">
          <h3>What this cashier may do</h3>
          <p className="small muted">Cashiers never see shop totals, other employees' sales, profit or reports.</p>
          {Object.entries(perms).map(([k, label]) => <label key={k} className="check"><input type="checkbox" checked={f.permissions.includes(k)} onChange={() => togglePerm(k)} /> {label}</label>)}
        </div>
      )}
    </Modal>
  );
}

function ResetPin({ u, onClose }: { u: any; onClose: () => void }) {
  const [pin, setPin] = useState('');
  return (
    <Modal title={`New PIN for ${u.fullName}`} size="narrow" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={pin.length < 4} onClick={async () => { try { await adminApi.post(`/api/admin/users/${u.id}/reset-pin`, { pin }); toast('PIN changed. The employee is logged out everywhere.', 'ok'); onClose(); } catch (e) { toast(errMsg(e), 'error'); } }}>Save PIN</button>
    </>}>
      <Field label="New PIN (4–8 digits)"><input className="input" type="password" inputMode="numeric" maxLength={8} autoFocus value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} /></Field>
    </Modal>
  );
}

function Activity({ u, onClose }: { u: any; onClose: () => void }) {
  const a = useAsync(() => adminApi.get(`/api/admin/users/${u.id}/activity`), [u.id]);
  const d = a.data;
  return (
    <Modal title={`${u.fullName} · activity`} size="wide" onClose={onClose}>
      {d && (
        <>
          <p>Today: <b>{d.sales.n}</b> bills, <b>{formatINR(d.sales.v)}</b></p>
          <h3>Recent shifts</h3>
          <table className="t"><thead><tr><th>Start</th><th>End</th><th>Counter</th><th>Ended</th></tr></thead>
            <tbody>{d.shifts.slice(0, 10).map((s: any) => <tr key={s.id}><td>{fmtDateTime(s.started_at)}</td><td>{s.ended_at ? fmtDateTime(s.ended_at) : <span className="badge green">On shift</span>}</td><td>{s.register_name}</td><td className="small muted">{s.end_reason}</td></tr>)}</tbody></table>
          <h3>Recent actions</h3>
          <table className="t"><thead><tr><th>Time</th><th>Action</th><th>Record</th><th>Details</th></tr></thead>
            <tbody>{d.audit.slice(0, 60).map((x: any) => <tr key={x.id}><td>{fmtDateTime(x.ts)}</td><td>{x.action}</td><td className="mono small">{x.entity_id}</td><td className="small muted ellipsis" style={{ maxWidth: 320 }}>{x.details !== '{}' ? x.details : ''}</td></tr>)}</tbody></table>
        </>
      )}
    </Modal>
  );
}
