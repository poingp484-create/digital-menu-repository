import { useCallback, useEffect, useState } from 'react';
import { AdminContext, adminApi, type AdminUser } from './common';
import { Brand, Field, Spinner, Toasts, errMsg } from '../lib/components';
import { DeviceChoosers } from '../lib/PrinterSetup';
import { adminApiRef } from '../pos/context';
import { Overview } from './Overview';
import { Transactions } from './Transactions';
import { Approvals } from './Approvals';
import { CashPage } from './Cash';
import { Creditors } from './Creditors';
import { Assistant } from './Assistant';
import { Expenses } from './Expenses';
import { Inventory } from './Inventory';
import { Employees } from './Employees';
import { Reports } from './Reports';
import { AuditPage } from './Audit';
import { SettingsPage } from './Settings';

adminApiRef.current = adminApi;

type Screen = 'loading' | 'offline' | 'setup' | 'login' | 'app';

export function AdminApp() {
  const [screen, setScreen] = useState<Screen>('loading');
  const [user, setUser] = useState<AdminUser | null>(null);
  const [msg, setMsg] = useState('');
  const [recoveryKey, setRecoveryKey] = useState('');
  const [recovering, setRecovering] = useState(false);

  const load = useCallback(async () => {
    try {
      const h = await adminApi.get('/api/health');
      if (h.setupRequired) { setScreen('setup'); return; }
      if (!adminApi.token) { setScreen('login'); return; }
      const me = await adminApi.get('/api/auth/admin-me');
      setUser(me.user);
      setScreen('app');
    } catch (e: any) {
      if (e.code === 'offline') { setMsg(e.message); setScreen('offline'); }
      else { adminApi.setToken(null); setScreen('login'); }
    }
  }, []);

  useEffect(() => {
    load();
    adminApi.onAuthError((e) => { adminApi.setToken(null); setUser(null); setMsg(e.message); setScreen('login'); });
  }, [load]);

  return (
    <>
      {screen === 'loading' && <div className="center-screen"><Spinner /></div>}
      {screen === 'offline' && (
        <div className="auth-wrap"><div className="auth-card"><Brand sub="Owner dashboard" /><h2>Server not reachable</h2><p className="muted">{msg}</p><button className="btn primary" onClick={load}>Retry</button></div></div>
      )}
      {screen === 'setup' && <Setup onDone={(t, key) => { adminApi.setToken(t); setRecoveryKey(key); }} />}
      {screen === 'setup' && recoveryKey && <RecoveryKeyScreen recoveryKey={recoveryKey} onDone={() => { setRecoveryKey(''); load(); }} />}
      {screen === 'login' && !recovering && <Login msg={msg} onForgot={() => setRecovering(true)} onDone={(t) => { adminApi.setToken(t); setMsg(''); load(); }} />}
      {screen === 'login' && recovering && <Recover onBack={() => setRecovering(false)} />}
      {screen === 'app' && user && <Shell user={user} onLogout={() => { adminApi.post('/api/auth/admin-logout').catch(() => {}); adminApi.setToken(null); setUser(null); setScreen('login'); }} />}
      <Toasts />
      <DeviceChoosers />
    </>
  );
}

/** Shown once after setup: the only way back in if the owner password is forgotten. */
export function RecoveryKeyScreen({ recoveryKey, onDone }: { recoveryKey: string; onDone: () => void }) {
  const [ok, setOk] = useState(false);
  return (
    <div className="auth-wrap" style={{ position: 'fixed', inset: 0, zIndex: 50 }}>
      <div className="auth-card wide">
        <Brand sub="Owner recovery key" />
        <h2>Write down your recovery key</h2>
        <p className="muted">If you ever forget the owner password, this key lets you set a new one on this computer. There is no other way to recover the owner account. It is shown only now.</p>
        <div className="mono" data-testid="recovery-key" style={{ fontSize: 24, letterSpacing: 1, padding: '16px 18px', background: 'var(--bg-soft, #f1f4f9)', border: '1px dashed var(--line)', borderRadius: 10, textAlign: 'center', userSelect: 'all' }}>{recoveryKey}</div>
        <p className="small muted">Write it on paper and keep it somewhere safe away from the shop counter (not on this computer). Anyone with this key and access to this computer can take over the owner account.</p>
        <label className="check"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} /> I have written down the recovery key</label>
        <div className="row"><span className="spacer" /><button className="btn primary" disabled={!ok} onClick={onDone}>Continue to dashboard</button></div>
      </div>
    </div>
  );
}

