// Receipt printer drivers.
//
//  ble     – Bluetooth Low Energy printers (GATT write characteristic), via Web Bluetooth.
//  serial  – Serial/COM port printers. On Windows, a Bluetooth Classic (SPP) printer appears as an
//            "outgoing COM port" (or by its Bluetooth address) once it is paired in Windows Bluetooth
//            settings; USB-serial printers too. Kept connected; handed between ShopPOS windows on request.
//  system  – Printers installed in Windows with a driver (Bluetooth or USB), printed as a page.
//
// Printing always happens AFTER the sale is saved on the server, so a printer failure can never
// lose or duplicate a transaction.
import { bridge } from './bridge';
import { buildReceiptLines, encodeEscPos, receiptToHtml, testPageLines, type PaperWidth, type ReceiptData, type ReceiptLine } from '../../shared/receipt';

export type PrinterType = 'ble' | 'serial' | 'system';

export interface PrinterConfig {
  id: string;
  name: string;
  type: PrinterType;
  width: PaperWidth;
  autoPrint: boolean;
  cut: boolean;
  openDrawer: boolean;
  isDefault: boolean;
  // ble
  bleDeviceId?: string;
  bleDeviceName?: string;
  chunkSize?: number;
  // serial
  portName?: string;
  baudRate?: number;
  usbVendorId?: number;
  usbProductId?: number;
  // system
  systemName?: string;
}

export type PrinterStatus = 'connected' | 'disconnected' | 'connecting' | 'error' | 'ready';

const STORE = 'shoppos.printers.v1';

export function loadPrinters(): PrinterConfig[] {
  try {
    return JSON.parse(localStorage.getItem(STORE) ?? '[]');
  } catch {
    return [];
  }
}

export function savePrinters(list: PrinterConfig[]): void {
  localStorage.setItem(STORE, JSON.stringify(list));
  emit();
}

export function defaultPrinter(): PrinterConfig | null {
  const l = loadPrinters();
  return l.find((p) => p.isDefault) ?? l[0] ?? null;
}

// Common GATT services used by Bluetooth LE thermal printers (Web Bluetooth only lists services we name).
export const BLE_PRINTER_SERVICES = [
  '000018f0-0000-1000-8000-00805f9b34fb',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  '0000ff00-0000-1000-8000-00805f9b34fb',
  '0000ffe0-0000-1000-8000-00805f9b34fb',
  '0000fff0-0000-1000-8000-00805f9b34fb',
  '0000fee7-0000-1000-8000-00805f9b34fb',
  '0000ae30-0000-1000-8000-00805f9b34fb',
  '0000af30-0000-1000-8000-00805f9b34fb',
  '6e400001-b5a3-f393-e0a9-e50e24dcca9e',
];

// ---------------------------------------------------------------- live connections

interface BleConn { device: BluetoothDevice; ch: BluetoothRemoteGATTCharacteristic }
interface SerialConn { port: SerialPort; writer: WritableStreamDefaultWriter<Uint8Array>; busy?: Promise<void> }

const ble = new Map<string, BleConn>();
const serial = new Map<string, SerialConn>();
const status = new Map<string, { s: PrinterStatus; msg?: string }>();
const listeners = new Set<() => void>();

