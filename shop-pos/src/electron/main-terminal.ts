// ShopPOS Terminal: a billing computer that connects to the shop server over the local network.
import { app, BrowserWindow, ipcMain, Menu, net, safeStorage } from 'electron';
import dgram from 'node:dgram';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { APP_SCHEME, createAppWindow, handleAppProtocol, initLog, log, registerScheme, setupDeviceAccess } from './common';

app.setName('ShopPOS Terminal');
// Keep each app's settings and data in its own folder, e.g. %APPDATA%\ShopPOS Terminal (survives uninstall and updates).
if (!app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', path.join(app.getPath('appData'), 'ShopPOS Terminal'));
if (process.platform === 'win32') app.setAppUserModelId('in.shoppos.terminal');
registerScheme();

const DISCOVERY_PORT = 5081;

interface TerminalConfig { serverUrl: string | null; deviceToken: string | null; deviceName: string | null }

const cfgFile = () => path.join(app.getPath('userData'), 'terminal.json');

function loadConfig(): TerminalConfig {
  try {
    const raw = JSON.parse(fs.readFileSync(cfgFile(), 'utf8'));
    let token: string | null = null;
    if (raw.deviceTokenEnc && safeStorage.isEncryptionAvailable()) token = safeStorage.decryptString(Buffer.from(raw.deviceTokenEnc, 'base64'));
    else if (raw.deviceToken) token = raw.deviceToken;
    return { serverUrl: raw.serverUrl ?? null, deviceToken: token, deviceName: raw.deviceName ?? null };
  } catch {
    return { serverUrl: null, deviceToken: null, deviceName: null };
  }
}

function saveConfig(c: TerminalConfig): void {
  const out: Record<string, unknown> = { serverUrl: c.serverUrl, deviceName: c.deviceName };
  // The device token is encrypted with the Windows user account (DPAPI) where available.
  if (c.deviceToken) {
    if (safeStorage.isEncryptionAvailable()) out.deviceTokenEnc = safeStorage.encryptString(c.deviceToken).toString('base64');
    else out.deviceToken = c.deviceToken;
  }
  fs.mkdirSync(path.dirname(cfgFile()), { recursive: true });
  fs.writeFileSync(cfgFile(), JSON.stringify(out, null, 2));
}

function broadcastAddresses(): string[] {
  const out = new Set<string>(['255.255.255.255']);
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      const ip = a.address.split('.').map(Number);
      const mask = a.netmask.split('.').map(Number);
      out.add(ip.map((o, i) => (o & mask[i]) | (~mask[i] & 255)).join('.'));
    }
  }
  return [...out];
}

/** Finds ShopPOS servers on the local network by UDP broadcast. */
function discover(timeoutMs = 1800): Promise<{ url: string; shop: string; version: string }[]> {
  return new Promise((resolve) => {
    const found = new Map<string, { url: string; shop: string; version: string }>();
    const sock = dgram.createSocket('udp4');
    sock.on('message', (msg, rinfo) => {
      try {
        const d = JSON.parse(msg.toString());
        if (d.app === 'ShopPOS') {
          const url = `http://${rinfo.address}:${d.port}`;
          found.set(url, { url, shop: d.shop, version: d.version });
        }
      } catch { /* ignore */ }
    });
    sock.on('error', () => { /* ignore */ });
    sock.bind(0, () => {
      sock.setBroadcast(true);
      for (const addr of broadcastAddresses()) sock.send('SHOPPOS_DISCOVER', DISCOVERY_PORT, addr);
      setTimeout(() => {
        sock.close();
        resolve([...found.values()]);
      }, timeoutMs);
    });
  });
}

async function fetchJson(url: string, init?: RequestInit): Promise<{ status: number; data: any }> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 6000);
  try {
    const res = await net.fetch(url, { ...init, signal: ctrl.signal });
    const data = await res.json().catch(() => null);
    return { status: res.status, data };
  } finally {
    clearTimeout(t);
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let config: TerminalConfig = { serverUrl: null, deviceToken: null, deviceName: null };
  let win: BrowserWindow | null = null;

  const page = () => (config.serverUrl && config.deviceToken ? 'pos.html' : 'terminal-setup.html');
  const open = () => {
    if (win && !win.isDestroyed()) { void win.loadURL(`${APP_SCHEME}://local/${page()}`); win.show(); return; }
    win = createAppWindow({ page: page(), kind: 'terminal', title: 'ShopPOS — Billing' });
    win.on('closed', () => { win = null; });
  };

  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

  app.whenReady().then(() => {
    initLog();
    config = loadConfig();
    log(`starting ShopPOS Terminal ${app.getVersion()} server=${config.serverUrl ?? 'none'}`);
    handleAppProtocol(() => ({ serverUrl: config.serverUrl, deviceToken: config.deviceToken }));
    setupDeviceAccess();

    ipcMain.handle('terminal:getConfig', () => ({ serverUrl: config.serverUrl, deviceName: config.deviceName, paired: !!config.deviceToken }));
    ipcMain.handle('terminal:discover', () => discover());
    ipcMain.handle('terminal:test', async (_e, url: string) => {
      try {
        const r = await fetchJson(`${url}/api/health`);
        if (r.data?.app === 'ShopPOS') return { ok: true, shop: r.data.shopName };
        return { ok: false, error: 'That address is not a ShopPOS server' };
      } catch (e: any) {
        return { ok: false, error: `Cannot reach ${url}. Check the address, that both computers are on the same network, and that Windows Firewall on the server allows ShopPOS Server.` };
      }
    });
    ipcMain.handle('terminal:pair', async (_e, a: { serverUrl: string; code: string; name: string }) => {
      try {
        const r = await fetchJson(`${a.serverUrl}/api/devices/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: a.code, name: a.name }) });
        if (r.status !== 200) return { ok: false, error: r.data?.error ?? `Pairing failed (${r.status})` };
        config = { serverUrl: a.serverUrl, deviceToken: r.data.deviceToken, deviceName: a.name };
        saveConfig(config);
        log(`paired with ${a.serverUrl} as device ${r.data.deviceId}`);
        return { ok: true, register: r.data.register };
      } catch (e: any) {
        return { ok: false, error: `Cannot reach the server at ${a.serverUrl}: ${e?.message ?? e}` };
      }
    });
    ipcMain.handle('terminal:reset', () => {
      config = { serverUrl: null, deviceToken: null, deviceName: null };
      try { fs.rmSync(cfgFile()); } catch { /* ignore */ }
      setTimeout(open, 50);
    });
    ipcMain.on('terminal:openPos', () => open());

    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: 'ShopPOS', submenu: [{ role: 'reload' }, { role: 'togglefullscreen' }, { type: 'separator' }, { role: 'quit', label: 'Quit ShopPOS Terminal' }] },
      { label: 'View', submenu: [{ role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }] },
    ]));
    open();
  });

  app.on('window-all-closed', () => app.quit());
  process.on('uncaughtException', (e) => log(`uncaught: ${e?.stack ?? e}`));
}
