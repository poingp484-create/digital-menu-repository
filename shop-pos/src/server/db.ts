import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { MIGRATIONS } from './migrations';

export type Row = Record<string, any>;

export function nowIso(): string {
  return new Date().toISOString();
}

/** The shop's business date (local time of the server computer), YYYY-MM-DD. */
export function bizDate(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export class Db {
  raw: DatabaseSync;
  readonly file: string;
  private txDepth = 0;

  constructor(file: string) {
    this.file = file;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.raw = Db.open(file);
  }

  static open(file: string): DatabaseSync {
    const db = new DatabaseSync(file);
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('PRAGMA synchronous = FULL');
    db.exec('PRAGMA foreign_keys = ON');
    db.exec('PRAGMA busy_timeout = 5000');
    return db;
  }

  reopen(): void {
    this.raw = Db.open(this.file);
  }

  close(): void {
    try {
      this.raw.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    } catch {
      /* ignore */
    }
    this.raw.close();
  }

  get<T = Row>(sql: string, ...params: SQLInputValue[]): T | undefined {
    return this.raw.prepare(sql).get(...params) as T | undefined;
  }

  all<T = Row>(sql: string, ...params: SQLInputValue[]): T[] {
    return this.raw.prepare(sql).all(...params) as T[];
  }

  run(sql: string, ...params: SQLInputValue[]): { changes: number; lastInsertRowid: number } {
    const r = this.raw.prepare(sql).run(...params);
    return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
  }

  /**
   * Runs fn inside a single IMMEDIATE transaction (takes the write lock up front),
   * so concurrent requests can never interleave a half-written bill.
   */
  tx<T>(fn: () => T): T {
    if (this.txDepth > 0) {
      this.txDepth++;
      try {
        return fn();
      } finally {
        this.txDepth--;
      }
    }
    this.raw.exec('BEGIN IMMEDIATE');
    this.txDepth = 1;
    try {
      const result = fn();
      this.raw.exec('COMMIT');
      return result;
    } catch (e) {
      try {
        this.raw.exec('ROLLBACK');
      } catch {
        /* ignore */
      }
      throw e;
    } finally {
      this.txDepth = 0;
    }
  }

  schemaVersion(): number {
    const has = this.get(`SELECT name FROM sqlite_master WHERE type='table' AND name='schema_migrations'`);
    if (!has) return 0;
    return this.get<{ v: number }>('SELECT MAX(version) v FROM schema_migrations')?.v ?? 0;
  }

  /** Applies pending migrations. Returns the versions applied. */
  migrate(): number[] {
    this.raw.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)');
    const current = this.schemaVersion();
    const applied: number[] = [];
    for (const m of MIGRATIONS) {
      if (m.version <= current) continue;
      this.tx(() => {
        this.raw.exec(m.sql);
        this.run('INSERT INTO schema_migrations(version, name, applied_at) VALUES (?,?,?)', m.version, m.name, nowIso());
        if (m.version === 1) seedDefaults(this);
      });
      applied.push(m.version);
    }
    return applied;
  }

  integrityCheck(): { ok: boolean; integrity: string[]; foreignKeys: Row[] } {
    const integrity = this.all<{ integrity_check: string }>('PRAGMA integrity_check').map((r) => r.integrity_check);
    const foreignKeys = this.all('PRAGMA foreign_key_check');
    return { ok: integrity.length === 1 && integrity[0] === 'ok' && foreignKeys.length === 0, integrity, foreignKeys };
  }

  getSetting<T>(key: string, fallback: T): T {
    const r = this.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', key);
    if (!r) return fallback;
    try {
      return { ...(fallback as any), ...JSON.parse(r.value) };
    } catch {
      return fallback;
    }
  }

  setSetting(key: string, value: unknown): void {
    this.run('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value));
  }

  /** Atomically increments and returns a named counter (used for bill numbers). Must run inside tx. */
  nextCounter(name: string): number {
    this.run('INSERT INTO counters(name, value) VALUES (?, 1) ON CONFLICT(name) DO UPDATE SET value = value + 1', name);
    return this.get<{ value: number }>('SELECT value FROM counters WHERE name = ?', name)!.value;
  }
}

export interface ShopSettings {
  name: string;
  address: string;
  phone: string;
  email: string;
  gstin: string;
  state: string;
  gstRegistered: boolean;
}

export interface BillingSettings {
  billPrefix: string;
  roundToRupee: boolean;
  quickTaxRateBp: number;
  quickPriceIncludesTax: boolean;
  quickItemName: string;
  quickHsn: string;
  maxCashierDiscountPct: number;
}

export interface ReceiptSettings {
  header: string;
  footer: string;
}

export interface SecuritySettings {
  posIdleMinutes: number;
  adminIdleMinutes: number;
  sessionMaxHours: number;
  discrepancyAlertPaise: number;
}

export interface BackupSettings {
  autoBackupHours: number;
  keep: number;
}

export const DEFAULT_SHOP: ShopSettings = { name: 'My Shop', address: '', phone: '', email: '', gstin: '', state: '', gstRegistered: false };
export const DEFAULT_BILLING: BillingSettings = {
  billPrefix: 'INV',
  roundToRupee: true,
  quickTaxRateBp: 0,
  quickPriceIncludesTax: true,
  quickItemName: 'Sale',
  quickHsn: '',
  maxCashierDiscountPct: 20,
};
export const DEFAULT_RECEIPT: ReceiptSettings = { header: '', footer: 'Thank you! Visit again.' };
export const DEFAULT_SECURITY: SecuritySettings = { posIdleMinutes: 10, adminIdleMinutes: 15, sessionMaxHours: 12, discrepancyAlertPaise: 10000 };
export const DEFAULT_BACKUP: BackupSettings = { autoBackupHours: 24, keep: 30 };

function seedDefaults(db: Db): void {
  const now = nowIso();
  db.setSetting('shop', DEFAULT_SHOP);
  db.setSetting('billing', DEFAULT_BILLING);
  db.setSetting('receipt', DEFAULT_RECEIPT);
  db.setSetting('security', DEFAULT_SECURITY);
  db.setSetting('backup', DEFAULT_BACKUP);
  const methods: [string, string, string][] = [
    ['cash', 'Cash', 'cash'],
    ['upi', 'UPI', 'upi'],
    ['card', 'Card', 'card'],
  ];
  methods.forEach(([code, name, kind], i) => db.run('INSERT INTO payment_methods(code, name, kind, sort) VALUES (?,?,?,?)', code, name, kind, i));
  for (const c of ['Daily expenses', 'Shop supplies', 'Transportation', 'Salaries', 'Electricity', 'Rent', 'Miscellaneous']) {
    db.run('INSERT INTO expense_categories(name) VALUES (?)', c);
  }
  const reg = db.run('INSERT INTO registers(name, created_at) VALUES (?, ?)', 'Counter 1', now);
  db.run('INSERT INTO devices(name, is_local, register_id, created_at) VALUES (?, 1, ?, ?)', 'Server computer', reg.lastInsertRowid, now);
}
