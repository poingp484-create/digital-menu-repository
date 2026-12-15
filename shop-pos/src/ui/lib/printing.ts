// Receipt printer drivers.
//
//  ble     – Bluetooth Low Energy printers (GATT write characteristic), via Web Bluetooth.
//  serial  – Serial/COM port printers. On Windows, a Bluetooth Classic (SPP) printer appears as an
//            "outgoing COM port" once it is paired in Windows Bluetooth settings; USB-serial printers too.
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
interface SerialConn { port: SerialPort; writer: WritableStreamDefaultWriter<Uint8Array> }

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

async function connectSerial(p: PrinterConfig, chosen?: SerialPort): Promise<SerialConn> {
  const existing = serial.get(p.id);
  if (existing) return existing;
  setStatus(p.id, 'connecting');
  let port = chosen;
  if (!port) {
    const granted: SerialPort[] = await (navigator as any).serial.getPorts();
    port = granted.find((x) => matchesSerial(p, x)) ?? (granted.length === 1 && !p.usbVendorId ? granted[0] : undefined);
  }
  if (!port) {
    bridge?.serial.setPreferred(p.portName ?? null);
    port = await (navigator as any).serial.requestPort();
  }
  try {
    await port!.open({ baudRate: p.baudRate ?? 9600 });
  } catch (e: any) {
    if (!/already open/i.test(String(e?.message))) {
      setStatus(p.id, 'error', e?.message);
      throw new Error(`Could not open ${p.portName ?? 'the COM port'}: ${e?.message ?? e}. Check the printer is on and paired.`);
    }
  }
  const writer = port!.writable!.getWriter();
  const conn = { port: port!, writer };
  serial.set(p.id, conn);
  port!.addEventListener('disconnect', () => {
    serial.delete(p.id);
    setStatus(p.id, 'disconnected', 'Printer disconnected');
  });
  setStatus(p.id, 'connected');
  return conn;
}

async function writeSerial(p: PrinterConfig, data: Uint8Array): Promise<void> {
  const conn = await connectSerial(p);
  try {
    await conn.writer.write(data);
  } catch (e: any) {
    // The port was lost (printer switched off / out of range): drop it so the next attempt reconnects.
    try { conn.writer.releaseLock(); await conn.port.close(); } catch { /* ignore */ }
    serial.delete(p.id);
    setStatus(p.id, 'error', e?.message);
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
  if (s) {
    try { s.writer.releaseLock(); await s.port.close(); } catch { /* ignore */ }
    serial.delete(p.id);
  }
  setStatus(p.id, 'disconnected');
}

/** Registers a freshly chosen device for a printer config (used by the setup screen). */
export async function attachBle(p: PrinterConfig, dev: BluetoothDevice): Promise<void> {
  ble.delete(p.id);
  await connectBle(p, dev);
}
export async function attachSerial(p: PrinterConfig, port: SerialPort): Promise<void> {
  await disconnectPrinter(p);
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
