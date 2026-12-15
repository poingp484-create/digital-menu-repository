import http from 'node:http';
import dgram from 'node:dgram';
import fs from 'node:fs';
import path from 'node:path';
import { Db, DEFAULT_BACKUP, DEFAULT_SHOP, type BackupSettings, type ShopSettings } from './db';
import { Router, sendJson } from './http';
import { registerRoutes } from './routes';
import { BackupManager } from './backup';
import { audit } from './security';

export const APP_VERSION = '1.0.0';
export const DEFAULT_PORT = 5080;
export const DISCOVERY_PORT = 5081;

export interface ShopServerOptions {
  dataDir: string;
  port?: number;
  host?: string;
  uiDir?: string | null;
  discovery?: boolean;
  log?: (msg: string) => void;
}

export interface ShopServer {
  db: Db;
  port: number;
  backups: BackupManager;
  url: string;
  close(): Promise<void>;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.json': 'application/json',
};

/** Starts the shop server: database, HTTP API, optional UI hosting, LAN discovery and automatic backups. */
export async function startShopServer(opts: ShopServerOptions): Promise<ShopServer> {
  const log = opts.log ?? ((m: string) => console.log(`[shoppos] ${m}`));
  fs.mkdirSync(opts.dataDir, { recursive: true });
  const dbFile = path.join(opts.dataDir, 'shoppos.db');
  const existed = fs.existsSync(dbFile);
  const holder: { db: Db } = { db: new Db(dbFile) };
  const backups = new BackupManager(() => holder.db, path.join(opts.dataDir, 'backups'));

  // Back up before applying a schema upgrade to an existing database.
  if (existed && holder.db.schemaVersion() > 0) {
    const { MIGRATIONS } = await import('./migrations');
    if (MIGRATIONS.some((m) => m.version > holder.db.schemaVersion())) backups.create('pre-migration');
  }
  const applied = holder.db.migrate();
  if (applied.length) log(`database migrated to version ${holder.db.schemaVersion()}`);
  const integrity = holder.db.integrityCheck();
  if (!integrity.ok) {
    log(`WARNING: database integrity check failed: ${JSON.stringify(integrity)}`);
    audit(holder.db, { action: 'integrity.startup_failed', details: integrity as any, severity: 'alert' });
  }

  let actualPort = opts.port ?? DEFAULT_PORT;
  const router = new Router();
  registerRoutes(router, {
    db: () => holder.db,
    backups,
    dataDir: opts.dataDir,
    port: () => actualPort,
    version: APP_VERSION,
    startedAt: Date.now(),
  });

  const server = http.createServer(async (req, res) => {
    if (await router.handle(req, res)) return;
    const urlPath = decodeURIComponent((req.url ?? '/').split('?')[0]);
    if (urlPath.startsWith('/api/')) return sendJson(res, 404, { error: 'Not found' });
    if (opts.uiDir && req.method === 'GET') {
      // Serve the web UI so the dashboard can also be opened in a browser on the server computer.
      const rel = urlPath === '/' ? 'admin.html' : urlPath === '/pos' ? 'pos.html' : urlPath.replace(/^\/+/, '');
      const file = path.join(opts.uiDir, rel);
      if (file.startsWith(path.resolve(opts.uiDir)) && fs.existsSync(file) && fs.statSync(file).isFile()) {
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream', 'X-Content-Type-Options': 'nosniff' });
        fs.createReadStream(file).pipe(res);
        return;
      }
    }
    sendJson(res, 404, { error: 'Not found' });
  });
  server.keepAliveTimeout = 5000;
  server.requestTimeout = 60_000;

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(actualPort, opts.host ?? '0.0.0.0', () => {
      const a = server.address();
      if (a && typeof a === 'object') actualPort = a.port;
      resolve();
    });
  });
  log(`server listening on port ${actualPort}; data in ${opts.dataDir}`);

  // LAN discovery: terminals broadcast "SHOPPOS_DISCOVER" and the server answers with its port.
  let udp: dgram.Socket | null = null;
  if (opts.discovery !== false) {
    udp = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    udp.on('message', (msg, rinfo) => {
      if (msg.toString() !== 'SHOPPOS_DISCOVER') return;
      const shop = holder.db.getSetting<ShopSettings>('shop', DEFAULT_SHOP);
      const reply = Buffer.from(JSON.stringify({ app: 'ShopPOS', port: actualPort, shop: shop.name, version: APP_VERSION }));
      udp?.send(reply, rinfo.port, rinfo.address);
    });
    udp.on('error', (e) => log(`discovery disabled: ${e.message}`));
    udp.bind(DISCOVERY_PORT);
  }

  // Automatic backups: one at startup, then whenever the configured interval has passed.
  const runAutoBackup = (reason: 'auto' | 'startup') => {
    try {
      const cfg = holder.db.getSetting<BackupSettings>('backup', DEFAULT_BACKUP);
      if (reason === 'auto' && Date.now() - backups.lastAutoAt() < cfg.autoBackupHours * 3600_000) return;
      const b = backups.create(reason);
      backups.prune(cfg.keep);
      log(`automatic backup created: ${b.name}`);
    } catch (e: any) {
      log(`automatic backup FAILED: ${e?.message}`);
      try {
        audit(holder.db, { action: 'backup.failed', details: { error: String(e?.message) }, severity: 'alert' });
      } catch { /* ignore */ }
    }
  };
  if (existed) runAutoBackup('startup');
  const timer = setInterval(() => runAutoBackup('auto'), 15 * 60_000);
  timer.unref();

  return {
    get db() { return holder.db; },
    port: actualPort,
    backups,
    url: `http://127.0.0.1:${actualPort}`,
    async close() {
      clearInterval(timer);
      udp?.close();
      await new Promise<void>((r) => server.close(() => r()));
      server.closeAllConnections?.();
      holder.db.close();
    },
  };
}