function setStatus(id: string, s: PrinterStatus, msg?: string) {
  status.set(id, { s, msg });
  emit();
}
function emit() {
  listeners.forEach((l) => l());
}
export function subscribePrinters(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export function printerStatus(p: PrinterConfig | null): { s: PrinterStatus; msg?: string } {
  if (!p) return { s: 'disconnected', msg: 'No printer set up' };
  if (p.type === 'system') return { s: 'ready', msg: p.systemName };
  return status.get(p.id) ?? { s: 'disconnected' };
}

export function bluetoothSupported(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.bluetooth;
}
export function serialSupported(): boolean {
  return typeof navigator !== 'undefined' && !!(navigator as any).serial;
}

async function findWritable(server: BluetoothRemoteGATTServer): Promise<BluetoothRemoteGATTCharacteristic> {
  const services = await server.getPrimaryServices();
  let fallback: BluetoothRemoteGATTCharacteristic | null = null;
  for (const svc of services) {
    for (const ch of await svc.getCharacteristics()) {
      if (ch.properties.writeWithoutResponse) return ch;
      if (ch.properties.write && !fallback) fallback = ch;
    }
  }
  if (fallback) return fallback;
  throw new Error('This Bluetooth device has no printable channel. It may be a Bluetooth Classic printer: pair it in Windows settings and add it as a "COM port" printer instead.');
}

/** Asks the user to choose a BLE printer. Must be called from a click. */
export async function chooseBlePrinter(): Promise<BluetoothDevice> {
  if (!bluetoothSupported()) throw new Error('Bluetooth is not available on this computer');
  return navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: BLE_PRINTER_SERVICES });
}

async function connectBle(p: PrinterConfig, device?: BluetoothDevice): Promise<BleConn> {
  const existing = ble.get(p.id);
  if (existing && existing.device.gatt?.connected) return existing;
  setStatus(p.id, 'connecting');
  let dev = device ?? existing?.device;
  if (!dev) {
    // Reconnect to the saved printer: the desktop app selects it automatically from the scan list.
    bridge?.bluetooth.setPreferred(p.bleDeviceId ?? null);
    dev = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: BLE_PRINTER_SERVICES });
  }
  try {
    const server = await dev.gatt!.connect();
    const ch = await findWritable(server);
    const conn = { device: dev, ch };
    ble.set(p.id, conn);
    dev.addEventListener('gattserverdisconnected', () => setStatus(p.id, 'disconnected', 'Printer disconnected'));
    setStatus(p.id, 'connected');
    return conn;
  } catch (e: any) {
    setStatus(p.id, 'error', e?.message);
    throw e;
  }
}

async function writeBle(p: PrinterConfig, data: Uint8Array): Promise<void> {
  const conn = await connectBle(p);
  const size = Math.max(20, Math.min(512, p.chunkSize ?? 100));
  for (let i = 0; i < data.length; i += size) {
    const chunk = data.slice(i, i + size);
    if (conn.ch.properties.writeWithoutResponse) {
      await conn.ch.writeValueWithoutResponse(chunk);
      await new Promise((r) => setTimeout(r, 8)); // give the printer's buffer time to drain
    } else {
      await conn.ch.writeValueWithResponse(chunk);
    }
  }
}

function matchesSerial(p: PrinterConfig, port: SerialPort): boolean {
  const info = port.getInfo();
  return !!p.usbVendorId && info.usbVendorId === p.usbVendorId && info.usbProductId === p.usbProductId;
}

/** Asks the user to choose a COM port. Must be called from a click. */
export async function chooseSerialPort(): Promise<SerialPort> {
  if (!serialSupported()) throw new Error('Serial ports are not available here');
  return (navigator as any).serial.requestPort();
}

/**
 * A Bluetooth (or USB) serial printer accepts only ONE connection at a time, and the Owner Dashboard and the
 * Billing window are separate windows. The connection is kept open (the printer stays "Connected"); when the
 * other window needs the printer, it asks over a BroadcastChannel and this window hands it over (after any print
 * in progress has been sent). The Billing window also keeps the printer connected: it connects on start and
 * reconnects by itself if the printer drops the link (switched off, asleep, out of range).
 * Opening is retried, because a Bluetooth printer that has just woken up often refuses the first attempt.
 */
