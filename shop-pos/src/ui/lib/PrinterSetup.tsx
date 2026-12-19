import { useEffect, useState, useSyncExternalStore } from 'react';
import { bridge, type BtDevice, type SerialPortChoice, type SystemPrinter } from './bridge';
import {
  attachBle, attachSerial, bluetoothSupported, chooseBlePrinter, chooseSerialPort, connectPrinter, disconnectPrinter, loadPrinters,
  printTestPage, printerStatus, savePrinters, serialSupported, subscribePrinters, type PrinterConfig, type PrinterType,
} from './printing';
import { Field, Modal, errMsg, toast } from './components';
import { uuid } from './api';

export function usePrinters(): PrinterConfig[] {
  const [, force] = useState(0);
  useEffect(() => subscribePrinters(() => force((x) => x + 1)), []);
  return loadPrinters();
}

export function StatusDot({ p }: { p: PrinterConfig | null }) {
  const st = printerStatus(p);
  const cls = st.s === 'connected' || st.s === 'ready' ? 'green' : st.s === 'connecting' ? 'amber' : st.s === 'error' ? 'red' : '';
  return <span className={`dot ${cls}`} title={st.msg ?? st.s} />;
}

export function statusLabel(p: PrinterConfig | null): string {
  if (!p) return 'No printer';
  const st = printerStatus(p);
  return { connected: 'Connected', ready: 'Ready', connecting: 'Connecting…', error: 'Error', disconnected: 'Not connected' }[st.s];
}

/**
 * Device chooser shown while the desktop app is scanning for Bluetooth printers or COM ports.
 * Mount once per page; it reacts to scan events coming from the Electron main process.
 */
export function DeviceChoosers() {
  const [bt, setBt] = useState<BtDevice[] | null>(null);
  const [ports, setPorts] = useState<SerialPortChoice[] | null>(null);
  useEffect(() => {
    if (!bridge) return;
    const a = bridge.bluetooth.onDeviceList((d) => setBt(d));
    const b = bridge.serial.onPortList((p) => setPorts(p));
    return () => { a(); b(); };
  }, []);
  if (bt) {
    return (
      <Modal title="Choose your Bluetooth printer" onClose={() => { bridge?.bluetooth.cancel(); setBt(null); }} size="narrow">
        <p className="muted small">Scanning… Switch the printer on and keep it close. Printers usually appear within 10 seconds.</p>
        <div className="col">
          {bt.length === 0 && <div className="row muted"><div className="spinner" /> Looking for printers…</div>}
          {bt.map((d) => (
            <button key={d.deviceId} className="btn block" style={{ justifyContent: 'space-between' }} onClick={() => { bridge?.bluetooth.select(d.deviceId); setBt(null); }}>
              <span>{d.deviceName || 'Unnamed device'}</span><span className="faint small mono">{d.deviceId.slice(-8)}</span>
            </button>
          ))}
        </div>
      </Modal>
    );
  }
  if (ports) {
    return (
      <Modal title="Choose the printer's COM port" onClose={() => { bridge?.serial.cancel(); setPorts(null); }} size="narrow">
        <p className="muted small">A Bluetooth printer paired in Windows shows up as "Standard Serial over Bluetooth link (COMx)". If there are two, try the first one (outgoing) and use Test print.</p>
        <div className="col">
          {ports.length === 0 && <div className="muted">No COM ports found. Pair the printer in Windows Settings → Bluetooth first.</div>}
          {ports.map((p) => (
            <button key={p.portId} className="btn block" style={{ justifyContent: 'space-between' }} onClick={() => { (window as any).__lastSerialPortName = p.portName; bridge?.serial.select(p.portId); setPorts(null); }}>
              <span>{p.displayName || p.portName}</span><span className="faint small mono">{p.portName}</span>
            </button>
          ))}
        </div>
      </Modal>
    );
  }
  return null;
}

const TYPE_LABEL: Record<PrinterType, string> = {
  ble: 'Bluetooth LE',
  serial: 'Bluetooth (COM port) / USB serial',
  system: 'Windows printer (driver)',
};

