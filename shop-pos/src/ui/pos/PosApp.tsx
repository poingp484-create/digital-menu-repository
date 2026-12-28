import { useCallback, useEffect, useRef, useState } from 'react';
import { PosContext, posApi, printSale, type Bootstrap } from './context';
import { Brand, Modal, Spinner, Toasts, errMsg, toast } from '../lib/components';
import { DeviceChoosers, PrinterSetup, StatusDot, statusLabel, usePrinters } from '../lib/PrinterSetup';
import { connectPrinter, defaultPrinter, keepPrinterConnected, printerStatus } from '../lib/printing';
import { hasPermission, isAdminRole, type Permission, type Role } from '../../shared/permissions';
import { QuickBill } from './QuickBill';
import { Itemized } from './Itemized';
import { CloseDrawer, DrawerOpenPanel, MyBills, Payout, RefundDialog } from './dialogs';
import { LoginScreen, type LockedUser } from './LoginScreen';
import { EndShift, ShiftOpeningPanel } from './ShiftDialogs';
import { clearDrafts, useDraft } from './drafts';

type Screen = 'loading' | 'offline' | 'unpaired' | 'login' | 'main';

// Remembers a lock across a reload of the window, so reloading never skips the PIN.
const LOCK_KEY = 'shoppos.pos.locked';
const readLock = (): LockedUser | null => { try { return JSON.parse(sessionStorage.getItem(LOCK_KEY) ?? 'null'); } catch { return null; } };

