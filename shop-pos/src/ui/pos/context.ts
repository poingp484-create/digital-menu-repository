import { createContext, useContext } from 'react';
import { Api } from '../lib/api';
import type { ReceiptData } from '../../shared/receipt';
import { defaultPrinter, printReceipt } from '../lib/printing';
import { errMsg, toast } from '../lib/components';

export interface PaymentMethod { code: string; name: string; kind: 'cash' | 'upi' | 'card' | 'other' }

export interface Bootstrap {
  user: { id: number; fullName: string; employeeCode: string; role: string; permissions: string[] };
  device: { id: number; name: string; registerId: number | null; isLocal: boolean };
  register: { id: number; name: string } | null;
  shop: { name: string; address: string; phone: string; gstin: string; gstRegistered: boolean };
  billing: { roundToRupee: boolean; quickTaxRateBp: number; maxCashierDiscountPct: number };
  paymentMethods: PaymentMethod[];
  upi: { upiId: string; payeeName: string; qrOnScreen: boolean; qrOnBill: boolean; printReceiptAfterQrBill: boolean };
  drawer: { open: boolean; openedAt?: string; openedBy?: string };
  shift: { id: number; started_at: string; opening_done: boolean } | null;
  idleMinutes: number;
}

export const posApi = new Api('shoppos.pos.token');

export interface PosCtx {
  boot: Bootstrap;
  reload: () => Promise<void>;
  can: (perm: string) => boolean;
  isAdmin: boolean;
  onSaleDone: (sale: any, opts?: { skipAutoPrint?: boolean }) => void;
}

export const PosContext = createContext<PosCtx>(null as any);
export const usePos = () => useContext(PosContext);

/**
 * Prints the receipt for a saved sale. The server decides whether this is the original or a duplicate
 * (duplicates need permission), and the print result is recorded. Never creates or changes a sale.
 */
export async function printSale(saleId: number, opts: { duplicate?: boolean; admin?: boolean; quietIfNoPrinter?: boolean } = {}): Promise<boolean> {
  const p = defaultPrinter();
  if (!p) {
    if (!opts.quietIfNoPrinter) toast('No printer is set up on this computer. Open Printer to add one.', 'error');
    return false;
  }
  const base = opts.admin ? '/api/admin' : '/api/pos';
  let job: { printId: number; kind: string; receipt: ReceiptData };
  try {
    job = await (opts.admin ? adminApiRef.current! : posApi).post(`${base}/sales/${saleId}/print-job`, { printer: p.name, duplicate: !!opts.duplicate });
  } catch (e) {
    toast(errMsg(e), 'error');
    return false;
  }
  try {
    await printReceipt(p, job.receipt);
    await (opts.admin ? adminApiRef.current! : posApi).post(`${base}/prints/${job.printId}/result`, { status: 'printed' }).catch(() => {});
    return true;
  } catch (e) {
    const msg = errMsg(e);
    await (opts.admin ? adminApiRef.current! : posApi).post(`${base}/prints/${job.printId}/result`, { status: 'failed', error: msg }).catch(() => {});
    toast(`Bill saved, but printing failed: ${msg}`, 'error', { label: 'Retry print', run: () => void printSale(saleId, opts) });
    return false;
  }
}

/**
 * Prints the bill with a UPI QR code before the customer pays. The server prices the bill with the
 * same rules as the sale; nothing is saved as a sale. Returns the total printed, or null on failure.
 */
export async function printUpiBill(body: Record<string, unknown>): Promise<number | null> {
  const p = defaultPrinter();
  if (!p) { toast('No printer is set up on this computer. Open Printer to add one.', 'error'); return null; }
  let receipt: ReceiptData;
  try {
    receipt = (await posApi.post('/api/pos/upi-bill', body)).receipt;
  } catch (e) {
    toast(errMsg(e), 'error');
    return null;
  }
  try {
    await printReceipt(p, receipt);
    toast('Bill with UPI QR printed. Press Complete once the payment has arrived.', 'ok');
    return receipt.total;
  } catch (e) {
    toast(`Printing failed: ${errMsg(e)}`, 'error');
    return null;
  }
}

/** Lets the admin dashboard reuse printSale with its own API client. */
export const adminApiRef: { current: Api | null } = { current: null };