export function PrinterSetup() {
  const printers = usePrinters();
  const [editing, setEditing] = useState<PrinterConfig | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  useSyncExternalStore(subscribePrinters, () => printers.map((p) => printerStatus(p).s).join());

  const update = (list: PrinterConfig[]) => savePrinters(list);
  const run = async (id: string, fn: () => Promise<void>, ok?: string) => {
    setBusy(id);
    try { await fn(); if (ok) toast(ok, 'ok'); } catch (e) { toast(errMsg(e), 'error'); } finally { setBusy(null); }
  };

  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="alert info">
        Printers are set up separately on each computer. Most Bluetooth receipt printers work in one of two ways. Try <b>Bluetooth (COM port)</b> first if the printer is paired in Windows. Use <b>Bluetooth LE</b> for printers that pair from the app itself. Use <b>Windows printer</b> if the printer came with a driver.
      </div>
      {printers.length === 0 && <div className="empty">No printer set up on this computer yet.</div>}
      {printers.map((p) => {
        const st = printerStatus(p);
        return (
          <div key={p.id} className="panel">
            <div className="panel-h">
              <StatusDot p={p} />
              <div className="grow">
                <div style={{ fontWeight: 600 }}>{p.name} {p.isDefault && <span className="badge">Default</span>}</div>
                <div className="small muted">{TYPE_LABEL[p.type]} · {p.width} mm paper · {p.autoPrint ? 'auto-prints after billing' : 'manual printing'}{p.portName ? ` · ${p.portName}` : ''}{p.bleDeviceName ? ` · ${p.bleDeviceName}` : ''}{p.systemName ? ` · ${p.systemName}` : ''}</div>
                {st.msg && st.s === 'error' && <div className="small" style={{ color: 'var(--red)' }}>{st.msg}</div>}
              </div>
              <span className="small muted">{statusLabel(p)}</span>
            </div>
            <div className="panel-b row wrap">
              {p.type !== 'system' && (st.s === 'connected'
                ? <button className="btn sm" onClick={() => run(p.id, () => disconnectPrinter(p))}>Disconnect</button>
                : <button className="btn sm" disabled={busy === p.id} onClick={() => run(p.id, () => connectPrinter(p), 'Printer connected')}>Connect</button>)}
              <button className="btn sm primary" disabled={busy === p.id} onClick={() => run(p.id, () => printTestPage(p), 'Test page sent')}>Test print</button>
              <button className="btn sm" onClick={() => setEditing(p)}>Settings</button>
              {!p.isDefault && <button className="btn sm ghost" onClick={() => update(printers.map((x) => ({ ...x, isDefault: x.id === p.id })))}>Make default</button>}
              <button className="btn sm ghost danger right" onClick={async () => { await disconnectPrinter(p); const rest = printers.filter((x) => x.id !== p.id); if (rest.length && !rest.some((x) => x.isDefault)) rest[0].isDefault = true; update(rest); }}>Remove</button>
            </div>
          </div>
        );
      })}
      <div><button className="btn primary" onClick={() => setEditing({ id: uuid(), name: 'Receipt printer', type: 'serial', width: 58, autoPrint: true, cut: true, openDrawer: false, isDefault: printers.length === 0, baudRate: 9600, chunkSize: 100 })}>+ Add printer</button></div>
      {editing && <PrinterEditor initial={editing} isNew={!printers.some((p) => p.id === editing.id)} onClose={() => setEditing(null)} onSave={(p) => {
        const exists = printers.some((x) => x.id === p.id);
        let list = exists ? printers.map((x) => (x.id === p.id ? p : x)) : [...printers, p];
        if (p.isDefault) list = list.map((x) => ({ ...x, isDefault: x.id === p.id }));
        update(list);
        setEditing(null);
      }} />}
    </div>
  );
}

