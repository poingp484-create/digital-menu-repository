// Shared Electron main-process code for both desktop apps.
import { app, BrowserWindow, ipcMain, net, protocol, session, shell, type WebContents } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const APP_SCHEME = 'app';

export function registerScheme(): void {
  // Web Bluetooth is on by default on Windows and macOS; on Linux Chromium keeps it behind a flag.
  if (process.platform === 'linux') app.commandLine.appendSwitch('enable-experimental-web-platform-features');
  protocol.registerSchemesAsPrivileged([
    { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } },
  ]);
}

export function uiDir(): string {
  return path.join(__dirname, '..', 'ui');
}

export function iconPath(name: 'server' | 'terminal'): string {
  return path.join(__dirname, '..', '..', 'build', 'icons', `${name}.png`);
}

let logFile = '';
export function initLog(): void {
  const dir = path.join(app.getPath('userData'), 'logs');
  fs.mkdirSync(dir, { recursive: true });
  logFile = path.join(dir, 'main.log');
  try {
    if (fs.existsSync(logFile) && fs.statSync(logFile).size > 5 * 1024 * 1024) fs.renameSync(logFile, logFile + '.old');
  } catch { /* ignore */ }
}
export function log(msg: string): void {
  const line = `${new Date().toISOString()} ${msg}\n`;
  if (logFile) fs.appendFile(logFile, line, () => {});
  if (!app.isPackaged) process.stdout.write(line);
}

/**
 * Serves the bundled UI from app://local/ and forwards app://local/api/* to the shop server,
 * attaching this computer's device token. Pages therefore talk to a same-origin API, and the
 * secure app:// origin allows Bluetooth and serial port access.
 */
export function handleAppProtocol(target: () => { serverUrl: string | null; deviceToken: string | null }): void {
  const root = uiDir();
  protocol.handle(APP_SCHEME, async (req) => {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/')) {
      const t = target();
      if (!t.serverUrl) return json(503, { error: 'This terminal is not connected to a shop server yet.', code: 'device_not_paired' });
      const headers = new Headers(req.headers);
      headers.delete('x-device-token');
      if (t.deviceToken) headers.set('X-Device-Token', t.deviceToken);
      const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.arrayBuffer();
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 30_000);
        const res = await net.fetch(t.serverUrl + url.pathname + url.search, { method: req.method, headers, body, signal: ctrl.signal, bypassCustomProtocolHandlers: true } as any);
        clearTimeout(timer);
        return res;
      } catch (e: any) {
        log(`api forward failed ${url.pathname}: ${e?.message}`);
        return json(502, { error: 'Cannot reach the shop server. Check that the server computer is on and connected to the network.', code: 'offline' });
      }
    }
    let rel = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'pos.html';
    const file = path.normalize(path.join(root, rel));
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(file).toString(), { bypassCustomProtocolHandlers: true } as any);
  });
}

function json(status: number, data: unknown): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}

// ------------------------------------------------------------------ device access (Bluetooth, serial)

interface Pending<T> { cb: (v: string) => void; wc: WebContents; timer?: NodeJS.Timeout; items: T[] }
let btPending: Pending<{ deviceId: string; deviceName: string }> | null = null;
let serialPending: Pending<{ portId: string; portName: string; displayName?: string }> | null = null;
let preferredBt: string | null = null;
let preferredSerial: string | null = null;
/** While re-acquiring a saved printer: never show the chooser, just fail if the port is not there. */
let preferredOnly = false;

