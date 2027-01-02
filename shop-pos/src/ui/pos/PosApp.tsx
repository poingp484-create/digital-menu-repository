import { useCallback, useEffect, useRef, useState } from 'react';
import { PosContext, posApi, printSale, type Bootstrap } from './context';
import { Brand, Modal, Spinner, Toasts, errMsg, toast } from '../lib/components';
import { DeviceChoosers, PrinterSetup, StatusDot, statusLabel, usePrinters } from '../lib/PrinterSetup';
import { connectPrinter, defaultPrinter, keepPrinterConnected, printerStatus } from '../lib/printing';
import { hasPermission, isAdminRole, type Permission, type Role } from '../../shared/permissions';
import { QuickBill } from './QuickBill';
import { BillTabs } from './BillTabs';
import { discardBills, useOpenBills, waitingBills } from './openBills';
import { CreditDialog } from './credit';
import { CloseDrawer, DrawerOpenPanel, MyBills, Payout, RefundDialog } from './dialogs';
import { fmtTime } from '../lib/api';

type Screen = 'loading' | 'offline' | 'unpaired' | 'login' | 'main';

export function PosApp() {
  const [screen, setScreen] = useState<Screen>('loading');
  const [boot, setBoot] = useState<Bootstrap | null>(null);
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    if (!posApi.token) {
      try {
        await posApi.get('/api/health');
        setScreen('login');
      } catch (e: any) {
        setMessage(errMsg(e));
        setScreen('offline');
      }
      return;
    }
    try {
      setBoot(await posApi.get<Bootstrap>('/api/pos/bootstrap'));
      setScreen('main');
    } catch (e: any) {
      if (e.code === 'offline') { setMessage(e.message); setScreen('offline'); }
      else if (e.code === 'device_not_paired') { setMessage(e.message); setScreen('unpaired'); }
      else { posApi.setToken(null); setScreen('login'); }
    }
  }, []);

  useEffect(() => {
    load();
    posApi.onAuthError((e) => {
      posApi.setToken(null);
      setBoot(null);
      if (e.code === 'device_not_paired') { setMessage(e.message); setScreen('unpaired'); }
      else { setMessage(e.message); setScreen('login'); }
    });
  }, [load]);

  return (
    <>
      {screen === 'loading' && <div className="center-screen"><Spinner /></div>}
      {screen === 'offline' && <Offline message={message} onRetry={load} />}
      {screen === 'unpaired' && <Unpaired message={message} />}
      {screen === 'login' && <Login message={message} onLoggedIn={() => { setMessage(''); load(); }} />}
      {screen === 'main' && boot && <Main boot={boot} reload={load} onLocked={(m) => { posApi.setToken(null); setMessage(m); setScreen('login'); }} />}
      <Toasts />
      <DeviceChoosers />
    </>
  );
}

function Offline({ message, onRetry }: { message: string; onRetry: () => void }) {
  useEffect(() => {
    const t = setInterval(onRetry, 5000);
    return () => clearInterval(t);
  }, [onRetry]);
  return (
    <div className="auth-wrap">
      <div className="auth-card">
        <Brand sub="Billing terminal" />
        <h2>Shop server not reachable</h2>
        <p className="muted">{message}</p>
        <p className="small muted">Billing needs the server computer to be switched on with ShopPOS Server running. This screen retries automatically every 5 seconds.</p>
        <div className="row">
          <button className="btn primary" onClick={onRetry}>Retry now</button>
          {window.shoppos?.terminal && <button className="btn" onClick={() => window.shoppos!.terminal!.reset().then(() => location.reload())}>Change server…</button>}
        </div>
      </div>
    </div>
  );
}

function Unpaired({ message }: { message: string }) {
  return (
    <div className="auth-wrap">
      <div className="auth-card">
        <Brand sub="Billing terminal" />
        <h2>This computer is not connected to the shop</h2>
        <p className="muted">{message}</p>
        {window.shoppos?.terminal && <button className="btn primary" onClick={() => window.shoppos!.terminal!.reset().then(() => location.reload())}>Connect to the shop server…</button>}
      </div>
    </div>
  );
}

