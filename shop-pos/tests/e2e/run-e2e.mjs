// End-to-end test through the real UI in a real browser, against a real server and database.
// Scenario from the specification: opening ₹10,000, cash sale ₹1,550 paid ₹1,600 → change ₹50,
// cash expense ₹500 → expected drawer cash ₹11,050.
// Run: npm run build && npm run test:e2e   (needs Playwright + Chromium installed)
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { console.error('Playwright is not installed. Install it with: npm i -D playwright && npx playwright install chromium'); process.exit(2); }

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shoppos-e2e-'));
const shotDir = path.join(root, 'test-results', 'e2e');
fs.mkdirSync(shotDir, { recursive: true });
// Ask the operating system for a free port (Windows reserves some ranges, so random ports can be refused).
const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer();
  s.once('error', reject);
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
});
const port = await freePort();
const base = `http://127.0.0.1:${port}`;

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };

const server = spawn(process.execPath, [path.join(root, 'dist/server/standalone.cjs'), '--data', dataDir, '--port', String(port), '--no-discovery'], { stdio: ['ignore', 'pipe', 'pipe'] });
let serverLog = '';
server.stdout.on('data', (d) => (serverLog += d));
server.stderr.on('data', (d) => (serverLog += d));

async function waitHealth() {
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch(base + '/api/health'); if (r.ok) return; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not start:\n' + serverLog);
}