/** Lets the renderer pick devices with its own chooser (Electron has no built-in chooser). */
export function setupDeviceAccess(): void {
  const ses = session.defaultSession;
  const ours = (origin: string | undefined) => !!origin && origin.startsWith(`${APP_SCHEME}://`);

  ses.setPermissionCheckHandler((_wc, permission, origin) => {
    if (permission === 'serial' || (permission as string) === 'bluetooth') return ours(origin);
    return ['clipboard-sanitized-write', 'fullscreen'].includes(permission) ? true : false;
  });
  ses.setPermissionRequestHandler((wc, permission, cb) => cb(ours(wc.getURL()) && ['clipboard-sanitized-write', 'fullscreen'].includes(permission)));
  ses.setDevicePermissionHandler((details) => ours(details.origin) && (details.deviceType === 'serial' || (details.deviceType as string) === 'bluetooth'));

  ses.on('select-serial-port', (event, portList, wc, callback) => {
    event.preventDefault();
    const items = portList.map((p) => ({ portId: p.portId, portName: p.portName, displayName: p.displayName, vendorId: p.vendorId, productId: p.productId }));
    if (preferredSerial) {
      const m = items.find((p) => p.portName === preferredSerial);
      preferredSerial = null;
      if (m) { callback(m.portId); return; }
      if (preferredOnly) { callback(''); return; }
    }
    serialPending = { cb: callback, wc, items };
    wc.send('serial:ports', items);
  });
  ses.on('serial-port-added', (_e, port) => {
    if (!serialPending) return;
    serialPending.items.push({ portId: port.portId, portName: port.portName, displayName: port.displayName });
    serialPending.wc.send('serial:ports', serialPending.items);
  });
  ses.on('serial-port-removed', (_e, port) => {
    if (!serialPending) return;
    serialPending.items = serialPending.items.filter((p) => p.portId !== port.portId);
    serialPending.wc.send('serial:ports', serialPending.items);
  });

  // Some printers ask for a PIN when pairing; the common default is 0000.
  ses.setBluetoothPairingHandler((details, cb) => {
    if (details.pairingKind === 'confirm' || details.pairingKind === 'confirmPin') cb({ confirmed: true });
    else cb({ confirmed: true, pin: '0000' });
  });

  ipcMain.on('bt:select', (_e, id: string) => finishBt(id));
  ipcMain.on('bt:cancel', () => finishBt(''));
  ipcMain.on('bt:preferred', (_e, id: string | null) => { preferredBt = id; });
  ipcMain.on('serial:select', (_e, id: string) => { serialPending?.cb(id); serialPending = null; });
  ipcMain.on('serial:cancel', () => { serialPending?.cb(''); serialPending = null; });
  ipcMain.on('serial:preferred', (_e, name: string | null) => { preferredSerial = name; });
  // Reconnects the saved COM-port printer without a click. Chromium only lets a page request a port during a
  // user action, so after a sale (or after a restart) the page could not get its printer back by itself and
  // the cashier had to press Connect. Here the main process runs the page's own request as a user action, and
  // the port is chosen automatically by its saved name (never another port, and no chooser is shown).
  ipcMain.handle('serial:acquire', async (e, name: unknown) => {
    if (typeof name !== 'string' || !name || name.length > 200) return { ok: false, error: 'No port name' };
    if (!ours(e.sender.getURL())) return { ok: false, error: 'Not allowed' };
    preferredSerial = name;
    preferredOnly = true;
    try {
      const r = await e.sender.executeJavaScript('window.__shopposSerialAcquire ? window.__shopposSerialAcquire() : "missing"', true);
      return r === true ? { ok: true } : { ok: false, error: String(r) };
    } catch (err: any) {
      return { ok: false, error: String(err?.message ?? err) };
    } finally {
      preferredSerial = null;
      preferredOnly = false;
    }
  });

  ipcMain.handle('printers:list', (e) => e.sender.getPrintersAsync());
  ipcMain.handle('printers:printHtml', async (_e, a: { deviceName: string; html: string; widthMm: number; heightMm: number }) => {
    const w = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true } });
    try {
      await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(a.html));
      return await new Promise<{ ok: boolean; error?: string }>((resolve) => {
        w.webContents.print(
          { silent: true, deviceName: a.deviceName, printBackground: false, margins: { marginType: 'none' }, pageSize: { width: Math.round(a.widthMm * 1000), height: Math.round(a.heightMm * 1000) } },
          (ok, reason) => resolve(ok ? { ok } : { ok, error: reason || 'Print failed' }),
        );
      });
    } catch (e: any) {
      return { ok: false, error: e?.message ?? String(e) };
    } finally {
      w.destroy();
    }
  });
}

function finishBt(id: string) {
  if (!btPending) return;
  clearTimeout(btPending.timer);
  btPending.cb(id);
  btPending = null;
}

/** Attaches the Bluetooth chooser to a window. */
export function attachBluetooth(win: BrowserWindow): void {
  win.webContents.on('select-bluetooth-device', (event, devices, callback) => {
    event.preventDefault();
    const items = devices.map((d) => ({ deviceId: d.deviceId, deviceName: d.deviceName }));
    if (!btPending) {
      btPending = { cb: callback, wc: win.webContents, items };
      // Stop scanning after 60s (or 15s when reconnecting to a saved printer that is not found).
      btPending.timer = setTimeout(() => { win.webContents.send('bt:devices-done'); finishBt(''); }, preferredBt ? 15_000 : 60_000);
    } else btPending.cb = callback;
    btPending.items = items;
    if (preferredBt) {
      const m = items.find((d) => d.deviceId === preferredBt);
      if (m) { preferredBt = null; finishBt(m.deviceId); }
      return;
    }
    win.webContents.send('bt:devices', items);
  });
}

/** Common hardening for app windows. */
export function hardenWindow(win: BrowserWindow): void {
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('blob:') || url.startsWith(`${APP_SCHEME}://`)) return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, webPreferences: { sandbox: true, contextIsolation: true } } };
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(`${APP_SCHEME}://`)) e.preventDefault();
  });
  attachBluetooth(win);
}

export function preloadPath(): string {
  return path.join(__dirname, 'preload.cjs');
}

export function createAppWindow(opts: { page: string; kind: 'server' | 'terminal'; title: string; width?: number; height?: number }): BrowserWindow {
  const win = new BrowserWindow({
    width: opts.width ?? 1366,
    height: opts.height ?? 820,
    minWidth: 1024,
    minHeight: 640,
    title: opts.title,
    backgroundColor: '#0f1c30',
    icon: fs.existsSync(iconPath(opts.kind)) ? iconPath(opts.kind) : undefined,
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: preloadPath(),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false, // avoids downloading dictionaries from the internet
      additionalArguments: [`--shoppos-kind=${opts.kind}`, `--shoppos-version=${app.getVersion()}`],
    },
  });
  hardenWindow(win);
  win.once('ready-to-show', () => win.show());
  void win.loadURL(`${APP_SCHEME}://local/${opts.page}`);
  return win;
}
