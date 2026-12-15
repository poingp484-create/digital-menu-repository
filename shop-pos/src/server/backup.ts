import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Db, nowIso } from './db';
import { ApiError } from './http';

export interface BackupInfo {
  name: string;
  size: number;
  createdAt: string;
  reason: string;
}

const NAME_RE = /^shoppos-(\d{8}-\d{6}(?:-\d{3})?)-([a-z-]+)\.db$/;

export class BackupManager {
  constructor(private getDb: () => Db, readonly dir: string) {
    fs.mkdirSync(dir, { recursive: true });
  }

  /** Takes a consistent snapshot of the live database (safe while the shop is billing). */
  create(reason: 'auto' | 'manual' | 'pre-restore' | 'pre-migration' | 'startup' = 'manual'): BackupInfo {
    const d = new Date();
    const p = (n: number, l = 2) => String(n).padStart(l, '0');
    const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${p(d.getMilliseconds(), 3)}`;
    const name = `shoppos-${stamp}-${reason}.db`;
    const file = path.join(this.dir, name);
    const tmp = file + '.partial';
    if (fs.existsSync(tmp)) fs.rmSync(tmp);
    this.getDb().raw.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    const check = BackupManager.verifyFile(tmp);
    if (!check.ok) {
      fs.rmSync(tmp, { force: true });
      throw new ApiError(500, `Backup verification failed: ${check.error}`);
    }
    fs.renameSync(tmp, file);
    return this.info(name)!;
  }

  info(name: string): BackupInfo | null {
    const m = name.match(NAME_RE);
    if (!m) return null;
    const file = path.join(this.dir, name);
    if (!fs.existsSync(file)) return null;
    const st = fs.statSync(file);
    return { name, size: st.size, createdAt: st.mtime.toISOString(), reason: m[2] };
  }

  list(): BackupInfo[] {
    return fs
      .readdirSync(this.dir)
      .map((n) => this.info(n))
      .filter((x): x is BackupInfo => !!x)
      .sort((a, b) => b.name.localeCompare(a.name));
  }

  pathOf(name: string): string {
    if (!NAME_RE.test(name)) throw new ApiError(400, 'Invalid backup name');
    const file = path.join(this.dir, name);
    if (!fs.existsSync(file)) throw new ApiError(404, 'Backup not found');
    return file;
  }

  /** Keeps the newest `keep` automatic backups; manual and safety backups are never removed automatically. */
  prune(keep: number): number {
    const autos = this.list().filter((b) => b.reason === 'auto' || b.reason === 'startup');
    let removed = 0;
    for (const b of autos.slice(Math.max(1, keep))) {
      fs.rmSync(path.join(this.dir, b.name), { force: true });
      removed++;
    }
    return removed;
  }

  lastAutoAt(): number {
    const b = this.list().find((x) => x.reason === 'auto' || x.reason === 'startup' || x.reason === 'manual');
    return b ? Date.parse(b.createdAt) : 0;
  }

  static verifyFile(file: string): { ok: boolean; error?: string; schemaVersion?: number; sales?: number } {
    let d: DatabaseSync | null = null;
    try {
      const head = Buffer.alloc(16);
      const fd = fs.openSync(file, 'r');
      fs.readSync(fd, head, 0, 16, 0);
      fs.closeSync(fd);
      if (head.toString('latin1') !== 'SQLite format 3\u0000') return { ok: false, error: 'Not a ShopPOS database file' };
      d = new DatabaseSync(file, { readOnly: true });
      const ic = d.prepare('PRAGMA integrity_check').all() as { integrity_check: string }[];
      if (ic.length !== 1 || ic[0].integrity_check !== 'ok') return { ok: false, error: 'The file is damaged (integrity check failed)' };
      const t = d.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name IN ('schema_migrations','users','sales')`).all();
      if (t.length !== 3) return { ok: false, error: 'Not a ShopPOS database file' };
      const v = (d.prepare('SELECT MAX(version) v FROM schema_migrations').get() as { v: number }).v;
      const sales = (d.prepare('SELECT COUNT(*) n FROM sales').get() as { n: number }).n;
      return { ok: true, schemaVersion: v, sales };
    } catch (e: any) {
      return { ok: false, error: e?.message ?? 'Unreadable file' };
    } finally {
      d?.close();
    }
  }

  /**
   * Replaces the live database with a backup. A safety backup of the current data is taken first,
   * so a restore can itself be undone.
   */
  restoreFrom(sourceFile: string): { safetyBackup: string } {
    const check = BackupManager.verifyFile(sourceFile);
    if (!check.ok) throw new ApiError(400, check.error ?? 'Invalid backup');
    const safety = this.create('pre-restore');
    const db = this.getDb();
    const staged = db.file + '.restoring';
    fs.copyFileSync(sourceFile, staged);
    db.close();
    for (const ext of ['-wal', '-shm']) fs.rmSync(db.file + ext, { force: true });
    fs.renameSync(staged, db.file);
    db.reopen();
    db.migrate();
    return { safetyBackup: safety.name };
  }
}

export function backupTimestamp(): string {
  return nowIso();
}