function Recover({ onBack }: { onBack: () => void }) {
  const [f, setF] = useState({ recoveryKey: '', newPassword: '', newPassword2: '', newPin: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ username: string; recoveryKey: string } | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (f.newPassword !== f.newPassword2) { setErr('The two passwords do not match'); return; }
    setBusy(true);
    setErr('');
    try { setDone(await adminApi.post('/api/recovery/reset-owner', { recoveryKey: f.recoveryKey, newPassword: f.newPassword, newPin: f.newPin || undefined })); } catch (x) { setErr(errMsg(x)); } finally { setBusy(false); }
  };
  if (done) {
    return (
      <div className="auth-wrap"><div className="auth-card wide">
        <Brand sub="Owner recovery" />
        <div className="alert ok">The owner password was changed. Sign in as <b>{done.username}</b> with the new password.</div>
        <p className="muted">Your old recovery key no longer works. This is your <b>new</b> recovery key — write it down:</p>
        <div className="mono" style={{ fontSize: 22, padding: '14px 16px', border: '1px dashed var(--line)', borderRadius: 10, textAlign: 'center', userSelect: 'all' }}>{done.recoveryKey}</div>
        <div className="row"><span className="spacer" /><button className="btn primary" onClick={onBack}>Go to sign in</button></div>
      </div></div>
    );
  }
  return (
    <div className="auth-wrap">
      <form className="auth-card" onSubmit={submit}>
        <Brand sub="Owner recovery" />
        <div><h2>Forgot the owner password?</h2><p className="small muted">Use the recovery key you wrote down during setup. This works only on the server computer. Other staff should ask the owner to reset their password.</p></div>
        {err && <div className="alert error">{err}</div>}
        <Field label="Recovery key"><input className="input mono" autoFocus value={f.recoveryKey} onChange={(e) => setF({ ...f, recoveryKey: e.target.value.toUpperCase() })} placeholder="XXXX-XXXX-XXXX-XXXX-XXXX" /></Field>
        <Field label="New password" hint="At least 8 characters with letters and numbers"><input className="input" type="password" value={f.newPassword} onChange={(e) => setF({ ...f, newPassword: e.target.value })} autoComplete="new-password" /></Field>
        <Field label="Repeat new password"><input className="input" type="password" value={f.newPassword2} onChange={(e) => setF({ ...f, newPassword2: e.target.value })} autoComplete="new-password" /></Field>
        <Field label="New PIN (optional)"><input className="input" type="password" inputMode="numeric" maxLength={8} value={f.newPin} onChange={(e) => setF({ ...f, newPin: e.target.value.replace(/\D/g, '') })} /></Field>
        <button className="btn primary lg" disabled={busy || !f.recoveryKey || !f.newPassword}>{busy ? 'Checking…' : 'Set new password'}</button>
        <button type="button" className="btn ghost" onClick={onBack}>Back to sign in</button>
      </form>
    </div>
  );
}

function Login({ msg, onDone, onForgot }: { msg: string; onDone: (token: string) => void; onForgot: () => void }) {
  const [u, setU] = useState('');
  const [p, setP] = useState('');
  const [err, setErr] = useState(msg);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try { onDone((await adminApi.post('/api/auth/admin-login', { username: u, password: p })).token); } catch (x) { setErr(errMsg(x)); } finally { setBusy(false); }
  };
  return (
    <div className="auth-wrap">
      <form className="auth-card" onSubmit={submit}>
        <Brand sub="Owner dashboard" />
        <div><h2>Sign in</h2><p className="small muted">For the owner and administrators only.</p></div>
        {err && <div className="alert error">{err}</div>}
        <Field label="Username"><input className="input" autoFocus value={u} onChange={(e) => setU(e.target.value)} autoComplete="username" /></Field>
        <Field label="Password"><input className="input" type="password" value={p} onChange={(e) => setP(e.target.value)} autoComplete="current-password" /></Field>
        <button className="btn primary lg" disabled={busy || !u || !p}>{busy ? 'Signing in…' : 'Sign in'}</button>
        <button type="button" className="btn ghost" onClick={onForgot}>Forgot the owner password?</button>
      </form>
    </div>
  );
}

