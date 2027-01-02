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
  ctx.setDefaultTimeout(15000);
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

  // ---- 14. Sell on credit to a new, named customer from the billing screen
  const money = async (loc) => (await loc.innerText()).trim();
  await pos.getByLabel('Bill amount').fill('800');
  await pos.getByRole('button', { name: /^Credit\s*Alt/ }).click();
  await pos.getByRole('button', { name: '+ New customer' }).click();
  await pos.getByRole('dialog').getByLabel('Customer name').fill('Ramesh Kumar');
  await pos.getByRole('dialog').getByLabel('Phone (optional)').fill('9876543210');
  await pos.getByRole('dialog').getByRole('button', { name: 'Add customer' }).click();
  await pos.getByTestId('creditor-picked').waitFor();
  await pos.screenshot({ path: path.join(shotDir, '11-pos-credit.png') });
  await pos.getByRole('button', { name: /Complete sale/ }).click();
  await pos.getByTestId('last-bill').getByText('Ramesh Kumar: ₹800.00 on credit').waitFor({ timeout: 10000 });
  check('Credit bill of ₹800 saved for a customer named at the counter', true);

  // ---- 15. ₹500 bill: ₹200 cash now, ₹300 on credit
  await pos.getByLabel('Bill amount').fill('500');
  await pos.getByRole('button', { name: 'Split…' }).click();
  const sdlg = pos.getByRole('dialog');
  await sdlg.getByRole('combobox').first().selectOption('on_credit');
  await sdlg.getByRole('textbox').nth(0).fill('300');
  await sdlg.getByRole('textbox').nth(1).fill('200');
  const blocked = await sdlg.getByRole('button', { name: 'Complete sale' }).isDisabled();
  await sdlg.getByRole('button', { name: /Ramesh Kumar/ }).click();
  await pos.screenshot({ path: path.join(shotDir, '12-pos-split-credit.png') });
  await sdlg.getByRole('button', { name: 'Complete sale' }).click();
  await pos.getByTestId('last-bill').getByText('₹300.00 on credit').waitFor({ timeout: 10000 });
  check('Split bill: part cash, rest on credit, only after choosing the customer', blocked);

  // ---- 16. Customer pays ₹600 at the counter; the oldest bill is settled first
  await pos.locator('.pos-top').getByRole('button', { name: 'Credit' }).click();
  await pos.getByRole('dialog').getByRole('button', { name: /Ramesh Kumar/ }).click();
  await pos.getByTestId('creditor-pending').waitFor();
  const owed = await money(pos.getByTestId('creditor-pending'));
  await pos.screenshot({ path: path.join(shotDir, '13-pos-credit-bills.png') });
  await pos.getByRole('button', { name: 'Receive payment' }).click();
  await pos.getByLabel('Amount received').fill('600');
  await pos.getByRole('button', { name: 'Record payment' }).click();
  await pos.getByText('still owes ₹500.00').waitFor({ timeout: 10000 });
  check('Payment of ₹600 taken at the counter: pending goes from ₹1,100 to ₹500', owed === '₹1,100.00', owed);
  await pos.getByRole('button', { name: 'Close', exact: true }).first().click();

  // ---- 17. Owner: creditor list, the customer's bills, one bill opened
  await admin.getByRole('button', { name: 'Creditors', exact: true }).click();
  await admin.getByRole('cell', { name: 'Ramesh Kumar' }).waitFor();
  const ctotal = await money(admin.getByTestId('credit-total'));
  await admin.screenshot({ path: path.join(shotDir, '14-creditors.png') });
  await admin.getByRole('cell', { name: 'Ramesh Kumar' }).click();
  await admin.getByText('Credit bills').waitFor();
  const cbills = (await admin.locator('.page table').first().innerText()).replace(/\s+/g, ' ');
  await admin.screenshot({ path: path.join(shotDir, '15-creditor-bills.png') });
  check('Creditors page: total pending ₹500, both bills with their own pending amount', ctotal === '₹500.00' && /₹300\.00.*₹300\.00/.test(cbills) && /₹800\.00.*₹600\.00 ₹200\.00/.test(cbills), cbills);
  await admin.locator('.page table').first().locator('tbody tr').first().click();
  await admin.getByRole('dialog').getByText('Still pending').waitFor({ timeout: 10000 });
  check('A creditor\'s bill opens with its items, payments and pending amount', true);
  await admin.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).first().click();

  // ---- 18. Assistant: add a product by typing, undo, change a price, check SKU codes
  await admin.getByRole('button', { name: 'Inventory', exact: true }).click();
  await admin.getByRole('button', { name: 'Ask Jarvis' }).click();
  const replies = admin.getByTestId('assistant-reply');
  const say = async (t) => {
    const n = await replies.count();
    await admin.getByLabel('Message to the assistant').fill(t);
    await admin.getByLabel('Message to the assistant').press('Enter');
    await admin.waitForFunction((k) => document.querySelectorAll('[data-testid=assistant-reply]').length > k && !document.querySelector('.asst-f button').textContent.includes('…'), n, { timeout: 10000 });
    return replies.last().innerText();
  };
  const added = await say('add a new product Blue Pen price 10 cost 6 stock 100');
  await admin.locator('.page table').getByText('Blue Pen').waitFor({ timeout: 10000 });
  await admin.screenshot({ path: path.join(shotDir, '16-assistant-add.png') });
  check('Assistant adds a product by itself and the Inventory page shows it at once', added.includes('Added Blue Pen'), added.replace(/\s+/g, ' '));
  await say('change price of blue pen to 12');
  const beforeYes = await admin.locator('.page table').innerText();
  const done = await say('yes');
  check('Assistant changes a price only after "yes"', !beforeYes.includes('₹12.00') && done.includes('now ₹12.00'), done.replace(/\s+/g, ' '));
  const sku = await say('go through the SKU codes and list all of them chronologically');
  await admin.screenshot({ path: path.join(shotDir, '17-assistant-sku.png') });
  check('Assistant lists the SKU codes in order with the problems it found', /SKU\s+Product\s+Check/i.test(sku) && sku.includes('Next free code'), sku.replace(/\s+/g, ' ').slice(0, 200));
  const who = await say('who owes me money?');
  check('Assistant knows who owes money', who.includes('₹500.00') && who.includes('Ramesh Kumar'));
  await admin.screenshot({ path: path.join(shotDir, '18-assistant-credit.png') });
  await admin.getByRole('button', { name: 'Close assistant' }).click();

  // ---- 18b. Itemised billing with several bills open at once
  await pos.reload();
  await pos.getByRole('button', { name: /Itemised bill/ }).click();
  const tabs = pos.getByRole('tab');
  const tabText = async (i) => (await tabs.nth(i).innerText()).replace(/\s+/g, ' ');
  const total = pos.getByTestId('itemized-total');
  const scan = async (code) => { await pos.getByLabel('Search products').fill(code); await pos.locator('.result').first().click(); };
  await scan('Paper plate');
  await scan('Paper plate');
  await pos.getByLabel('Discount on the bill').fill('20');
  await pos.locator('#paid').fill('150');
  await pos.keyboard.press('F6');
  await pos.getByText('Search or scan to add items').waitFor();
  await pos.keyboard.press('F6');
  check('New bill opens an empty tab, and only one empty tab', (await tabs.count()) === 2 && /^Bill 1 1 item/.test(await tabText(0)), `${await tabText(0)} | ${await tabText(1)}`);
  await scan('Basmati');
  const second = await money(total);
  await pos.screenshot({ path: path.join(shotDir, '20-bill-tabs.png') });
  await pos.locator('#paid').fill('600');
  await pos.getByRole('button', { name: 'Complete sale' }).click();
  await pos.getByTestId('last-bill').getByText('₹75.00').waitFor({ timeout: 10000 });
  check('Second customer is billed while the first bill waits; change stays visible', second === '₹525.00' && (await tabs.count()) === 2, second);

  // The waiting bill survives the Quick bill tab and locking the screen, and follows a price change.
  await pos.getByRole('button', { name: /Quick bill/ }).click();
  const badge = await pos.getByRole('button', { name: /Itemised bill/ }).innerText();
  await pos.getByRole('button', { name: 'Lock', exact: true }).click();
  const tk = await admin.evaluate(() => sessionStorage.getItem('shoppos.admin.token'));
  const hdr = { Authorization: `Bearer ${tk}`, 'Content-Type': 'application/json' };
  const plate = (await (await fetch(base + '/api/admin/products?q=Paper%20plate', { headers: hdr })).json())[0];
  await fetch(`${base}/api/admin/products/${plate.id}`, { method: 'PUT', headers: hdr, body: JSON.stringify({ sku: plate.sku, name: plate.name, sellingPrice: 7000, purchasePrice: plate.purchase_price }) });
  await pos.getByPlaceholder('Employee code').fill('OWNER');
  for (const k of '2580') await pos.getByRole('button', { name: k, exact: true }).click();
  await pos.getByRole('button', { name: 'Start billing' }).click();
  await pos.getByRole('button', { name: /Itemised bill/ }).click();
  await tabs.nth(0).click();
  await pos.waitForFunction(() => document.querySelector('[data-testid=itemized-total]').textContent === '₹120.00', null, { timeout: 10000 });
  const kept = [await pos.getByLabel('Quantity').inputValue(), await pos.getByLabel('Discount on the bill').inputValue(), await pos.locator('#paid').inputValue()].join(' ');
  check('Waiting bill is kept through Quick bill and Lock, with quantity, discount and cash; new price taken over', badge.includes('1 open') && kept === '2 20 150', `${badge.replace(/\s+/g, ' ')} / ${kept}`);

  // Closing asks first when there are items; completing works for the bill that waited.
  await pos.getByRole('button', { name: 'Close Bill 1' }).click();
  await pos.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  const still = await money(total);
  await pos.getByRole('button', { name: 'Complete sale' }).click();
  await pos.getByTestId('last-bill').getByText('₹30.00').waitFor({ timeout: 10000 });
  check('Closing a bill with items asks first; the waiting bill then completes with the right change', still === '₹120.00' && (await tabs.count()) === 1, String(await tabs.count()));
  await scan('Basmati');
  await pos.getByRole('button', { name: /^Close Bill/ }).click();
  await pos.getByRole('dialog').getByRole('button', { name: 'Close bill' }).click();
  await pos.getByText('Search or scan to add items').waitFor();
  check('A closed bill is gone', (await tabs.count()) === 1);

  // ---- 19. Top bar of the billing screen stays usable on small monitors
  const squeezed = [];
  for (const width of [1024, 1280, 1366]) {
    await pos.setViewportSize({ width, height: 760 });
    const bad = await pos.evaluate(() => {
      const bar = document.querySelector('.pos-top');
      // The longest case: a Bluetooth printer with a long name.
      const pill = bar.querySelector('button.pill');
      pill.lastChild.textContent = ' BlueTooth Printer MPT-II 58 (58 mm): Connected';
      const items = [...bar.children].filter((e) => !e.classList.contains('spacer')).map((e) => ({ t: e.textContent, r: e.getBoundingClientRect(), e }));
      return items.filter((x, i) => x.r.right > innerWidth || x.r.height > 40 || (i && x.r.left < items[i - 1].r.right) || (x.e.matches('.tbtn, .meta') && x.e.scrollWidth > x.e.clientWidth + 1)).map((x) => x.t);
    });
    if (bad.length || (await pos.evaluate(() => document.querySelector('.pos-top').scrollWidth > innerWidth))) squeezed.push(`${width}: ${bad.join(', ')}`);
    await pos.screenshot({ path: path.join(shotDir, `19-pos-${width}.png`) });
  }
  check('Top bar fits at 1024, 1280 and 1366 pixels', squeezed.length === 0, squeezed.join(' | '));

  check('No page errors in the browser console', errors.length === 0, errors.slice(0, 3).join(' | '));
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
