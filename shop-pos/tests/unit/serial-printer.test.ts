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
  constructor(private dev: FakePrinter) {}
  getInfo() { return {}; }
  addEventListener() {}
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

let dev: FakePrinter;
beforeEach(() => {
  vi.useFakeTimers();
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
    // and afterwards the printer is free again (e.g. for the dashboard's next test print)
    await vi.advanceTimersByTimeAsync(15000);
    expect(dev.connectedBy).toBeNull();
    expect(pos.printerStatus(printer).s).toBe('ready');
  });

  it('bills printed one after another in the same window reuse the connection', async () => {
    const pos = await openWindow(new FakePort(dev));
    await pos.printReceipt(printer, bill);
    await vi.advanceTimersByTimeAsync(500);
    await pos.printReceipt(printer, bill);
    expect(dev.opens).toBe(1);
    await vi.advanceTimersByTimeAsync(15000);
    expect(dev.connectedBy).toBeNull();
    // the next bill reconnects by itself
    await pos.printReceipt(printer, bill);
    expect(dev.opens).toBe(2);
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
    await vi.advanceTimersByTimeAsync(15000);
    const err = await caught;
    expect(String(err?.message)).toMatch(/not connected to a phone or another program/);
    expect(pos.printerStatus(printer).s).toBe('error');
    expect(dev.received).toHaveLength(0);
    dev.heldByPhone = false;
    await pos.printReceipt(printer, bill); // Retry
    expect(Buffer.from(dev.received).toString('latin1')).toContain('INV/26-27/00013');
  });
});
