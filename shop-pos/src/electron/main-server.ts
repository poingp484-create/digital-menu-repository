// ShopPOS Server & Admin: runs the shop database and API, the owner dashboard, and (optionally) a billing window.
import { app, BrowserWindow, dialog, ipcMain, Menu, Notification, shell, Tray, nativeImage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { createAppWindow, handleAppProtocol, iconPath, initLog, log, registerScheme, setupDeviceAccess } from './common';
import { startShopServer, DEFAULT_PORT, type ShopServer } from '../server/server';

app.setName('ShopPOS Server');
// Keep each app's settings and data in its own folder, e.g. %APPDATA%\ShopPOS Server (survives uninstall and updates).
if (!app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', path.join(app.getPath('appData'), 'ShopPOS Server'));
if (process.platform === 'win32') app.setAppUserModelId('in.shoppos.server');
registerScheme();
process.removeAllListeners('warning');

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let server: ShopServer | null = null;
  let adminWin: BrowserWindow | null = null;
  let posWin: BrowserWindow | null = null;
  let tray: Tray | null = null;
  let quitting = false;
  const startHidden = process.argv.includes('--hidden');
  const dataDir = process.env.SHOPPOS_DATA_DIR || path.join(app.getPath('userData'), 'data');

  const readPort = (): number => {
    try {
      const cfg = JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8'));
      if (Number.isInteger(cfg.port) && cfg.port > 0 && cfg.port < 65536) return cfg.port;
    } catch { /* default */ }
    return Number(process.env.SHOPPOS_PORT) || DEFAULT_PORT;
  };

  const openAdmin = () => {
    if (adminWin && !adminWin.isDestroyed()) { adminWin.show(); adminWin.focus(); return; }
    adminWin = createAppWindow({ page: 'admin.html', kind: 'server', title: 'ShopPOS — Owner Dashboard' });
    adminWin.on('close', (e) => {
      if (quitting) return;
      // Keep the server running in the background for the billing terminals.
      e.preventDefault();
      adminWin?.hide();
      if (Notification.isSupported() && !fs.existsSync(path.join(dataDir, '.tray-notice'))) {
        new Notification({ title: 'ShopPOS Server is still running', body: 'Billing terminals keep working. Use the tray icon to open the dashboard or quit.' }).show();
        fs.writeFileSync(path.join(dataDir, '.tray-notice'), '1');
      }
    });
  };

  const openPos = () => {
    if (posWin && !posWin.isDestroyed()) { posWin.show(); posWin.focus(); return; }
    posWin = createAppWindow({ page: 'pos.html', kind: 'server', title: 'ShopPOS — Billing' });
    posWin.on('closed', () => { posWin = null; });
  };

  const confirmQuit = async () => {
    const r = await dialog.showMessageBox({
      type: 'warning',
      buttons: ['Keep running', 'Quit ShopPOS Server'],
      defaultId: 0,
      cancelId: 0,
      title: 'Quit ShopPOS Server?',
      message: 'Quit ShopPOS Server?',
      detail: 'While the server is closed, no counter can bill. Saved bills are not affected.',
    });
    if (r.response === 1) { quitting = true; app.quit(); }
  };

  app.on('second-instance', () => openAdmin());

  app.whenReady().then(async () => {
    initLog();
    log(`starting ShopPOS Server ${app.getVersion()} data=${dataDir}`);
    const port = readPort();
    try {
      server = await startShopServer({ dataDir, port, uiDir: path.join(__dirname, '..', 'ui'), log });
    } catch (e: any) {
      log(`server start failed: ${e?.stack ?? e}`);
      dialog.showErrorBox('ShopPOS Server could not start',
        e?.code === 'EADDRINUSE'
          ? `Port ${port} is already in use. ShopPOS Server may already be running (check the tray), or another program is using this port.`
          : e?.code === 'EACCES'
            ? `Windows does not allow ShopPOS to use port ${port}. Choose another port (see the multi-device guide, "Changing the port").\n\nYour data is safe in: ${dataDir}`
            : `${e?.message ?? e}\n\nYour data is safe in: ${dataDir}`);
      quitting = true;
      app.quit();
      return;
    }
    handleAppProtocol(() => ({ serverUrl: `http://127.0.0.1:${server!.port}`, deviceToken: null }));
    setupDeviceAccess();

    ipcMain.on('server:openPos', () => openPos());
    ipcMain.on('server:openDataFolder', () => void shell.openPath(dataDir));
    ipcMain.handle('server:info', () => ({ dataDir, port: server?.port }));

    // Start with Windows so the shop server is always available in the morning.
    if (app.isPackaged && process.platform === 'win32' && !fs.existsSync(path.join(dataDir, '.autostart-set'))) {
      app.setLoginItemSettings({ openAtLogin: true, args: ['--hidden'] });
      fs.writeFileSync(path.join(dataDir, '.autostart-set'), '1');
    }

    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: 'ShopPOS', submenu: [
        { label: 'Open owner dashboard', click: openAdmin },
        { label: 'Open billing screen on this computer', click: openPos },
        { type: 'separator' },
        { label: 'Open data folder', click: () => void shell.openPath(dataDir) },
        { label: 'Open log folder', click: () => void shell.openPath(path.join(app.getPath('userData'), 'logs')) },
        { type: 'separator' },
        { label: 'Quit ShopPOS Server', click: () => void confirmQuit() },
      ] },
      { label: 'View', submenu: [{ role: 'reload' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'togglefullscreen' }] },
    ]));

    const img = fs.existsSync(iconPath('server')) ? nativeImage.createFromPath(iconPath('server')).resize({ width: 16, height: 16 }) : nativeImage.createEmpty();
    tray = new Tray(img);
    tray.setToolTip(`ShopPOS Server — running on port ${server.port}`);
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Open owner dashboard', click: openAdmin },
      { label: 'Open billing screen', click: openPos },
      { type: 'separator' },
      { label: 'Quit ShopPOS Server…', click: () => void confirmQuit() },
    ]));
    tray.on('click', openAdmin);

    if (!startHidden) openAdmin();
  });

  app.on('window-all-closed', () => {
    // Stay running in the tray.
  });

  app.on('before-quit', (e) => {
    if (!quitting && process.platform === 'darwin') return;
    quitting = true;
    if (server) {
      e.preventDefault();
      const s = server;
      server = null;
      s.close().catch((x) => log(`close error ${x}`)).finally(() => app.exit(0));
    }
  });

  process.on('uncaughtException', (e) => log(`uncaught: ${e?.stack ?? e}`));
}
