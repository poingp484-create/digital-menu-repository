// Smoke test of the real Electron apps (server app and terminal app).
// Linux: xvfb-run -a node tests/e2e/electron-smoke.mjs   Windows: node tests/e2e/electron-smoke.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron } = require('playwright');
const electronPath = require('electron');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shoppos-electron-'));
// Ask the operating system for a free port (Windows reserves some ranges, so random ports can be refused).
const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer();
  s.once('error', reject);
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
});
const port = await freePort();
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const shots = path.join(root, 'test-results', 'electron');
fs.mkdirSync(shots, { recursive: true });

let serverApp, termApp;
try {
  // ---------------- Server & Admin app
  serverApp = await _electron.launch({
    executablePath: electronPath,
    args: [path.join(root, 'dist/electron/main-server.cjs'), '--no-sandbox', `--user-data-dir=${path.join(tmp, 'server-profile')}`],
    env: { ...process.env, SHOPPOS_DATA_DIR: path.join(tmp, 'server-data'), SHOPPOS_PORT: String(port) },
  });
  const admin = await serverApp.firstWindow();
  await admin.waitForLoadState('domcontentloaded');
  check('Server app opens the owner dashboard window', admin.url().startsWith('app://local/admin.html'), admin.url());
  const hasBridge = await admin.evaluate(() => !!window.shoppos && window.shoppos.appKind === 'server' && typeof window.shoppos.printers.list === 'function');
  check('Desktop bridge (printers, Bluetooth, serial) is available to the page', hasBridge);
  const noNode = await admin.evaluate(() => typeof window.require === 'undefined' && typeof window.process === 'undefined');
  check('Pages have no Node.js access (sandboxed)', noNode);
  await admin.getByLabel('Shop name (printed on receipts)').fill('Electron Test Store');
  await admin.getByRole('button', { name: 'Next' }).click();
  await admin.getByLabel('Your name').fill('Test Owner');
  await admin.getByLabel('Password', { exact: true }).fill('Owner123pass');
  await admin.getByLabel('Repeat password').fill('Owner123pass');
  await admin.getByLabel('PIN (4–8 digits, for billing and approvals)').fill('2580');
  await admin.getByRole('button', { name: 'Finish setup' }).click();
  const rk = (await admin.getByTestId('recovery-key').innerText()).trim();
  check('Recovery key shown once after setup', /^[A-Z2-9]{4}(-[A-Z2-9]{4}){4}$/.test(rk));
  await admin.getByLabel('I have written down the recovery key').check();
  await admin.getByRole('button', { name: 'Continue to dashboard' }).click();
  await admin.getByRole('heading', { name: 'Overview', exact: true }).waitFor({ timeout: 15000 });
  check('Setup through app:// protocol and API proxy works', true);
  await admin.screenshot({ path: path.join(shots, 'server-dashboard.png') });
  const printers = await admin.evaluate(() => window.shoppos.printers.list());
  check('Windows/OS printer list can be read', Array.isArray(printers), `${printers.length} printer(s) on this machine`);
  const apis = await admin.evaluate(() => ({ bt: !!navigator.bluetooth, serial: !!navigator.serial, secure: window.isSecureContext }));
  check('Web Bluetooth and Web Serial are available in the secure app page', apis.bt && apis.serial && apis.secure, JSON.stringify(apis));
  const bad = await admin.evaluate(() => window.shoppos.printers.printHtml('No Such Printer', '<p>x</p>', 80, 100));
  check('Printing to a missing printer reports failure (no fake success)', bad.ok === false, bad.error ?? '');
  // The Owner Dashboard and Billing windows hand the printer over to each other through a BroadcastChannel.
  const posWinP = serverApp.waitForEvent('window');
  await admin.evaluate(() => window.shoppos.server.openPos());
  const posWin = await posWinP;
  await posWin.waitForLoadState('domcontentloaded');
  await admin.evaluate(() => { window.__bc = new BroadcastChannel('shoppos-printer-test'); window.__bc.onmessage = (e) => window.__bc.postMessage('pong:' + e.data); });
  const pong = await posWin.evaluate(() => new Promise((res) => {
    const c = new BroadcastChannel('shoppos-printer-test');
    c.onmessage = (e) => res(e.data);
    c.postMessage('ping');
    setTimeout(() => res('no answer'), 5000);
  }));
  check('Billing and Owner Dashboard windows can talk to each other (printer hand-over)', pong === 'pong:ping', String(pong));
  await posWin.close();
  // Re-acquiring the saved COM-port printer without a click. Both requests start from a timer 6 s later, after any
  // user activation from the test tool has expired: a plain request must be refused (proves there is no activation),
  // while the desktop app's serial:acquire must reach the port chooser (runs as a user action). The port name does
  // not exist, so it must be refused as "not found" (never another port, no chooser shown).
  await admin.evaluate(() => {
    window.__t = {};
    setTimeout(() => {
      navigator.serial.requestPort().then(() => { window.__t.plain = 'opened'; }, (e) => { window.__t.plain = `${e.name}: ${e.message}`; });
      window.shoppos.serial.acquire('ShopPOS-test-no-such-port').then((r) => { window.__t.acq = r; });
    }, 6000);
  });
  await new Promise((r) => setTimeout(r, 9000));
  const acqT = await admin.evaluate(() => window.__t);
  check('Without a click, a page cannot ask for a COM port (control)', /SecurityError|gesture/i.test(acqT.plain ?? ''), acqT.plain ?? 'no answer');
  check('Saved COM printer is re-acquired without a click, by name only (missing port refused, no chooser)',
    acqT.acq && acqT.acq.ok === false && /NotFoundError/.test(acqT.acq.error ?? '') && !/gesture|SecurityError/i.test(acqT.acq.error ?? ''), JSON.stringify(acqT.acq ?? null));
  const dbFile = path.join(tmp, 'server-data', 'shoppos.db');
  check('Database stored in the app data folder (not temp of the app)', fs.existsSync(dbFile), dbFile);
  const health = await (await fetch(`http://127.0.0.1:${port}/api/health`)).json();
  check('Server answers on the LAN port for other computers', health.app === 'ShopPOS' && health.setupRequired === false);

  // Pairing code for a terminal
  const token = await admin.evaluate(() => sessionStorage.getItem('shoppos.admin.token'));
  const regs = await (await fetch(`http://127.0.0.1:${port}/api/admin/registers`, { headers: { Authorization: `Bearer ${token}` } })).json();
  const pc = await (await fetch(`http://127.0.0.1:${port}/api/admin/devices/pairing-code`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ registerId: regs[0].id }) })).json();
  check('Owner can create a pairing code', /^\d{6}$/.test(pc.code ?? ''), pc.error ?? '');

  // ---------------- Terminal app
  termApp = await _electron.launch({
    executablePath: electronPath,
    args: [path.join(root, 'dist/electron/main-terminal.cjs'), '--no-sandbox', `--user-data-dir=${path.join(tmp, 'terminal-profile')}`],
    env: { ...process.env },
  });
  const term = await termApp.firstWindow();
  await term.waitForLoadState('domcontentloaded');
  check('Terminal app shows the connect-to-server screen when not paired', term.url().endsWith('terminal-setup.html'), term.url());
  // The server app answers discovery broadcasts; whether broadcast reaches it depends on the network.
  const found = await term.evaluate(() => window.shoppos.terminal.discover());
  console.log(`INFO  Discovery found ${found.length} server(s) (broadcast may be blocked in containers)`);
  const pair = await term.evaluate(([url, code]) => window.shoppos.terminal.pair(url, code, 'Test counter PC'), [`http://127.0.0.1:${port}`, pc.code]);
  check('Terminal pairs with the server using the code', pair.ok === true, pair.error ?? '');
  await term.evaluate(() => window.shoppos.terminal.openPos());
  await term.waitForURL(/pos\.html/, { timeout: 10000 });
  await term.getByPlaceholder('Employee code').waitFor({ timeout: 10000 });
  check('Terminal opens the billing login after pairing', true);
  await term.getByPlaceholder('Employee code').fill('OWNER');
  for (const k of '2580') await term.getByRole('button', { name: k, exact: true }).click();
  await term.getByRole('button', { name: 'Start billing' }).click();
  await term.getByLabel('Opening cash').fill('2000');
  await term.getByRole('button', { name: 'Open drawer and start billing' }).click();
  await term.getByLabel('Bill amount').fill('250');
  await term.getByRole('button', { name: 'UPI' }).click();
  await term.getByRole('button', { name: /Complete sale/ }).click();
  const last = term.getByTestId('last-bill');
  await last.waitFor({ timeout: 10000 });
  const t = await last.innerText();
  check('Terminal records a UPI sale on the server', /₹250\.00/.test(t), t.replace(/\s+/g, ' '));
  await term.screenshot({ path: path.join(shots, 'terminal-pos.png') });
  const cfg = JSON.parse(fs.readFileSync(path.join(tmp, 'terminal-profile', 'terminal.json'), 'utf8'));
  check('Terminal saved its server address', cfg.serverUrl === `http://127.0.0.1:${port}`);
} catch (e) {
  console.error(e);
  check('Electron smoke test completed', false, String(e?.message ?? e));
} finally {
  await termApp?.close().catch(() => {});
  // The server app keeps running in the tray when its window closes; close() ends the process.
  await serverApp?.close().catch(() => {});
  try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch { /* files may still be locked on Windows */ }
  const ok = results.filter(Boolean).length;
  console.log(`\n${ok}/${results.length} checks passed.`);
  process.exit(results.every(Boolean) ? 0 : 1);
}