function Setup({ onDone }: { onDone: (token: string, recoveryKey: string) => void }) {
  const [step, setStep] = useState(1);
  const [shop, setShop] = useState({ name: '', address: '', phone: '', email: '', state: '', gstRegistered: false, gstin: '' });
  const [owner, setOwner] = useState({ fullName: '', username: 'owner', password: '', password2: '', pin: '', employeeCode: 'OWNER' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const s = (k: Partial<typeof shop>) => setShop({ ...shop, ...k });
  const o = (k: Partial<typeof owner>) => setOwner({ ...owner, ...k });
  const finish = async () => {
    if (owner.password !== owner.password2) { setErr('The two passwords do not match'); return; }
    setBusy(true);
    setErr('');
    try { const r = await adminApi.post('/api/setup', { shop, owner }); onDone(r.token, r.recoveryKey); } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <div className="auth-wrap">
      <div className="auth-card wide">
        <Brand sub="First-time setup" />
        <div className="row small muted"><b style={{ color: step === 1 ? 'var(--ink)' : undefined }}>1. Your shop</b><span>→</span><b style={{ color: step === 2 ? 'var(--ink)' : undefined }}>2. Owner account</b></div>
        {err && <div className="alert error">{err}</div>}
        {step === 1 ? (
          <>
            <Field label="Shop name (printed on receipts)"><input className="input" autoFocus value={shop.name} onChange={(e) => s({ name: e.target.value })} /></Field>
            <Field label="Address"><textarea className="textarea" value={shop.address} onChange={(e) => s({ address: e.target.value })} /></Field>
            <div className="grid3">
              <Field label="Phone"><input className="input" value={shop.phone} onChange={(e) => s({ phone: e.target.value })} /></Field>
              <Field label="Email"><input className="input" value={shop.email} onChange={(e) => s({ email: e.target.value })} /></Field>
              <Field label="State"><input className="input" value={shop.state} onChange={(e) => s({ state: e.target.value })} /></Field>
            </div>
            <label className="check"><input type="checkbox" checked={shop.gstRegistered} onChange={(e) => s({ gstRegistered: e.target.checked })} /> My shop is registered for GST</label>
            {shop.gstRegistered && <Field label="GSTIN" hint="15 characters, e.g. 29ABCDE1234F1Z5"><input className="input mono" maxLength={15} value={shop.gstin} onChange={(e) => s({ gstin: e.target.value.toUpperCase() })} /></Field>}
            <div className="row"><span className="spacer" /><button className="btn primary" disabled={!shop.name.trim()} onClick={() => setStep(2)}>Next</button></div>
          </>
        ) : (
          <>
            <p className="small muted">This is the owner account. It can see all money, manage employees and restore backups. Keep the password safe — there is no password reset service.</p>
            <div className="grid2">
              <Field label="Your name"><input className="input" autoFocus value={owner.fullName} onChange={(e) => o({ fullName: e.target.value })} /></Field>
              <Field label="Username (for the dashboard)"><input className="input" value={owner.username} onChange={(e) => o({ username: e.target.value })} /></Field>
              <Field label="Password" hint="At least 8 characters with letters and numbers"><input className="input" type="password" value={owner.password} onChange={(e) => o({ password: e.target.value })} autoComplete="new-password" /></Field>
              <Field label="Repeat password"><input className="input" type="password" value={owner.password2} onChange={(e) => o({ password2: e.target.value })} autoComplete="new-password" /></Field>
              <Field label="Employee code (for billing screen)"><input className="input" value={owner.employeeCode} onChange={(e) => o({ employeeCode: e.target.value.toUpperCase() })} /></Field>
              <Field label="PIN (4–8 digits, for billing and approvals)"><input className="input" inputMode="numeric" type="password" value={owner.pin} onChange={(e) => o({ pin: e.target.value.replace(/\D/g, '') })} maxLength={8} /></Field>
            </div>
            <div className="row"><button className="btn" onClick={() => setStep(1)}>Back</button><span className="spacer" /><button className="btn primary" disabled={busy || !owner.fullName || !owner.password || !owner.pin} onClick={finish}>{busy ? 'Setting up…' : 'Finish setup'}</button></div>
          </>
        )}
      </div>
    </div>
  );
}

const NAV: [string, string][] = [
  ['overview', 'Overview'], ['transactions', 'Transactions'], ['approvals', 'Approvals'], ['cash', 'Cash & drawers'], ['creditors', 'Creditors'],
  ['expenses', 'Expenses'], ['inventory', 'Inventory'], ['employees', 'Employees'], ['reports', 'Reports'], ['audit', 'Audit & security'], ['settings', 'Settings'],
];

function Shell({ user, onLogout }: { user: AdminUser; onLogout: () => void }) {
  const [page, setPage] = useState(() => location.hash.slice(1) || 'overview');
  const [arg, setArg] = useState<any>(null);
  const [pending, setPending] = useState(0);
  const [version, setVersion] = useState(0);
  const go = (p: string, a?: any) => { setPage(p); setVersion((v) => v + 1); setArg(a ?? null); location.hash = p; };
  const refreshBadges = useCallback(() => {
    adminApi.get('/api/admin/refunds?status=pending', { background: true }).then((r) => setPending(r.length)).catch(() => {});
  }, []);
  useEffect(() => { refreshBadges(); const t = setInterval(refreshBadges, 20_000); return () => clearInterval(t); }, [refreshBadges]);

  // Log out after the configured idle time (enforced by the server too).
  useEffect(() => {
    let last = Date.now();
    const bump = () => { last = Date.now(); };
    ['keydown', 'mousedown', 'wheel'].forEach((e) => window.addEventListener(e, bump, { passive: true }));
    let idleMin = 15;
    adminApi.get('/api/admin/settings').then((s) => { idleMin = s.security.adminIdleMinutes; }).catch(() => {});
    const t = setInterval(() => { if (Date.now() - last > idleMin * 60_000) onLogout(); }, 15_000);
    return () => { clearInterval(t); ['keydown', 'mousedown', 'wheel'].forEach((e) => window.removeEventListener(e, bump)); };
  }, [onLogout]);

  const pages: Record<string, React.ReactNode> = {
    overview: <Overview />, transactions: <Transactions initial={arg} />, approvals: <Approvals />, cash: <CashPage />, creditors: <Creditors initial={arg} />, expenses: <Expenses />,
    inventory: <Inventory />, employees: <Employees />, reports: <Reports />, audit: <AuditPage />, settings: <SettingsPage initialTab={arg} />,
  };
  return (
    <AdminContext.Provider value={{ user, go, refreshBadges }}>
      <div className="shell">
        <nav className="side">
          <Brand sub="Owner dashboard" />
          {NAV.slice(0, 8).map(([k, l]) => <button key={k} className={`nav ${page === k ? 'on' : ''}`} onClick={() => go(k)}>{l}{k === 'approvals' && pending > 0 && <span className="count">{pending}</span>}</button>)}
          <div className="nav-sec">Analysis & control</div>
          {NAV.slice(8).map(([k, l]) => <button key={k} className={`nav ${page === k ? 'on' : ''}`} onClick={() => go(k)}>{l}</button>)}
          <div className="side-foot">
            <div><div style={{ color: '#fff', fontWeight: 600 }}>{user.fullName}</div><div>{user.role === 'owner' ? 'Owner' : 'Administrator'}</div></div>
            {window.shoppos?.server && <button className="btn sm" onClick={() => window.shoppos!.server!.openPos()}>Open billing screen</button>}
            <button className="btn sm" onClick={onLogout}>Sign out</button>
          </div>
        </nav>
        {/* A new key reloads the page after the assistant changed something. */}
        <main className="content" key={version}>{pages[page] ?? pages.overview}</main>
        <Assistant onChanged={() => { setVersion((v) => v + 1); refreshBadges(); }} />
      </div>
    </AdminContext.Provider>
  );
}