const SERIAL_RETRY_DELAYS_MS = [1000, 1500, 2000, 2500, 3000, 3000];
const HANDOVER_WAIT_MS = 4000;
const RECONNECT_DELAYS_MS = [3000, 10000, 30000, 60000];
const knownPorts = new Map<string, SerialPort>();
const connecting = new Map<string, Promise<SerialConn>>();
const closing = new WeakSet<SerialPort>();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---- hand-over between windows
const windowId = Math.random().toString(36).slice(2);
type PrinterMsg = { type: 'release' | 'released'; printerId: string; from: string; to?: string };
const channel: BroadcastChannel | null = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('shoppos-printer') : null;
const handoverWaiters = new Set<(m: PrinterMsg) => void>();
/** Printers this window gave to another window: not taken back automatically, only for the next print. */
const yielded = new Set<string>();
channel?.addEventListener('message', (ev: MessageEvent) => {
  const m = ev.data as PrinterMsg;
  if (!m || m.from === windowId) return;
  if (m.type === 'released' && m.to === windowId) handoverWaiters.forEach((w) => w(m));
  if (m.type === 'release') {
    const c = serial.get(m.printerId);
    if (!c) return;
    yielded.add(m.printerId);
    void releaseSerial(m.printerId, c, 'ready', 'In use in the other ShopPOS window; connects again when printing')
      .then(() => channel.postMessage({ type: 'released', printerId: m.printerId, from: windowId, to: m.from } satisfies PrinterMsg));
  }
});
/** Asks another window to hand the printer over; resolves when it has (or after a short wait if no window has it). */
function askOtherWindowToRelease(printerId: string): Promise<boolean> {
  if (!channel) return Promise.resolve(false);
  return new Promise((resolve) => {
    const done = (ok: boolean) => { handoverWaiters.delete(w); clearTimeout(t); resolve(ok); };
    const w = (m: PrinterMsg) => { if (m.printerId === printerId) done(true); };
    const t = setTimeout(() => done(false), HANDOVER_WAIT_MS);
    handoverWaiters.add(w);
    channel.postMessage({ type: 'release', printerId, from: windowId } satisfies PrinterMsg);
  });
}

// Called by the desktop app (see serial:acquire in the main process) as a user action, so requestPort is allowed.
if (typeof window !== 'undefined') {
  window.__shopposSerialAcquire = async () => {
    window.__shopposAcquiredPort = null;
    try {
      window.__shopposAcquiredPort = await (navigator as any).serial.requestPort();
      return true;
    } catch (e: any) {
      return String(e?.name ?? '') + ': ' + String(e?.message ?? e);
    }
  };
}

/**
 * Finds the saved printer's port. On a computer with Bluetooth there are usually several COM ports, and a page
 * may only ask for one during a click; so the desktop app picks it by its saved name instead (no click needed).
 */
async function findSerialPort(p: PrinterConfig, fresh = false): Promise<SerialPort> {
  if (!fresh) {
    const known = knownPorts.get(p.id);
    if (known) return known;
  }
  const granted: SerialPort[] = await (navigator as any).serial.getPorts();
  const usb = p.usbVendorId ? granted.find((x) => matchesSerial(p, x)) : undefined;
  if (usb) return usb;
  if (p.portName && bridge?.serial.acquire) {
    const r = await bridge.serial.acquire(p.portName);
    const port = window.__shopposAcquiredPort;
    window.__shopposAcquiredPort = null;
    if (r.ok && port) return port;
    throw new Error(`The printer "${p.portName}" was not found. Check it is still paired in Windows Bluetooth settings, `
      + 'or choose its port again in printer setup.');
  }
  if (granted.length === 1 && !p.usbVendorId) return granted[0];
  // Browser: only works from a click (e.g. the Connect button).
  bridge?.serial.setPreferred(p.portName ?? null);
  return (navigator as any).serial.requestPort();
}

async function connectSerial(p: PrinterConfig, chosen?: SerialPort): Promise<SerialConn> {
  const existing = serial.get(p.id);
  if (existing) return existing;
  const pending = connecting.get(p.id);
  if (pending) return pending;
  const job = openSerial(p, chosen).finally(() => connecting.delete(p.id));
  connecting.set(p.id, job);
  return job;
}