function Login({ message, onLoggedIn }: { message: string; onLoggedIn: () => void }) {
  const [code, setCode] = useState('');
  const [pin, setPin] = useState('');
  const [err, setErr] = useState(message);
  const [busy, setBusy] = useState(false);
  const [shop, setShop] = useState('');
  const codeRef = useRef<HTMLInputElement>(null);
  useEffect(() => { posApi.get('/api/health').then((h) => setShop(h.shopName)).catch(() => {}); }, []);

  const submit = async (p = pin) => {
    if (!code.trim() || p.length < 4) return;
    setBusy(true);
    setErr('');
    try {
      const r = await posApi.post('/api/auth/pos-login', { employeeCode: code.trim(), pin: p });
      posApi.setToken(r.token);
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
      else if (e.key === 'Enter') submit();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  });

  return (
    <div className="auth-wrap">
      <div className="auth-card" style={{ width: 380 }}>
        <Brand sub={shop ? `${shop} · Billing` : 'Billing'} />
        <div>
          <h2>Employee login</h2>
          <p className="small muted">Enter your employee code, then your PIN.</p>
        </div>
        {err && <div className="alert error">{err}</div>}
        <input ref={codeRef} className="input" style={{ height: 44, fontSize: 18, textTransform: 'uppercase' }} placeholder="Employee code" autoFocus value={code}
          onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); codeRef.current?.blur(); } }} aria-label="Employee code" />
        <div className="pin-dots" aria-label="PIN">{Array.from({ length: Math.max(4, pin.length) }, (_, i) => <span key={i} className={i < pin.length ? 'on' : ''} />)}</div>
        <div className="keypad">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '⌫'].map((k) => <button key={k} onClick={() => press(k)} aria-label={k === '⌫' ? 'Backspace' : k}>{k}</button>)}
        </div>
        <button className="btn primary lg block" disabled={busy || !code || pin.length < 4} onClick={() => submit()}>{busy ? 'Checking…' : 'Start billing'}</button>
      </div>
    </div>
  );
}

