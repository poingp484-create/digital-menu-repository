// Unfinished bills, kept per cashier while the billing window stays open. They live outside the screens, so locking,
// switching cashier or changing tab does not lose them, and a sale that finishes after a lock still clears its bill.
import { useCallback, useRef, useSyncExternalStore } from 'react';
import { uuid } from '../lib/api';

const store = new Map<string, unknown>();
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

/** Like useState, but the value belongs to the given cashier and survives the screen being closed. */
export function useDraft<T>(userId: number, key: string, initial: T): [T, (v: T | ((prev: T) => T)) => void] {
  const k = `${userId}:${key}`;
  const init = useRef(initial).current;
  const value = useSyncExternalStore(subscribe, () => (store.has(k) ? (store.get(k) as T) : init));
  const set = useCallback((v: T | ((prev: T) => T)) => {
    const prev = store.has(k) ? (store.get(k) as T) : init;
    store.set(k, typeof v === 'function' ? (v as (p: T) => T)(prev) : v);
    listeners.forEach((l) => l());
  }, [k, init]);
  return [value, set];
}

/** The key that stops one bill being saved twice. It stays with the unfinished bill, also across a lock. */
export function saleKey(userId: number, bill: string): { get: () => string; renew: () => void } {
  const k = `${userId}:${bill}.key`;
  return {
    get: () => { if (!store.has(k)) store.set(k, uuid()); return store.get(k) as string; },
    renew: () => { store.set(k, uuid()); },
  };
}

export function hasUnfinishedBill(userId: number): boolean {
  const lines = store.get(`${userId}:itemized.lines`) as unknown[] | undefined;
  return !!lines?.length || !!store.get(`${userId}:quick.amount`);
}

export function clearDrafts(userId: number): void {
  for (const k of [...store.keys()]) if (k.startsWith(`${userId}:`)) store.delete(k);
  listeners.forEach((l) => l());
}