async function openSerial(p: PrinterConfig, chosen?: SerialPort): Promise<SerialConn> {
  setStatus(p.id, 'connecting');
  yielded.delete(p.id);
  let port: SerialPort;
  try {
    port = chosen ?? (await findSerialPort(p));
  } catch (e: any) {
    setStatus(p.id, 'error', e?.message);
    throw e;
  }
  const tryOpen = async (): Promise<any> => {
    try { await port.open({ baudRate: p.baudRate ?? 9600 }); return null; } catch (e: any) { return /already open/i.test(String(e?.message)) ? null : e; }
  };
  let lastErr: any = await tryOpen();
  if (lastErr) {
    // Probably the other ShopPOS window has it: ask it to hand over, then open.
    if (await askOtherWindowToRelease(p.id)) lastErr = await tryOpen();
  }
  for (let i = 0; lastErr && i < SERIAL_RETRY_DELAYS_MS.length; i++) {
    await sleep(SERIAL_RETRY_DELAYS_MS[i]);
    lastErr = await tryOpen();
  }
  if (lastErr && !chosen && knownPorts.get(p.id) === port && p.portName && bridge?.serial.acquire) {
    // The remembered port may be stale (printer re-paired / adapter re-plugged): look it up again, once.
    knownPorts.delete(p.id);
    try {
      const fresh = await findSerialPort(p, true);
      await fresh.open({ baudRate: p.baudRate ?? 9600 });
      port = fresh;
      lastErr = null;
    } catch { /* keep the first error */ }
  }
  if (lastErr) {
    setStatus(p.id, 'error', lastErr?.message);
    throw new Error(`Could not connect to the printer (${p.portName ?? 'COM port'}). Check that it is switched on and nearby, `
      + 'and that it is not connected to a phone or another program (it accepts only one connection at a time). Then press Retry.');
  }
  if (!port.writable || port.writable.locked) {
    setStatus(p.id, 'error', 'Port busy');
    throw new Error('The printer port is busy in this window. Close and reopen this window, then retry.');
  }
  const writer = port.writable.getWriter();
  const conn: SerialConn = { port, writer };
  knownPorts.set(p.id, port);
  serial.set(p.id, conn);
  if (!(port as any).__shopposListener) {
    (port as any).__shopposListener = true;
    port.addEventListener('disconnect', () => {
      if (closing.has(port)) return; // we closed it ourselves (handed over / disconnected on purpose)
      const c = serial.get(p.id);
      if (c?.port !== port) return;
      serial.delete(p.id);
      try { c.writer.releaseLock(); } catch { /* ignore */ }
      setStatus(p.id, 'disconnected', 'Printer disconnected (switched off or out of range)');
      scheduleReconnect(p.id);
    });
  }
  reconnectAttempt = 0;
  setStatus(p.id, 'connected');
  return conn;
}

/** Closes the port so another window (or program) can use the printer. Waits until everything written is sent. */
async function releaseSerial(id: string, conn: SerialConn, nextStatus: PrinterStatus = 'ready', msg?: string): Promise<void> {
  if (serial.get(id) === conn) serial.delete(id);
  closing.add(conn.port);
  try { await conn.busy; } catch { /* the print reports its own error */ }
  // Close the writer first (waits until everything written has been handed over), then unlock and close the
  // port: Web Serial refuses to close a port whose stream is still locked, and closing it would drop unsent data.
  try { await conn.writer.close(); } catch { /* already closed or lost */ }
  try { conn.writer.releaseLock(); } catch { /* ignore */ }
  try { await conn.port.close(); } catch { /* ignore */ }
  setTimeout(() => closing.delete(conn.port), 2000);
  setStatus(id, nextStatus, msg);
}

// ---- keeping the Billing window's printer connected
let keepConnected: PrinterConfig | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectAttempt = 0;

function scheduleReconnect(id: string) {
  if (!keepConnected || keepConnected.id !== id || keepConnected.type !== 'serial' || yielded.has(id)) return;
  if (reconnectTimer) clearTimeout(reconnectTimer);
  const delay = RECONNECT_DELAYS_MS[Math.min(reconnectAttempt, RECONNECT_DELAYS_MS.length - 1)];
  reconnectAttempt++;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    const p = keepConnected;
    if (!p || p.id !== id || serial.get(id) || yielded.has(id)) return;
    connectSerial(p).catch(() => scheduleReconnect(id));
  }, delay);
}

