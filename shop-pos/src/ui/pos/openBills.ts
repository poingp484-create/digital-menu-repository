// Unfinished itemised bills, one per tab. They live outside the screen so that going to Quick bill, locking the
// terminal or losing the server for a moment does not clear them. Each employee has their own; nothing is saved as a
// sale until the bill is completed, and closing the program discards them.
import { useSyncExternalStore } from 'react';
import { uuid } from '../lib/api';
import type { Creditor } from './credit';

export interface CartLine {
  key: string;
  productId: number | null;
  name: string;
  sku: string;
  unit: string;
  unitPrice: number;
  qtyText: string;
  discount: number;
  taxRateBp: number;
  priceIncludesTax: boolean;
  stock?: number;
}

export interface PayInit { method?: string; paid: number | null; reference: string; qrBillTotal: number | null; creditor: Creditor | null }
export interface DiscountInit { mode: 'amount' | 'percent'; amount: number | null; percent: string }

export interface OpenBill {
  id: string;
  no: number;
  lines: CartLine[];
  customer: { name: string; phone: string; gstin: string };
  interstate: boolean;
  pay: PayInit;
  discount: DiscountInit;
  total: number | null;
  /** Request key of this bill: pressing Complete again after a network error can never save it twice, even from a reopened tab. */
  saleKey: { current: string };
  saving: { current: boolean };
}
interface State { bills: OpenBill[]; active: string }

export const MAX_BILLS = 12;
const states = new Map<number, State>();
const subs = new Set<() => void>();

function blank(others: OpenBill[]): OpenBill {
  let no = 1;
  while (others.some((b) => b.no === no)) no++;
  return {
    id: uuid(), no, lines: [], customer: { name: '', phone: '', gstin: '' }, interstate: false, total: null,
    pay: { paid: null, reference: '', qrBillTotal: null, creditor: null }, discount: { mode: 'amount', amount: null, percent: '' },
    saleKey: { current: uuid() }, saving: { current: false },
  };
}
const empty = (b: OpenBill) => !b.lines.length && !b.customer.name && !b.customer.phone;

export function billsOf(userId: number): State {
  let s = states.get(userId);
  if (!s) { const b = blank([]); s = { bills: [b], active: b.id }; states.set(userId, s); }
  return s;
}
function set(userId: number, s: State) { states.set(userId, s); subs.forEach((f) => f()); }

export function useOpenBills(userId: number): State {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => billsOf(userId));
}

export function saveBill(userId: number, id: string, patch: Partial<OpenBill>) {
  const s = billsOf(userId);
  if (s.bills.some((b) => b.id === id)) set(userId, { ...s, bills: s.bills.map((b) => (b.id === id ? { ...b, ...patch } : b)) });
}
export function showBill(userId: number, id: string) { set(userId, { ...billsOf(userId), active: id }); }

/** Opens an empty tab (the one already there, if any). Returns false when too many are open. */
export function newBill(userId: number): boolean {
  const s = billsOf(userId);
  const free = s.bills.find(empty);
  if (free) { showBill(userId, free.id); return true; }
  if (s.bills.length >= MAX_BILLS) return false;
  const b = blank(s.bills);
  set(userId, { bills: [...s.bills, b], active: b.id });
  return true;
}
export function nextBill(userId: number) {
  const s = billsOf(userId);
  showBill(userId, s.bills[(s.bills.findIndex((b) => b.id === s.active) + 1) % s.bills.length].id);
}
/** Closes a tab without a sale and shows its neighbour. */
export function closeBill(userId: number, id: string) {
  const s = billsOf(userId);
  const i = s.bills.findIndex((b) => b.id === id);
  if (i < 0) return;
  const bills = s.bills.filter((b) => b.id !== id);
  if (!bills.length) bills.push(blank([]));
  set(userId, { bills, active: s.active === id ? bills[Math.min(i, bills.length - 1)].id : s.active });
}
/** After a sale: an empty tab is shown, so the change to return stays visible and waiting bills are not touched. */
export function billCompleted(userId: number, id: string) {
  const s = billsOf(userId);
  const wasActive = s.active === id;
  const active = s.active;
  closeBill(userId, id);
  if (wasActive) newBill(userId); else showBill(userId, active);
}
export function discardBills(userId: number) { states.delete(userId); subs.forEach((f) => f()); }
export const waitingBills = (s: State) => s.bills.filter((b) => b.lines.length > 0);