function PrinterEditor(props: { initial: PrinterConfig; isNew: boolean; onClose: () => void; onSave: (p: PrinterConfig) => void }) {
  const [p, setP] = useState<PrinterConfig>(props.initial);
  const [system, setSystem] = useState<SystemPrinter[]>([]);
  const [busy, setBusy] = useState(false);
  const set = (k: Partial<PrinterConfig>) => setP((x) => ({ ...x, ...k }));
  useEffect(() => {
    if (p.type === 'system' && bridge) bridge.printers.list().then(setSystem).catch(() => setSystem([]));
  }, [p.type]);

  const pick = async () => {
    setBusy(true);
    try {
      if (p.type === 'ble') {
        bridge?.bluetooth.setPreferred(null);
        const dev = await chooseBlePrinter();
        const next = { ...p, bleDeviceId: dev.id, bleDeviceName: dev.name ?? 'Bluetooth printer' };
        setP(next);
        await attachBle(next, dev);
        toast(`Connected to ${next.bleDeviceName}`, 'ok');
      } else if (p.type === 'serial') {
        bridge?.serial.setPreferred(null);
        const port = await chooseSerialPort();
        const info = port.getInfo();
        const next = { ...p, usbVendorId: info.usbVendorId, usbProductId: info.usbProductId, portName: (window as any).__lastSerialPortName ?? p.portName ?? 'COM port' };
        setP(next);
        await attachSerial(next, port);
        toast('COM port opened', 'ok');
      }
    } catch (e) {
      const m = errMsg(e);
      if (!/cancel|No port selected|User cancelled/i.test(m)) toast(m, 'error');
    } finally {
      setBusy(false);
    }
  };

  const canSave = p.name.trim() && (p.type === 'system' ? !!p.systemName : p.type === 'ble' ? !!p.bleDeviceId : !!p.portName);
  return (
    <Modal title={props.isNew ? 'Add printer' : 'Printer settings'} onClose={props.onClose} footer={<>
      <button className="btn" onClick={props.onClose}>Cancel</button>
      <button className="btn primary" disabled={!canSave} onClick={() => props.onSave(p)}>Save printer</button>
    </>}>
      <Field label="Name"><input className="input" value={p.name} onChange={(e) => set({ name: e.target.value })} /></Field>
      <Field label="How is the printer connected?">
        <select className="select" value={p.type} onChange={(e) => set({ type: e.target.value as PrinterType })}>
          <option value="serial">Bluetooth paired in Windows (COM port), or USB serial</option>
          <option value="ble">Bluetooth Low Energy (connect from this app)</option>
          <option value="system">Windows printer with a driver</option>
        </select>
      </Field>
      {p.type === 'serial' && (
        <div className="col">
          {!serialSupported() && <div className="alert error">COM ports are not available in this window.</div>}
          <div className="small muted">Pair the printer first: Windows Settings → Bluetooth & devices → Add device → Bluetooth → choose the printer (PIN is usually 0000 or 1234).</div>
          <div className="row"><button className="btn" disabled={busy} onClick={pick}>{p.portName ? 'Change COM port…' : 'Choose COM port…'}</button><span className="muted">{p.portName ?? 'None selected'}</span></div>
          <Field label="Baud rate" hint="Leave at 9600 for Bluetooth printers. USB serial printers often use 115200 or 9600.">
            <select className="select" value={p.baudRate ?? 9600} onChange={(e) => set({ baudRate: Number(e.target.value) })}>
              {[9600, 19200, 38400, 57600, 115200].map((b) => <option key={b} value={b}>{b}</option>)}
            </select>
          </Field>
        </div>
      )}
      {p.type === 'ble' && (
        <div className="col">
          {!bluetoothSupported() && <div className="alert error">Bluetooth is not available on this computer (no adapter, or it is switched off).</div>}
          <div className="row"><button className="btn" disabled={busy || !bluetoothSupported()} onClick={pick}>{p.bleDeviceId ? 'Choose a different printer…' : 'Scan for printers…'}</button><span className="muted">{p.bleDeviceName ?? 'None selected'}</span></div>
          <Field label="Data chunk size" hint="If receipts print garbled or cut off, lower this to 20.">
            <select className="select" value={p.chunkSize ?? 100} onChange={(e) => set({ chunkSize: Number(e.target.value) })}>
              {[20, 50, 100, 180, 240, 512].map((b) => <option key={b} value={b}>{b} bytes</option>)}
            </select>
          </Field>
        </div>
      )}
      {p.type === 'system' && (
        <Field label="Windows printer" hint={bridge ? 'Printers installed in Windows Settings → Printers & scanners.' : 'Open this page in the ShopPOS desktop app to print without a dialog.'}>
          <select className="select" value={p.systemName ?? ''} onChange={(e) => set({ systemName: e.target.value })}>
            <option value="">Choose…</option>
            {system.map((s) => <option key={s.name} value={s.name}>{s.displayName}{s.isDefault ? ' (default)' : ''}</option>)}
            {!bridge && <option value="browser">Browser print dialog</option>}
          </select>
        </Field>
      )}
      <div className="grid2">
        <Field label="Paper width">
          <div className="seg">
            {[58, 80].map((w) => <button key={w} className={p.width === w ? 'on' : ''} onClick={() => set({ width: w as 58 | 80 })}>{w} mm{w === 58 ? ' (2 inch)' : ' (3 inch)'}</button>)}
          </div>
          {p.width === 80 && p.type !== 'system' && (
            <div className="alert warn small" style={{ marginTop: 6 }} data-testid="width-warning">
              Most portable / mobile Bluetooth printers use <b>58 mm (2 inch)</b> paper. If lines on the bill break in
              the middle or the right side is missing, choose 58 mm.
            </div>
          )}
        </Field>
        <div className="col" style={{ justifyContent: 'flex-end' }}>
          <label className="check"><input type="checkbox" checked={p.autoPrint} onChange={(e) => set({ autoPrint: e.target.checked })} /> Print automatically after each bill</label>
          {p.type !== 'system' && <label className="check"><input type="checkbox" checked={p.cut} onChange={(e) => set({ cut: e.target.checked })} /> Cut paper (if the printer has a cutter)</label>}
          {p.type !== 'system' && <label className="check"><input type="checkbox" checked={p.openDrawer} onChange={(e) => set({ openDrawer: e.target.checked })} /> Open cash drawer connected to printer</label>}
          <label className="check"><input type="checkbox" checked={p.isDefault} onChange={(e) => set({ isDefault: e.target.checked })} /> Default printer</label>
        </div>
      </div>
    </Modal>
  );
}