/**
 * Keeps this window's printer connected (used by the Billing screen): connects now, without a click, and
 * reconnects by itself whenever the printer drops the link. Pass null to stop.
 */
export function keepPrinterConnected(p: PrinterConfig | null): void {
  keepConnected = p && p.type === 'serial' ? p : null;
  if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
  reconnectAttempt = 0;
  if (keepConnected && !serial.get(keepConnected.id)) {
    const k = keepConnected;
    connectSerial(k).catch(() => scheduleReconnect(k.id));
  }
}

async function writeSerial(p: PrinterConfig, data: Uint8Array): Promise<void> {
  const conn = await connectSerial(p);
  const job = conn.writer.write(data);
  conn.busy = job;
  try {
    await job;
  } catch (e: any) {
    // The link was lost (printer switched off / out of range / asleep): close it so the next attempt reconnects.
    conn.busy = undefined;
    await releaseSerial(p.id, conn, 'error', 'The printer stopped responding');
    scheduleReconnect(p.id);
    throw new Error('The printer stopped responding. Check it is switched on and in range, then retry.');
  }
}

async function printSystem(p: PrinterConfig, lines: ReceiptLine[]): Promise<void> {
  const html = receiptToHtml(lines, p.width);
  const heightMm = Math.max(80, Math.ceil(lines.length * 4.4 + 20));
  if (bridge) {
    const r = await bridge.printers.printHtml(p.systemName ?? '', html, p.width, heightMm);
    if (!r.ok) throw new Error(r.error || 'Windows could not print to this printer');
    return;
  }
  // Browser fallback: print through a hidden frame (shows the print dialog).
  const frame = document.createElement('iframe');
  frame.style.position = 'fixed';
  frame.style.width = '0';
  frame.style.height = '0';
  frame.style.border = '0';
  document.body.appendChild(frame);
  frame.contentDocument!.open();
  frame.contentDocument!.write(html);
  frame.contentDocument!.close();
  await new Promise((r) => setTimeout(r, 150));
  frame.contentWindow!.print();
  setTimeout(() => frame.remove(), 2000);
}

/** Connects (or reconnects) a configured printer. Call from a click so the browser allows device access. */
export async function connectPrinter(p: PrinterConfig): Promise<void> {
  if (p.type === 'ble') await connectBle(p);
  else if (p.type === 'serial') await connectSerial(p);
}

export async function disconnectPrinter(p: PrinterConfig): Promise<void> {
  const b = ble.get(p.id);
  if (b) { b.device.gatt?.disconnect(); ble.delete(p.id); }
  const s = serial.get(p.id);
  if (s) await releaseSerial(p.id, s, 'disconnected');
  setStatus(p.id, 'disconnected');
}

/** Registers a freshly chosen device for a printer config (used by the setup screen). */
export async function attachBle(p: PrinterConfig, dev: BluetoothDevice): Promise<void> {
  ble.delete(p.id);
  await connectBle(p, dev);
}
export async function attachSerial(p: PrinterConfig, port: SerialPort): Promise<void> {
  await disconnectPrinter(p);
  knownPorts.delete(p.id);
  await connectSerial(p, port);
}

export async function printLines(p: PrinterConfig, lines: ReceiptLine[]): Promise<void> {
  if (p.type === 'system') return printSystem(p, lines);
  const bytes = encodeEscPos(lines, { width: p.width, cut: p.cut, openDrawer: p.openDrawer });
  if (p.type === 'ble') return writeBle(p, bytes);
  return writeSerial(p, bytes);
}

export async function printReceipt(p: PrinterConfig, r: ReceiptData): Promise<void> {
  return printLines(p, buildReceiptLines(r, p.width));
}

export async function printTestPage(p: PrinterConfig): Promise<void> {
  return printLines(p, testPageLines(p.width, p.name));
}