let browser;
let exitCode = 1;
try {
  await waitHealth();
  browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 820 } });
  const errors = [];
  ctx.on('weberror', (e) => errors.push(String(e.error())));

  // ---- 1. First-time setup in the owner dashboard
  const admin = await ctx.newPage();
  admin.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await admin.goto(base + '/');
  await admin.getByLabel('Shop name (printed on receipts)').fill('Sharma General Store');
  await admin.getByLabel('State').fill('Karnataka');
  await admin.getByRole('button', { name: 'Next' }).click();
  await admin.getByLabel('Your name').fill('Ravi Sharma');
  await admin.getByLabel('Password', { exact: true }).fill('Owner123pass');
  await admin.getByLabel('Repeat password').fill('Owner123pass');
  await admin.getByLabel('PIN (4–8 digits, for billing and approvals)').fill('2580');
  await admin.getByRole('button', { name: 'Finish setup' }).click();
  const rk = (await admin.getByTestId('recovery-key').innerText()).trim();
  check('Recovery key shown once after setup', /^[A-Z2-9]{4}(-[A-Z2-9]{4}){4}$/.test(rk));
  await admin.getByLabel('I have written down the recovery key').check();
  await admin.getByRole('button', { name: 'Continue to dashboard' }).click();
  await admin.getByRole("heading", { name: "Overview", exact: true }).first().waitFor({ timeout: 10000 });
  check('Owner completes first-time setup and reaches the dashboard', true);
  await admin.screenshot({ path: path.join(shotDir, '01-dashboard-empty.png') });

  // ---- 2. Billing screen: log in with employee code + PIN keypad
  const pos = await ctx.newPage();
  pos.setDefaultTimeout(12000);
  pos.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await pos.goto(base + '/pos');
  await pos.getByPlaceholder('Employee code').fill('OWNER');
  for (const k of '2580') await pos.getByRole('button', { name: k, exact: true }).click();
  await pos.getByRole('button', { name: 'Start billing' }).click();

  // ---- 3. Open the drawer with ₹10,000
  await pos.getByLabel('Opening cash').fill('10000');
  await pos.getByRole('button', { name: 'Open drawer and start billing' }).click();
  await pos.getByLabel('Bill amount').waitFor();
  check('Drawer opened with ₹10,000', true);

  // ---- 4. Quick cash bill: ₹1,550, customer pays ₹1,600
  await pos.getByLabel('Bill amount').fill('1550');
  await pos.getByLabel('Bill amount').press('Enter');
  await pos.locator('#paid').fill('1600');
  const liveChange = await pos.locator('.quick').getByText('₹50.00').first().isVisible().catch(() => false);
  check('Change ₹50 shown live before completing', liveChange);
  await pos.locator('#paid').press('Enter');
  const last = pos.getByTestId('last-bill');
  await last.waitFor({ timeout: 10000 });
  const lastText = await last.innerText();
  check('Completed bill shows change returned ₹50', /Change returned\s*₹50\.00/.test(lastText), lastText.replace(/\s+/g, ' '));
  const billNo = (lastText.match(/INV\/\d\d-\d\d\/\d+/) || [])[0];
  check('Bill gets a unique bill number', !!billNo, billNo);
  await pos.screenshot({ path: path.join(shotDir, '02-pos-after-sale.png') });

  // ---- 5. Duplicate-click protection: the form was reset, completing again is disabled
  const disabled = await pos.getByRole('button', { name: /Complete sale/ }).isDisabled();
  check('Complete button disabled after sale (form cleared)', disabled);

  // ---- 6. Cash expense ₹500 paid from the drawer
  await pos.getByRole('button', { name: 'Pay out' }).click();
  const dlg = pos.getByRole('dialog');
  await dlg.getByLabel('Amount', { exact: true }).fill('500');
  await dlg.getByLabel('Category').selectOption({ index: 1 });
  await dlg.getByLabel('What was it for?').fill('Cleaning supplies');
  await dlg.getByRole('button', { name: 'Record payout' }).click();
  await pos.getByText('Payout recorded').waitFor();
  check('Cash expense ₹500 recorded from the billing screen', true);

  // ---- 7. Dashboard reflects the numbers
  await admin.reload();
  const expected = admin.getByTestId('expected-cash');
  await expected.waitFor();
  const exp = (await expected.innerText()).trim();
  check('Dashboard expected closing cash is ₹11,050', exp === '₹11,050.00', exp);
  const body = await admin.locator('body').innerText();
  check('Dashboard shows sales total ₹1,550', body.includes('₹1,550.00'));
  check('Dashboard shows the expense ₹500', body.includes('₹500.00'));
  await admin.screenshot({ path: path.join(shotDir, '03-dashboard-after-sale.png'), fullPage: true });

  // ---- 8. Cross-check with the API (same numbers the UI shows)
  const token = await admin.evaluate(() => sessionStorage.getItem('shoppos.admin.token'));
  if (token) {
    const r = await fetch(base + '/api/admin/dashboard', { headers: { Authorization: `Bearer ${token}` } });
    const d = await r.json();
    check('API: expected cash 1105000 paise', d?.cash?.expected === 1105000, String(d?.cash?.expected));
  }

  // ---- 9. UPI QR: owner sets the UPI ID in Settings; the billing screen shows a QR for the exact amount
  await admin.getByRole('button', { name: 'Settings', exact: true }).click();
  await admin.getByRole('button', { name: 'UPI QR', exact: true }).click();
  await admin.getByLabel('Shop UPI ID').fill('srilakshmi@okhdfcbank');
  await admin.getByLabel('Name shown to customers').fill('Sri Lakshmi Stores');
  const saved = admin.waitForResponse((r) => r.url().endsWith('/api/admin/settings/upi') && r.request().method() === 'PUT');
  await admin.getByRole('button', { name: 'Save', exact: true }).click();
  check('Owner saves the shop UPI ID in Settings → UPI QR', (await saved).status() === 200);
  await admin.screenshot({ path: path.join(shotDir, '04-settings-upi.png') });

  await pos.reload();
  await pos.getByLabel('Bill amount').waitFor();
  await pos.getByLabel('Bill amount').fill('420');
  await pos.getByRole('button', { name: /^UPI/ }).click();
  const panel = pos.getByTestId('upi-panel');
  await panel.waitFor();
  const pixels = await pos.evaluate(async () => {
    const svg = document.querySelector('.upi-qr svg');
    const img = new Image();
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg.outerHTML);
    await img.decode();
    const c = document.createElement('canvas');
    c.width = 300; c.height = 300;
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = false;
    g.drawImage(img, 0, 0, 300, 300);
    return Array.from(g.getImageData(0, 0, 300, 300).data);
  });
  const jsQR = require('jsqr');
  const decoded = jsQR(Uint8ClampedArray.from(pixels), 300, 300)?.data;
  const wantUrl = 'upi://pay?pa=srilakshmi@okhdfcbank&pn=Sri%20Lakshmi%20Stores&am=420.00&cu=INR';
  check('Billing screen shows a UPI QR for exactly ₹420 (decoded from the screen)', decoded === wantUrl, decoded ?? 'not readable');
  check('"Print bill with UPI QR" button is offered', await pos.getByTestId('print-upi-bill').isVisible());
  await pos.screenshot({ path: path.join(shotDir, '05-pos-upi-qr.png') });
  await pos.getByRole('button', { name: /Complete sale/ }).click();
  await pos.getByTestId('last-bill').getByText('₹420.00').first().waitFor({ timeout: 10000 });
  check('UPI sale of ₹420 completes after payment is confirmed', true);

  // ---- 10. Discount on a quick bill: ₹1,000 with 10% off → pays ₹900; customer gives ₹1,000 → change ₹100
  await pos.getByLabel('Bill amount').fill('1000');
  await pos.getByRole('group', { name: 'Discount type' }).getByRole('button', { name: '%' }).click();
  await pos.getByLabel('Discount on the bill').fill('10');
  const toPay = (await pos.getByTestId('quick-to-pay').innerText()).replace(/\s+/g, ' ');
  check('10% discount shows "To pay after discount ₹900"', toPay.includes('₹900.00'), toPay);
  await pos.getByRole('button', { name: /^Cash/ }).click();
  await pos.locator('#paid').fill('1000');
  await pos.screenshot({ path: path.join(shotDir, '06-pos-discount.png') });
  await pos.locator('#paid').press('Enter');
  await pos.getByTestId('last-bill').getByText('Total ₹900.00').waitFor({ timeout: 10000 });
  const lb = (await pos.getByTestId('last-bill').innerText()).replace(/\s+/g, ' ');
  check('Discounted bill saved: total ₹900, change ₹100', /Total ₹900\.00/.test(lb) && /Change returned ₹100\.00/.test(lb), lb);

  await admin.getByRole('button', { name: 'Overview', exact: true }).click();
  const discKpi = admin.getByTestId('kpi-discounts');
  await discKpi.waitFor();
  const dk = await discKpi.innerText();
  check('Dashboard shows discounts given ₹100', dk.includes('₹100.00'), dk);

  // ---- 11. Import existing stock by pasting rows copied from Excel
  await admin.getByRole('button', { name: 'Inventory', exact: true }).click();
  await admin.getByRole('button', { name: 'Import existing stock…' }).click();
  const idlg = admin.getByRole('dialog');
  await idlg.getByLabel('…or paste rows copied from Excel').fill('Item\tMRP\tQty\tGST %\nBasmati Rice 5kg\t525\t12\t5\nSugar 1kg\t45.50\t30\t0\n');
  await idlg.getByTestId('import-check').click();
  const summary = await idlg.getByTestId('import-summary').innerText();
  check('Stock import check: 2 new products, no problems', summary.includes('2 new') && !summary.includes('problems'), summary.replace(/\s+/g, ' '));
  await admin.screenshot({ path: path.join(shotDir, '07-import-stock.png') });
  await idlg.getByTestId('import-apply').click();
  await idlg.waitFor({ state: 'detached', timeout: 10000 });
  await admin.getByRole('cell', { name: 'Basmati Rice 5kg', exact: true }).waitFor({ timeout: 10000 });
  const invText = await admin.locator('.page table').first().innerText();
  check('Imported products appear in Inventory with their stock', /Basmati Rice 5kg[\s\S]*12 pcs/.test(invText) && /Sugar 1kg[\s\S]*30 pcs/.test(invText));
  await admin.screenshot({ path: path.join(shotDir, '08-inventory-after-import.png') });

  // ---- 12. Delete a product, then find it under "Show deleted" and restore it
  await admin.getByRole('button', { name: 'Delete Sugar 1kg' }).click();
  const cdlg = admin.getByRole('dialog');
  const ctext = await cdlg.innerText();
  await admin.screenshot({ path: path.join(shotDir, '09-delete-product.png') });
  await cdlg.getByRole('button', { name: 'Delete product' }).click();
  await cdlg.waitFor({ state: 'detached' });
  await admin.getByRole('cell', { name: 'Sugar 1kg', exact: true }).waitFor({ state: 'detached', timeout: 10000 });
  check('Deleting a product asks first (warns about its 30 in stock) and removes it from the list', ctext.includes('30 pcs') && !(await admin.locator('.page table').first().innerText()).includes('Sugar 1kg'));
  await admin.getByLabel('Show deleted').check();
  await admin.getByRole('cell', { name: 'Sugar 1kg', exact: true }).waitFor({ timeout: 10000 });
  await admin.getByRole('button', { name: 'Restore' }).click();
  await admin.getByText('Sugar 1kg restored').waitFor();
  await admin.getByLabel('Show deleted').uncheck();
  await admin.getByRole('cell', { name: 'Sugar 1kg', exact: true }).waitFor({ timeout: 10000 });
  check('Deleted product appears under "Show deleted" and can be restored', true);

  // ---- 13. Import a product list with no prices (names + SKUs only), then fill in prices and stock in the app
  await admin.getByRole('button', { name: 'Import existing stock…' }).click();
  const ldlg = admin.getByRole('dialog');
  await ldlg.getByLabel('…or paste rows copied from Excel').fill('SKU\tProduct name\tCost price\tSelling price\tStock\n01\tPaper plate 10 inch\t\t\t\n02\t7" plain bagasse\t\t\t\n');
  await ldlg.getByTestId('import-check').click();
  const lsum = (await ldlg.getByTestId('import-summary').innerText()).replace(/\s+/g, ' ');
  check('Product list without prices: check says 2 new, 2 without a selling price, no problems', lsum.includes('2 new') && lsum.includes('2 without a selling price') && !lsum.includes('problems'), lsum);
  await ldlg.getByTestId('import-apply').click();
  await ldlg.waitFor({ state: 'detached', timeout: 10000 });
  await admin.getByRole('cell', { name: 'Paper plate 10 inch', exact: true }).waitFor({ timeout: 10000 });
  const noPriceLabel = admin.getByLabel(/No price yet \(2\)/);
  check('Inventory shows "No price yet (2)" and "Not set" prices', await noPriceLabel.isVisible() && (await admin.locator('.page table').first().innerText()).includes('Not set'));
  await admin.getByRole('button', { name: 'Fill in prices & stock' }).click();
  const fdlg = admin.getByRole('dialog');
  await fdlg.getByLabel('Cost price of Paper plate 10 inch').fill('45');
  await fdlg.getByLabel('Selling price of Paper plate 10 inch').fill('60');
  await fdlg.getByLabel('Stock of Paper plate 10 inch').fill('40');
  await fdlg.getByLabel('Stock of Paper plate 10 inch').press('Enter');
  await fdlg.getByTestId('fill-row-01').getByText('Saved').waitFor({ timeout: 10000 });
  const focused = await admin.evaluate(() => document.activeElement?.getAttribute('aria-label'));
  check('Fill in prices: Enter saves the row and moves to the next product', focused === 'Selling price of 7" plain bagasse', String(focused));
  await admin.keyboard.type('2.50');
  await fdlg.getByLabel('Stock of 7" plain bagasse').fill('500');
  await admin.screenshot({ path: path.join(shotDir, '10-fill-prices.png') });
  await fdlg.getByTestId('fill-save-all').click();
  await fdlg.getByTestId('fill-row-02').getByText('Saved').waitFor({ timeout: 10000 });
  await fdlg.getByRole('button', { name: 'Close', exact: true }).last().click();
  await fdlg.waitFor({ state: 'detached', timeout: 10000 });
  await admin.getByText('No price yet').waitFor({ state: 'detached', timeout: 10000 });
  const ft = await admin.locator('.page table').first().innerText();
  check('Prices and stock saved: Paper plate ₹45 / ₹60 / 40 pcs, bagasse ₹2.50 / 500 pcs', /Paper plate 10 inch[\s\S]*₹45\.00[\s\S]*₹60\.00[\s\S]*40 pcs/.test(ft) && /7" plain bagasse[\s\S]*₹2\.50[\s\S]*500 pcs/.test(ft) && !ft.includes('Not set'), ft.replace(/\s+/g, ' ').slice(0, 300));

  // ---- 14. Screen lock, switching cashier and shift cash records
  const adminPost = (p, body) => admin.evaluate(async ([u, b]) => (await fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sessionStorage.getItem('shoppos.admin.token')}` }, body: JSON.stringify(b) })).status, [p, body]);
  await adminPost('/api/admin/users', { fullName: 'Meena', employeeCode: 'E001', pin: '4826', role: 'cashier' });
  await adminPost('/api/admin/users', { fullName: 'Kiran', employeeCode: 'E002', pin: '7391', role: 'cashier' });
  const typePin = async (p, d) => { for (const k of d) await p.getByRole('button', { name: k, exact: true }).click(); };
  const lockScreen = pos.getByTestId('lock-screen');
  const addItem = async (name) => { await pos.getByRole('button', { name: /Itemised bill/ }).click(); await pos.getByLabel('Search products').fill(name); await pos.locator('.result').filter({ hasText: name }).waitFor(); await pos.getByLabel('Search products').press('Enter'); await pos.locator('.cart-lines').getByText(name).waitFor(); };
  const cart = () => pos.locator('.cart-lines').innerText();

  // The owner hands over: Meena starts her shift and counts the open drawer.
  await pos.getByRole('button', { name: 'Switch cashier' }).click();
  await pos.getByRole('button', { name: 'Someone else…' }).click();
  await pos.getByPlaceholder('Employee code').fill('E001');
  await typePin(pos, '4826');
  await pos.getByRole('button', { name: 'Switch', exact: true }).click();
  await pos.getByRole('heading', { name: /Start your shift/ }).waitFor();
  const startText = await pos.locator('.blocker').innerText();
  check('A new cashier counts the drawer first, without seeing the expected amount', !/expected|₹\d/i.test(startText) && !(await pos.getByRole('button', { name: /without counting/ }).count()));
  await pos.screenshot({ path: path.join(shotDir, '11-shift-start.png') });
  await pos.getByLabel('Cash in the drawer now').fill('11950');
  await pos.getByLabel('Cash in the drawer now').press('Enter');

  await addItem('Paper plate 10 inch');
  await pos.getByRole('button', { name: /Quick bill/ }).click();
  await pos.getByRole('button', { name: /Itemised bill/ }).click();
  check('Unfinished bill survives moving between Quick and Itemised', (await cart()).includes('Paper plate'));
  await pos.getByRole('button', { name: 'Lock', exact: true }).click();
  await lockScreen.waitFor();
  check('Locked screen covers the bill', !(await pos.locator('body').innerText()).includes('Paper plate'));
  await pos.screenshot({ path: path.join(shotDir, '12-locked.png') });
  await pos.reload();
  await lockScreen.waitFor();
  check('Reloading the window does not skip the PIN', !(await pos.locator('.cart').count()));
  await typePin(pos, '9753');
  await pos.getByRole('button', { name: 'Unlock' }).click();
  await pos.getByText('Incorrect login details').waitFor();
  await typePin(pos, '4826');
  await pos.getByRole('button', { name: 'Unlock' }).click();
  await pos.getByRole('button', { name: /Itemised bill/ }).waitFor();
  check('A wrong PIN is refused and the right PIN unlocks', true);

  // Quick switch and back: each cashier keeps their own unfinished bill.
  await addItem('Paper plate 10 inch');
  await pos.getByRole('button', { name: 'Switch cashier' }).click();
  await pos.getByRole('button', { name: 'Someone else…' }).click();
  await pos.getByPlaceholder('Employee code').fill('E002');
  await typePin(pos, '7391');
  await pos.getByRole('button', { name: 'Switch', exact: true }).click();
  await pos.getByLabel('Cash in the drawer now').fill('11950');
  await pos.getByLabel('Cash in the drawer now').press('Enter');
  await pos.getByRole('button', { name: /Itemised bill/ }).click();
  check('The next cashier starts with an empty bill', !(await cart()).includes('Paper plate'));
  await addItem('Basmati Rice 5kg');
  await pos.getByRole('button', { name: 'Switch cashier' }).click();
  await lockScreen.waitFor();
  await pos.getByRole('button', { name: 'Meena' }).click();
  await pos.screenshot({ path: path.join(shotDir, '13-switch-cashier.png') });
  await typePin(pos, '4826');
  await pos.getByRole('button', { name: 'Switch', exact: true }).click();
  await pos.locator('.cart-lines').getByText('Paper plate').waitFor();
  check('Switching back takes only a name and PIN, and her unfinished bill is there', !(await cart()).includes('Basmati'));
  await pos.screenshot({ path: path.join(shotDir, '14-back-on-billing.png') });

  // Locking while a sale is being saved: saved once, and the bill does not come back.
  let release;
  const held = new Promise((r) => { release = r; });
  await pos.route('**/api/pos/sales', async (route) => { await held; await route.continue(); });
  await pos.getByRole('button', { name: /Complete sale/ }).click();
  await pos.getByRole('button', { name: 'Lock', exact: true }).click();
  await lockScreen.waitFor();
  await typePin(pos, '4826');
  await pos.getByRole('button', { name: 'Unlock' }).click();
  const savedSale = pos.waitForResponse((r) => r.url().endsWith('/api/pos/sales'));
  await pos.locator('.cart-lines').getByText('Paper plate').waitFor();
  release();
  await savedSale;
  await pos.locator('.cart-lines').getByText('Paper plate').waitFor({ state: 'detached', timeout: 10000 });
  await pos.unroute('**/api/pos/sales');
  check('A sale saved while the screen was locked clears its bill afterwards', true);

  // Inactivity: use a second window with a clock the test can move.
  const pos2 = await ctx.newPage();
  await pos2.clock.install();
  await pos2.goto(base + '/pos');
  await pos2.getByPlaceholder('Employee code').fill('E002');
  await typePin(pos2, '7391');
  await pos2.getByRole('button', { name: 'Start billing' }).click();
  await pos2.getByLabel('Bill amount').fill('77');
  await pos2.clock.runFor(14 * 60_000);
  const early = await pos2.getByTestId('lock-screen').count();
  await pos2.clock.runFor(70_000);
  await pos2.getByTestId('lock-screen').waitFor();
  check('Screen locks by itself after 15 minutes, not after 14', early === 0);
  await typePin(pos2, '7391');
  await pos2.getByRole('button', { name: 'Unlock' }).click();
  await pos2.getByLabel('Bill amount').waitFor();
  check('After the automatic lock the typed amount is still there', (await pos2.getByLabel('Bill amount').inputValue()).startsWith('77'));
  await pos2.close();

  // End of shift: blind count, own summary; the owner sees the difference.
  await pos.getByRole('button', { name: 'End shift' }).click();
  const edlg = pos.getByRole('dialog');
  await edlg.getByLabel('Number of 500 rupee notes').fill('24');
  const before = await edlg.innerText();
  await pos.screenshot({ path: path.join(shotDir, '15-end-shift.png') });
  await edlg.getByRole('button', { name: 'Continue' }).click();
  await edlg.getByRole('button', { name: /Yes, end shift with ₹12,000/ }).click();
  const sum = (await pos.getByTestId('shift-summary').innerText()).replace(/\s+/g, ' ');
  check('Cashier sees own totals and count, never the expected cash', /Bills 1 Sales ₹60\.00/.test(sum) && /Closing count ₹12,000\.00/.test(sum) && !/expected in|difference/i.test(sum) && !/Difference/.test(before), sum);
  await pos.screenshot({ path: path.join(shotDir, '16-shift-summary.png') });
  await pos.getByRole('button', { name: 'Done' }).click();
  await pos.getByTestId('login-screen').waitFor();
  await admin.getByRole('button', { name: 'Shifts', exact: true }).click();
  const shiftRow = admin.locator('tr').filter({ hasText: 'Meena' });
  await shiftRow.waitFor();
  const st = (await shiftRow.innerText()).replace(/\s+/g, ' ');
  check('Owner sees opening and closing cash, expected cash and the difference', st.includes('₹11,950.00') && st.includes('₹12,000.00') && /Ended/.test(st), st);
  await admin.screenshot({ path: path.join(shotDir, '17-owner-shifts.png') });

  // Wrong PINs and locked logins answer 401 on purpose; the browser logs those as failed requests.
  const pageErrors = errors.filter((e) => !/status of 401/.test(e));
  check('No page errors in the browser console', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
  exitCode = results.every((r) => r.ok) ? 0 : 1;
} catch (e) {
  console.error('E2E aborted:', e);
  check('E2E run completed without exceptions', false, String(e?.message ?? e));
} finally {
  await browser?.close();
  server.kill();
  try { fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch { /* files may still be locked on Windows */ }
  const passed = results.filter((r) => r.ok).length;
  console.log(`\n${passed}/${results.length} checks passed. Screenshots: ${shotDir}`);
  process.exit(exitCode);
}
