import { useEffect, useRef, useState } from 'react';
import { Brand, errMsg } from '../lib/components';
import { posApi } from './context';

export interface LockedUser { employeeCode: string; fullName: string }
interface Staff { employeeCode: string; fullName: string }

/**
 * Login, lock screen and "Switch cashier" in one: pick a name (or type an employee code) and enter that person's own PIN.
 * With `locked`, that cashier's PIN resumes where they stopped; anybody else's PIN switches to them.
 */
export function LoginScreen({ message, locked, switching, onLoggedIn }: { message: string; locked: LockedUser | null; switching: boolean; onLoggedIn: () => void }) {
  const [code, setCode] = useState(locked && !switching ? locked.employeeCode : '');
  const [typing, setTyping] = useState(!locked);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [pin, setPin] = useState('');
  const [err, setErr] = useState(locked ? '' : message);
  const [busy, setBusy] = useState(false);
  const [shop, setShop] = useState('');
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    posApi.get('/api/health').then((h) => setShop(h.shopName)).catch(() => {});
    posApi.get<Staff[]>('/api/auth/pos-staff').then(setStaff).catch(() => {});
  }, []);

  const people: Staff[] = locked ? [locked, ...staff.filter((s) => s.employeeCode !== locked.employeeCode)] : staff;
  const picked = typing ? undefined : people.find((p) => p.employeeCode === code);
  const pick = (c: string) => { setTyping(false); setCode(c); setPin(''); setErr(''); };

  const submit = async () => {
    if (busy || !code.trim() || pin.length < 4) return;
    setBusy(true);
    setErr('');
    const employeeCode = code.trim();
    const login = async () => posApi.setToken((await posApi.post('/api/auth/pos-login', { employeeCode, pin })).token);
    try {
      if (locked && posApi.token && employeeCode.toUpperCase() === locked.employeeCode.toUpperCase()) {
        try {
          const r = await posApi.post('/api/auth/pos-unlock', { pin });
          if (r.token) posApi.setToken(r.token);
        } catch (e: any) {
          // The login itself has expired or was ended: the same PIN starts a new one.
          if (e.code !== 'session_expired' && e.code !== 'unauthenticated') throw e;
          posApi.setToken(null);
          await login();
        }
      } else await login();
      onLoggedIn();
    } catch (e) {
      setErr(errMsg(e));
      setPin('');
    } finally {
      setBusy(false);
    }
  };

  const press = (k: string) => {
    if (k === '⌫') setPin((p) => p.slice(0, -1));
    else if (k === 'C') setPin('');
    else setPin((p) => (p.length < 8 ? p + k : p));
  };

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (document.activeElement === codeRef.current) return;
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') press('⌫');
      else if (e.key === 'Enter') { e.preventDefault(); void submit(); }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  });

  const resuming = !!locked && picked?.employeeCode === locked.employeeCode;
  return (
    <div className="auth-wrap">
      <div className="auth-card" style={{ width: 400 }} data-testid={locked ? 'lock-screen' : 'login-screen'}>
        <Brand sub={shop ? `${shop} · Billing` : 'Billing'} />
        <div>
          <h2>{!locked ? 'Employee login' : switching ? 'Switch cashier' : 'Screen locked'}</h2>
          <p className="small muted">{!locked ? 'Enter your employee code, then your PIN.' : picked ? `Enter the PIN of ${picked.fullName}.` : typing ? 'Enter your employee code, then your PIN.' : 'Choose your name, then enter your PIN.'}</p>
        </div>
        {locked && message && !err && <div className="alert info">{message}</div>}
        {err && <div className="alert error">{err}</div>}
        {people.length > 0 && (
          <div className="staff-list" role="group" aria-label="Cashiers on shift">
            {people.map((p) => (
              <button key={p.employeeCode} className={`staff ${picked?.employeeCode === p.employeeCode ? 'on' : ''}`} onClick={(e) => { pick(p.employeeCode); e.currentTarget.blur(); }}>{p.fullName}</button>
            ))}
            {!typing && <button className="staff other" onClick={() => { setTyping(true); setCode(''); setPin(''); setErr(''); setTimeout(() => codeRef.current?.focus(), 0); }}>Someone else…</button>}
          </div>
        )}
        {typing && (
          <input ref={codeRef} className="input" style={{ height: 44, fontSize: 18, textTransform: 'uppercase' }} placeholder="Employee code" autoFocus value={code}
            onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); codeRef.current?.blur(); } }} aria-label="Employee code" />
        )}
        <div className="pin-dots" aria-label="PIN">{Array.from({ length: Math.max(4, pin.length) }, (_, i) => <span key={i} className={i < pin.length ? 'on' : ''} />)}</div>
        <div className="keypad">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '⌫'].map((k) => <button key={k} onClick={(e) => { press(k); e.currentTarget.blur(); }} aria-label={k === '⌫' ? 'Backspace' : k}>{k}</button>)}
        </div>
        <button className="btn primary lg block" disabled={busy || !code || pin.length < 4} onClick={() => void submit()}>{busy ? 'Checking…' : resuming ? 'Unlock' : locked ? 'Switch' : 'Start billing'}</button>
      </div>
    </div>
  );
}