export function PosApp() {
  const [screen, setScreen] = useState<Screen>('loading');
  const [boot, setBoot] = useState<Bootstrap | null>(null);
  const [message, setMessage] = useState('');
  const [locked, setLockedState] = useState<LockedUser | null>(readLock);
  const [switching, setSwitching] = useState(false);
  const [printing, setPrinting] = useState(false);
  const cashier = useRef<LockedUser | null>(readLock());

  const setLocked = useCallback((u: LockedUser | null) => {
    if (u) sessionStorage.setItem(LOCK_KEY, JSON.stringify(u)); else sessionStorage.removeItem(LOCK_KEY);
    setLockedState(u);
  }, []);

  /** Covers the billing screen; the unfinished bill is kept for this cashier. */
  const showLock = useCallback((msg: string, sw = false) => {
    setBoot(null);
    setMessage(msg);
    setSwitching(sw);
    setLocked(cashier.current);
    setScreen('login');
  }, [setLocked]);

  const load = useCallback(async () => {
    if (!posApi.token || readLock()) {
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
      const b = await posApi.get<Bootstrap>('/api/pos/bootstrap');
      cashier.current = { employeeCode: b.user.employeeCode, fullName: b.user.fullName };
      setBoot(b);
      setPrinting(true);
      setScreen('main');
    } catch (e: any) {
      if (e.code === 'offline') { setMessage(e.message); setScreen('offline'); }
      else if (e.code === 'device_not_paired') { setMessage(e.message); setScreen('unpaired'); }
      else if (e.status !== 401) { posApi.setToken(null); setScreen('login'); } // 401 is handled below
    }
  }, []);

  useEffect(() => {
    posApi.onAuthError((e) => {
      if (e.code === 'device_not_paired') { posApi.setToken(null); setBoot(null); setMessage(e.message); setScreen('unpaired'); return; }
      // A locked login resumes with the PIN; an expired or ended one needs a new login (same screen, same PIN).
      if (e.code !== 'session_locked') posApi.setToken(null);
      showLock(e.code === 'session_locked' ? '' : e.message);
    });
    load();
  }, [load, showLock]);

  // Billing keeps its receipt printer connected, also while the screen is locked or the cashier changes.
  usePrinters();
  const printer = defaultPrinter();
  const printerKey = printing && printer ? JSON.stringify(printer) : '';
  useEffect(() => {
    if (!printing) return;
    keepPrinterConnected(printer);
    return () => keepPrinterConnected(null);
  }, [printing, printerKey]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      {screen === 'loading' && <div className="center-screen"><Spinner /></div>}
      {screen === 'offline' && <Offline message={message} onRetry={load} />}
      {screen === 'unpaired' && <Unpaired message={message} />}
      {screen === 'login' && <LoginScreen key={`${locked?.employeeCode ?? ''}-${switching}`} message={message} locked={locked} switching={switching}
        onLoggedIn={() => { setMessage(''); setSwitching(false); setLocked(null); load(); }} />}
      {screen === 'main' && boot && <Main key={boot.user.id} boot={boot} reload={load}
        onLock={(m, sw) => { posApi.post('/api/auth/pos-lock', { auto: !!m }).catch(() => {}); showLock(m, sw); }}
        onOver={() => { clearDrafts(boot.user.id); posApi.setToken(null); cashier.current = null; }}
        onEnded={() => { setBoot(null); setLocked(null); setSwitching(false); setMessage(''); setScreen('login'); }} />}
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

function Main({ boot, reload, onLock, onOver, onEnded }: { boot: Bootstrap; reload: () => Promise<void>; onLock: (msg: string, switching?: boolean) => void; onOver: () => void; onEnded: () => void }) {
  const [mode, setMode] = useDraft<'quick' | 'itemized'>(boot.user.id, 'mode', 'quick');
  const [dialog, setDialog] = useState<null | 'bills' | 'refund' | 'close' | 'payout' | 'printer' | 'endshift'>(null);
  const [clock, setClock] = useState(new Date());
  const [lastSale, setLastSale] = useDraft<any>(boot.user.id, 'lastSale', null);
  const [refundSale, setRefundSale] = useState<any>(null);
  const printers = usePrinters();
  const printer = defaultPrinter();
  const role = boot.user.role as Role;
  const can = (p: string) => hasPermission(role, boot.user.permissions, p as Permission);

  useEffect(() => { const t = setInterval(() => setClock(new Date()), 15000); return () => clearInterval(t); }, []);

  // Lock the screen after the configured time without use (the server enforces the same limit). While the cashier
  // is active, the server is told about once a minute, so typing alone also counts as use.
  const lockRef = useRef(onLock);
  lockRef.current = onLock;
  useEffect(() => {
    let last = Date.now();
    let told = last;
    const bump = () => { last = Date.now(); };
    const evs = ['keydown', 'mousedown', 'touchstart', 'wheel'];
    evs.forEach((e) => window.addEventListener(e, bump, { passive: true }));
    const t = setInterval(() => {
      const now = Date.now();
      if (now - last > boot.idleMinutes * 60_000) lockRef.current('Locked after inactivity. Your unfinished bill is kept.');
      else if (last > told && now - told > Math.min(60_000, boot.idleMinutes * 15_000)) { told = now; posApi.post('/api/auth/pos-ping').catch(() => {}); }
    }, 5_000);
    return () => { clearInterval(t); evs.forEach((e) => window.removeEventListener(e, bump)); };
  }, [boot.idleMinutes]);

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

  const pst = printerStatus(printer);
  const isAdmin = isAdminRole(role);

  let body: React.ReactNode;
  if (!boot.register) {
    body = <div className="blocker"><div className="panel panel-b col"><h2>No counter assigned</h2><p className="muted">This computer is not assigned to a counter. Ask the owner to assign it in Dashboard → Settings → Counters & devices.</p></div></div>;
  } else if (!boot.drawer.open) {
    body = <DrawerOpenPanel onOpened={reload} />;
  } else if (boot.shift && !boot.shift.opening_done) {
    body = <ShiftOpeningPanel onDone={reload} />;
  } else {
    body = (
      <>
        <div className="pos-tabs">
          <button className={`pos-tab ${mode === 'quick' ? 'on' : ''}`} onClick={() => setMode('quick')}>Quick bill<kbd>F2</kbd></button>
          {can('pos.itemized') && <button className={`pos-tab ${mode === 'itemized' ? 'on' : ''}`} onClick={() => setMode('itemized')}>Itemised bill<kbd>F3</kbd></button>}
        </div>
        <div className="pos-main">
          {mode === 'quick' ? <QuickBill lastSale={lastSale} onOpenBill={() => setDialog('bills')} /> : <Itemized lastSale={lastSale} />}
        </div>
      </>
    );
  }

  return (
    <PosContext.Provider value={{ boot, reload, can, isAdmin, onSaleDone }}>
      <div className="pos">
        <div className="pos-top">
          <div className="brand-mark">S</div>
          <div className="col who" style={{ gap: 0 }}>
            <span className="shop">{boot.shop.name}</span>
            <span className="meta">{boot.register?.name ?? 'No counter'} · {boot.user.fullName} ({boot.user.employeeCode})</span>
          </div>
          <div className="spacer" />
          <button className="pill" onClick={() => (pst.s === 'connected' || pst.s === 'ready' ? setDialog('printer') : reconnectPrinter())} title="Printer (F8 to reconnect)">
            <StatusDot p={printer} /> <span className="clip">{printer ? printer.name : 'Set up printer'}</span>{printer && <span>({printer.width} mm): {statusLabel(printer)}</span>}
          </button>
          <span className="pill" style={{ cursor: 'default' }}><span className={`dot ${boot.drawer.open ? 'green' : 'red'}`} />Drawer {boot.drawer.open ? 'open' : 'closed'}</span>
          <span className="meta">{clock.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</span>
          <button className="tbtn" onClick={() => setDialog('bills')}>My bills<kbd>F4</kbd></button>
          {can('pos.refund_request') && <button className="tbtn" onClick={() => { setRefundSale(null); setDialog('refund'); }}>Refund</button>}
          {boot.drawer.open && can('pos.cash_payout') && <button className="tbtn" onClick={() => setDialog('payout')}>Pay out</button>}
          {boot.drawer.open && can('pos.drawer_close') && <button className="tbtn" onClick={() => setDialog('close')}>Close drawer</button>}
          <button className="tbtn" onClick={() => onLock('', true)} title="Another cashier takes over; your shift and unfinished bill are kept">Switch cashier</button>
          <button className="tbtn" onClick={() => onLock('')} title="Lock this screen; your shift continues">Lock</button>
          <button className="tbtn" onClick={() => setDialog('endshift')}>End shift</button>
        </div>
        <div className="pos-body">{body}</div>
      </div>
      {dialog === 'bills' && <MyBills onClose={() => setDialog(null)} onRefund={(s) => { setRefundSale(s); setDialog('refund'); }} />}
      {dialog === 'refund' && <RefundDialog initialSale={refundSale} onClose={() => setDialog(null)} />}
      {dialog === 'close' && <CloseDrawer onClose={() => setDialog(null)} onClosed={() => { setDialog(null); reload(); }} />}
      {dialog === 'payout' && <Payout onClose={() => setDialog(null)} />}
      {dialog === 'printer' && <Modal title="Receipt printer" size="wide" onClose={() => setDialog(null)}><PrinterSetup /></Modal>}
      {dialog === 'endshift' && <EndShift onClose={() => setDialog(null)} onOver={onOver} onEnded={onEnded} />}
      <span className="hidden">{printers.length}{isAdmin ? 'a' : ''}</span>
    </PosContext.Provider>
  );
}