function Main({ boot, reload, onLocked }: { boot: Bootstrap; reload: () => Promise<void>; onLocked: (msg: string) => void }) {
  const [mode, setMode] = useState<'quick' | 'itemized'>('quick');
  const [dialog, setDialog] = useState<null | 'bills' | 'refund' | 'close' | 'payout' | 'credit' | 'printer' | 'endshift'>(null);
  const [clock, setClock] = useState(new Date());
  const [lastSale, setLastSale] = useState<any>(null);
  const [refundSale, setRefundSale] = useState<any>(null);
  const printers = usePrinters();
  const waiting = waitingBills(useOpenBills(boot.user.id)).length;
  const printer = defaultPrinter();
  // Billing keeps its receipt printer connected (connects on start, reconnects by itself if the link drops).
  const printerKey = printer ? JSON.stringify(printer) : '';
  useEffect(() => {
    keepPrinterConnected(printer);
    return () => keepPrinterConnected(null);
  }, [printerKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const role = boot.user.role as Role;
  const can = (p: string) => hasPermission(role, boot.user.permissions, p as Permission);

  useEffect(() => { const t = setInterval(() => setClock(new Date()), 15000); return () => clearInterval(t); }, []);

  // Lock the terminal after the configured idle time (the server enforces the same limit).
  useEffect(() => {
    let last = Date.now();
    const bump = () => { last = Date.now(); };
    const evs = ['keydown', 'mousedown', 'touchstart', 'wheel'];
    evs.forEach((e) => window.addEventListener(e, bump, { passive: true }));
    const t = setInterval(() => {
      if (Date.now() - last > boot.idleMinutes * 60_000) {
        posApi.post('/api/auth/pos-logout').catch(() => {});
        onLocked('Locked after inactivity. Log in again to continue.');
      }
    }, 10_000);
    return () => { clearInterval(t); evs.forEach((e) => window.removeEventListener(e, bump)); };
  }, [boot.idleMinutes, onLocked]);

  // Keep the session alive while the cashier is actively working (server idle timer).
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (dialog) return;
      if (e.key === 'F2') { e.preventDefault(); setMode('quick'); }
      else if (e.key === 'F3' && can('pos.itemized')) { e.preventDefault(); setMode('itemized'); }
      else if (e.key === 'F4') { e.preventDefault(); setDialog('bills'); }
      else if (e.key === 'F8') { e.preventDefault(); reconnectPrinter(); }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  });

  const reconnectPrinter = async () => {
    const p = defaultPrinter();
    if (!p) { setDialog('printer'); return; }
    try { await connectPrinter(p); toast('Printer connected', 'ok'); } catch (e) { toast(errMsg(e), 'error', { label: 'Printer setup', run: () => setDialog('printer') }); }
  };

  const onSaleDone = useCallback((sale: any, opts?: { skipAutoPrint?: boolean }) => {
    setLastSale(sale);
    const p = defaultPrinter();
    if (p?.autoPrint && !opts?.skipAutoPrint) void printSale(sale.id, { quietIfNoPrinter: true });
  }, []);

  const lock = () => {
    posApi.post('/api/auth/pos-logout').catch(() => {});
    onLocked('');
  };

  const pst = printerStatus(printer);
  const isAdmin = isAdminRole(role);

  let body: React.ReactNode;
  if (!boot.register) {
    body = <div className="blocker"><div className="panel panel-b col"><h2>No counter assigned</h2><p className="muted">This computer is not assigned to a counter. Ask the owner to assign it in Dashboard → Settings → Counters & devices.</p></div></div>;
  } else if (!boot.drawer.open) {
    body = <DrawerOpenPanel onOpened={reload} />;
  } else {
    body = (
      <>
        <div className="pos-tabs">
          <button className={`pos-tab ${mode === 'quick' ? 'on' : ''}`} onClick={() => setMode('quick')}>Quick bill<kbd>F2</kbd></button>
          {can('pos.itemized') && <button className={`pos-tab ${mode === 'itemized' ? 'on' : ''}`} onClick={() => setMode('itemized')}>Itemised bill{waiting > 0 && <span className="badge amber" style={{ marginLeft: 6 }} title="Unfinished bills">{waiting} open</span>}<kbd>F3</kbd></button>}
        </div>
        <div className="pos-main">
          {mode === 'quick' ? <QuickBill lastSale={lastSale} onOpenBill={() => setDialog('bills')} /> : <BillTabs lastSale={lastSale} />}
        </div>
      </>
    );
  }

  return (
    <PosContext.Provider value={{ boot, reload, can, isAdmin, onSaleDone }}>
      <div className="pos">
        <div className="pos-top">
          <div className="brand-mark">S</div>
          <div className="col" style={{ gap: 0 }}>
            <span className="shop">{boot.shop.name}</span>
            <span className="meta">{boot.register?.name ?? 'No counter'} · {boot.user.fullName} ({boot.user.employeeCode})</span>
          </div>
          <div className="spacer" />
          <button className="pill" onClick={() => (pst.s === 'connected' || pst.s === 'ready' ? setDialog('printer') : reconnectPrinter())} title="Printer (F8 to reconnect)">
            <StatusDot p={printer} /> {printer ? `${printer.name} (${printer.width} mm): ${statusLabel(printer)}` : 'Set up printer'}
          </button>
          <span className="pill" style={{ cursor: 'default' }}><span className={`dot ${boot.drawer.open ? 'green' : 'red'}`} />Drawer {boot.drawer.open ? 'open' : 'closed'}</span>
          <span className="meta">{clock.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</span>
          <button className="tbtn" onClick={() => setDialog('bills')}>My bills<kbd>F4</kbd></button>
          {can('pos.credit') && <button className="tbtn" onClick={() => setDialog('credit')}>Credit</button>}
          {can('pos.refund_request') && <button className="tbtn" onClick={() => { setRefundSale(null); setDialog('refund'); }}>Refund</button>}
          {boot.drawer.open && can('pos.cash_payout') && <button className="tbtn" onClick={() => setDialog('payout')}>Pay out</button>}
          {boot.drawer.open && can('pos.drawer_close') && <button className="tbtn" onClick={() => setDialog('close')}>Close drawer</button>}
          <button className="tbtn" onClick={lock} title="Lock this terminal; your shift continues">Lock</button>
          <button className="tbtn" onClick={() => setDialog('endshift')}>End shift</button>
        </div>
        <div className="pos-body">{body}</div>
      </div>
      {dialog === 'bills' && <MyBills onClose={() => setDialog(null)} onRefund={(s) => { setRefundSale(s); setDialog('refund'); }} />}
      {dialog === 'refund' && <RefundDialog initialSale={refundSale} onClose={() => setDialog(null)} />}
      {dialog === 'close' && <CloseDrawer onClose={() => setDialog(null)} onClosed={() => { setDialog(null); reload(); }} />}
      {dialog === 'credit' && <CreditDialog onClose={() => setDialog(null)} />}
      {dialog === 'payout' && <Payout onClose={() => setDialog(null)} />}
      {dialog === 'printer' && <Modal title="Receipt printer" size="wide" onClose={() => setDialog(null)}><PrinterSetup /></Modal>}
      {dialog === 'endshift' && (
        <Modal title="End your shift?" size="narrow" onClose={() => setDialog(null)} footer={<>
          <button className="btn" onClick={() => setDialog(null)}>Cancel</button>
          <button className="btn primary" onClick={async () => {
            try { await posApi.post('/api/pos/shift/end'); discardBills(boot.user.id); posApi.setToken(null); onLocked('Shift ended. Thank you!'); } catch (e) { toast(errMsg(e), 'error'); }
          }}>End shift and log out</button>
        </>}>
          <p>Your shift started at <b>{fmtTime(boot.shift?.started_at)}</b>. Ending it records your clock-out time.</p>
          {waiting > 0 && <div className="alert warn">You have {waiting} unfinished itemised bill{waiting > 1 ? 's' : ''}. Ending the shift removes {waiting > 1 ? 'them' : 'it'}.</div>}
          {boot.drawer.open && can('pos.drawer_close') && <p className="muted small">If you are the last person on this counter today, close the cash drawer first.</p>}
        </Modal>
      )}
      <span className="hidden">{printers.length}{isAdmin ? 'a' : ''}</span>
    </PosContext.Provider>
  );
}
