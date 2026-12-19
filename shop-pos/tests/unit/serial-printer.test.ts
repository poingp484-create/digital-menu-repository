// Bluetooth / COM-port printer connection handling, with a simulated printer that (like a real Bluetooth
// printer) accepts only one connection at a time. The Owner Dashboard and the Billing screen are separate
// windows, each with its own copy of the printing code: they must be able to take turns.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type ReceiptData } from '../../src/shared/receipt';

const BUSY = "Failed to execute 'open' on 'SerialPort': Failed to open serial port.";

class FakePrinter {
  connectedBy: FakePort | null = null;
  received: number[] = [];
  opens = 0;
  failNextOpens = 0;
  heldByPhone = false;
}

class FakePort {
  writable: WritableStream<Uint8Array> | null = null;
  listeners: (() => void)[] = [];
  constructor(private dev: FakePrinter) {}
  getInfo() { return {}; }
  addEventListener(type: string, fn: () => void) { if (type === 'disconnect') this.listeners.push(fn); }
  /** The printer drops the link (switched off, asleep, out of range). */
  drop() {
    this.writable = null;
    if (this.dev.connectedBy === this) this.dev.connectedBy = null;
    this.listeners.forEach((f) => f());
  }
  async open() {
    if (this.writable) throw new Error('The port is already open.');
    if (this.dev.failNextOpens > 0) { this.dev.failNextOpens--; throw new Error(BUSY); }
    if (this.dev.heldByPhone || this.dev.connectedBy) throw new Error(BUSY);
    this.dev.connectedBy = this;
    this.dev.opens++;
    this.writable = new WritableStream<Uint8Array>({ write: (c) => { this.dev.received.push(...c); } });
  }
  async close() {
    if (this.writable?.locked) throw new TypeError('Cannot close a port with a locked stream');
    this.writable = null;
    if (this.dev.connectedBy === this) this.dev.connectedBy = null;
  }
}

const printer = { id: 'p1', name: 'Receipt printer', type: 'serial' as const, width: 58 as const, cut: false, openDrawer: false, isDefault: true, autoPrint: true, portName: 'C8:47:8C:A8:18:F7', baudRate: 9600 };
const bill: ReceiptData = {
  shop: { name: 'Test Shop', address: 'Main Road', phone: '9876543210', gstin: '', footer: 'Thank you' },
  invoiceType: 'receipt', billNo: 'INV/26-27/00013', createdAt: '2026-12-19T08:47:00.000Z',
  employeeCode: 'E001', employeeName: 'Ravi', register: 'Counter 1', mode: 'itemized',
  items: [{ name: 'Paper plate 10 inch', hsn: '', qtyMilli: 2000, unitPrice: 6000, discount: 0, taxRateBp: 0, total: 12000 }],
  subtotal: 12000, discountTotal: 0, taxableTotal: 12000, cgst: 0, sgst: 0, igst: 0, roundOff: 0, total: 12000,
  payments: [{ name: 'Cash', amount: 12000, tendered: 12000, change: 0 }], amountReceived: 12000, change: 0,
};

let current: FakePort;
/** Loads a fresh copy of the printing code, as a new app window would. */
async function openWindow(port: FakePort) {
  vi.resetModules();
  current = port;
  return import('../../src/ui/lib/printing');
}

/** BroadcastChannel between the windows (same app origin), delivered asynchronously like the real one. */
class FakeChannel {
  static all = new Set<FakeChannel>();
  private fns: ((e: { data: unknown }) => void)[] = [];
  constructor(public name: string) { FakeChannel.all.add(this); }
  addEventListener(_t: string, fn: (e: { data: unknown }) => void) { this.fns.push(fn); }
  postMessage(data: unknown) {
    for (const c of FakeChannel.all) if (c !== this && c.name === this.name) queueMicrotask(() => c.fns.forEach((f) => f({ data: structuredClone(data) })));
  }
}

let dev: FakePrinter;
beforeEach(() => {
  vi.useFakeTimers();
  FakeChannel.all.clear();
  vi.stubGlobal('BroadcastChannel', FakeChannel);
  dev = new FakePrinter();
  vi.stubGlobal('navigator', { serial: { getPorts: async () => [current], requestPort: async () => current } });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('Bluetooth / COM-port printer', () => {
  it('test print in the Owner Dashboard, then a bill in the Billing window: both print (the reported problem)', async () => {
    const dashPort = new FakePort(dev);
    const dash = await openWindow(dashPort);
    await dash.attachSerial(printer, dashPort as unknown as SerialPort); // "Choose COM port…" in Settings → Printer
    await dash.printTestPage(printer);
    const afterTest = dev.received.length;
    expect(afterTest).toBeGreaterThan(100);

    const pos = await openWindow(new FakePort(dev)); // the Billing window, a separate window
    const job = pos.printReceipt(printer, bill);
    await vi.advanceTimersByTimeAsync(15000);
    await expect(job).resolves.toBeUndefined();
    const billBytes = Buffer.from(dev.received.slice(afterTest)).toString('latin1');
    expect(billBytes).toContain('INV/26-27/00013');
    expect(billBytes).toContain('Paper plate 10 inch');
    // Billing now has the printer and keeps it; the dashboard handed it over and says so
    await vi.advanceTimersByTimeAsync(60000);
    expect(dev.connectedBy).not.toBeNull();
    expect(pos.printerStatus(printer).s).toBe('connected');
    expect(dash.printerStatus(printer)).toMatchObject({ s: 'ready', msg: expect.stringMatching(/other ShopPOS window/) });
    // a second test print from the dashboard takes it back the same way, and Billing gets it again for the next bill
    const back = dash.printTestPage(printer);
    await vi.advanceTimersByTimeAsync(15000);
    await expect(back).resolves.toBeUndefined();
    const again = pos.printReceipt(printer, bill);
    await vi.advanceTimersByTimeAsync(15000);
    await expect(again).resolves.toBeUndefined();
    expect(dev.connectedBy).not.toBeNull();
  });

  it('the hand-over is quick (the other window answers, no long retrying)', async () => {
    const dashPort = new FakePort(dev);
    const dash = await openWindow(dashPort);
    await dash.attachSerial(printer, dashPort as unknown as SerialPort);
    const pos = await openWindow(new FakePort(dev));
    let done = false;
    const job = pos.printReceipt(printer, bill).then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(100);
    expect(done).toBe(true);
    await job;
  });

  it('stays connected after printing (does not disconnect by itself)', async () => {
    const pos = await openWindow(new FakePort(dev));
    await pos.printReceipt(printer, bill);
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    expect(dev.connectedBy).not.toBeNull();
    expect(pos.printerStatus(printer).s).toBe('connected');
    expect(dev.opens).toBe(1);
  });

  it('bills printed one after another in the same window reuse the connection', async () => {
    const pos = await openWindow(new FakePort(dev));
    await pos.printReceipt(printer, bill);
    await vi.advanceTimersByTimeAsync(500);
    await pos.printReceipt(printer, bill);
    expect(dev.opens).toBe(1);
  });

  it('a printer that refuses the first tries (just woken up) still prints', async () => {
    dev.failNextOpens = 2;
    const pos = await openWindow(new FakePort(dev));
    const job = pos.printReceipt(printer, bill);
    await vi.advanceTimersByTimeAsync(10000);
    await expect(job).resolves.toBeUndefined();
    expect(Buffer.from(dev.received).toString('latin1')).toContain('INV/26-27/00013');
  });

  it('a printer held by a phone: clear message, and printing works once it is free', async () => {
    dev.heldByPhone = true;
    const pos = await openWindow(new FakePort(dev));
    const job = pos.printReceipt(printer, bill);
    const caught = job.catch((e) => e);
    await vi.advanceTimersByTimeAsync(30000); // asks the other window (none has it), then retries ~13 s
    const err = await caught;
    expect(String(err?.message)).toMatch(/not connected to a phone or another program/);
    expect(pos.printerStatus(printer).s).toBe('error');
    expect(dev.received).toHaveLength(0);
    dev.heldByPhone = false;
    await pos.printReceipt(printer, bill); // Retry
    expect(Buffer.from(dev.received).toString('latin1')).toContain('INV/26-27/00013');
  });
});

describe('reconnecting the saved printer without a click (several COM ports on the computer)', () => {
  // Like Chromium: a page may ask for a port only during a user action. The desktop app's main process
  // runs the page's request as a user action and picks the port by its saved name (serial:acquire).
  let gesture = false;
  let ports: Record<string, FakePort>;
  let acquireCalls: string[];
  async function openAppWindow() {
    vi.resetModules();
    acquireCalls = [];
    vi.stubGlobal('navigator', {
      serial: {
        getPorts: async () => Object.values(ports), // Electron grants every port: usually several with Bluetooth
        requestPort: async () => {
          if (!gesture) { const e = new Error('Must be handling a user gesture to show a permission request.'); e.name = 'SecurityError'; throw e; }
          return ports[pickName!];
        },
      },
    });
    let pickName: string | null = null;
    const win: any = {
      shoppos: {
        serial: {
          setPreferred: () => {},
          acquire: async (name: string) => {
            acquireCalls.push(name);
            if (!ports[name]) return { ok: false, error: 'NotFoundError' };
            pickName = name; gesture = true;
            try { const r = await win.__shopposSerialAcquire(); return r === true ? { ok: true } : { ok: false, error: r }; } finally { gesture = false; }
          },
        },
      },
    };
    vi.stubGlobal('window', win);
    return import('../../src/ui/lib/printing');
  }
  beforeEach(() => {
    const other = new FakePrinter();
    ports = { COM3: new FakePort(other), COM4: new FakePort(other), 'C8:47:8C:A8:18:F7': new FakePort(dev) };
  });

  it('after a restart, the first bill prints by itself (no Connect button)', async () => {
    const pos = await openAppWindow();
    await pos.printReceipt(printer, bill);
    expect(acquireCalls).toEqual(['C8:47:8C:A8:18:F7']);
    expect(Buffer.from(dev.received).toString('latin1')).toContain('INV/26-27/00013');
  });

  it('Billing connects on start without a click, and reconnects by itself when the printer drops the link', async () => {
    const pos = await openAppWindow();
    pos.keepPrinterConnected(printer);
    await vi.advanceTimersByTimeAsync(100);
    expect(pos.printerStatus(printer).s).toBe('connected');
    expect(dev.opens).toBe(1);
    // printer switched off / out of range for a while
    const port = ports['C8:47:8C:A8:18:F7'];
    dev.heldByPhone = true; // cannot reconnect yet
    port.drop();
    expect(pos.printerStatus(printer).s).toBe('disconnected');
    await vi.advanceTimersByTimeAsync(20000);
    expect(pos.printerStatus(printer).s).not.toBe('connected');
    dev.heldByPhone = false; // back
    await vi.advanceTimersByTimeAsync(120000);
    expect(pos.printerStatus(printer).s).toBe('connected');
    await pos.printReceipt(printer, bill);
    expect(Buffer.from(dev.received).toString('latin1')).toContain('INV/26-27/00013');
  });

  it('after a hand-over to the dashboard, Billing does not grab it back by itself, but gets it for the next bill', async () => {
    const pos = await openAppWindow();
    pos.keepPrinterConnected(printer);
    await vi.advanceTimersByTimeAsync(100);
    const dashPort = new FakePort(dev);
    current = dashPort;
    vi.resetModules();
    vi.stubGlobal('navigator', { serial: { getPorts: async () => [dashPort], requestPort: async () => dashPort } });
    vi.stubGlobal('window', undefined);
    const dash = await import('../../src/ui/lib/printing');
    const t = dash.printTestPage(printer);
    await vi.advanceTimersByTimeAsync(5000);
    await t;
    expect(dev.connectedBy).toBe(dashPort);
    await vi.advanceTimersByTimeAsync(300000);
    expect(dev.connectedBy).toBe(dashPort); // Billing did not fight for it
    const b = pos.printReceipt(printer, bill);
    await vi.advanceTimersByTimeAsync(5000);
    await expect(b).resolves.toBeUndefined();
    expect(dev.connectedBy).toBe(ports['C8:47:8C:A8:18:F7']);
  });

  it('never prints to another port: a missing printer gives a clear message', async () => {
    delete ports['C8:47:8C:A8:18:F7'];
    const pos = await openAppWindow();
    await expect(pos.printReceipt(printer, bill)).rejects.toThrow(/was not found/);
    expect(dev.received).toHaveLength(0);
  });
});
