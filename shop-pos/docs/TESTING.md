# ShopPOS — Testing report

All results below come from real test runs against the real server and a real SQLite database. No figures are mocked.
Hardware that was not available is listed in [HARDWARE-TEST-CHECKLIST.md](HARDWARE-TEST-CHECKLIST.md).

## How to run
```
npm ci
npm run typecheck      # TypeScript, strict mode
npm test               # unit + API tests (vitest)
npm run build
npm run test:e2e       # real browser: setup → billing → dashboard
npm run test:electron  # real desktop apps (on Linux: xvfb-run -a npm run test:electron)
```
The GitHub Actions workflow **ShopPOS Windows build** runs all of these on Windows (windows‑latest) and then builds the installers.

## 1. Unit and API tests — 244 tests (`tests/unit`, `tests/api`)
Each API test starts a real server on a free port with an empty database in a temporary folder and talks to it over HTTP.

| Area | What is proved |
|---|---|
| Money & GST | Rupee parsing to paise, Indian number formatting, inclusive/exclusive GST, CGST+SGST split, IGST, discounts, round‑off, fractional quantities, financial‑year label. |
| Payments | ₹1,550 paid ₹1,600 → ₹50 change; split UPI + cash; short payments and card over‑payment refused. |
| Specification cash example | Opening ₹10,000 + cash sale ₹1,550 (paid ₹1,600, change ₹50) − cash expense ₹500 = **expected ₹11,050**. UPI/card never change expected cash; split counts only cash; withdrawals, deposits, approved cash refunds; blind close records the discrepancy. |
| Concurrency & duplicates | **100 simultaneous bills** from several terminals → 100 unique, gap‑free bill numbers, none lost. Same request key twice → the same bill, not two. |
| Immutability | UPDATE/DELETE of sales, payments, cash and stock movements and audit log fail even directly in the database; tampering is detected by the integrity check. |
| Permissions | Every admin endpoint refuses a cashier token; no/forged tokens refused; cashier bootstrap contains no shop totals; cashier can't open other employees' bills, override prices, exceed the discount limit or reprint without permission. |
| Authentication | scrypt hashes only; weak PINs refused; lockout after 5 wrong PINs; cashier can never get a dashboard session; idle sessions expire; disabling an employee ends sessions; setup only once and only on the server computer; owner recovery key works only locally, is single‑use and hashed. |
| Refunds | Approval required; on‑the‑spot approval with owner PIN; cash refunds leave the right drawer. |
| Inventory | Barcode lookup, stock deducted by sales, adjustments and purchases with immutable history. |
| Devices | Unpaired computers refused; one‑time pairing code; a remote terminal bills and the sale appears on the server. |
| Data | Data survives server restart; automatic startup backup; backup → more sales → restore → undo restore; non‑database file refused; only owner can restore; path traversal refused. |
| Reports | All 12 report types as JSON, CSV, Excel and PDF; Excel archives verified part‑by‑part (CRC‑32); CSV formula injection neutralised; grouping by week/month/year. |
| Receipts | Every line fits 58 mm/80 mm; the TOTAL line is never cut short at any amount; DUPLICATE marker; ESC/POS bytes start with init, are ASCII only, end with cut; drawer kick; HTML for driver printers. |
| Discounts | Bill discount in ₹ or %: ₹1,550 − ₹50 → pays ₹1,500 with change on ₹1,500; spread over items in proportion with GST recalculated on the reduced value (GST‑registered shop); server total equals the screen's; refused without permission, above the owner's limit, or ≥ the bill; payment must match the discounted total. **Tally:** money collected (all payments) = bill totals; dashboard "discounts given" = sum of discounts. |
| Stock import | Excel (.xlsx, including files with shared strings and the ShopPOS template), CSV (quotes, commas, semicolons) and rows pasted from Excel (tabs, title rows); familiar headings (Item, MRP, Qty, GST %…); per‑row problems explained; check saves nothing; any problem blocks the import; new products get opening stock and auto SKU; existing products: add or replace stock, with stock history and audit log; cashier refused. |
| Product list over several sheets | Excel file with Page 1–3, an empty sheet and a notes sheet: every product sheet read, sheet and row shown, notes sheet skipped and listed; "SKU code" and "Stock amount" headings understood; same name with own SKUs kept as separate products (own prices, cost and stock), billing search lists them by price; same name without SKUs still refused. |
| Product list without prices | A list of SKU + name only (with empty price/stock columns, `7"` and `–` in names) imports: products created with SKU kept ("01"), price 0, stock 0; importing it again changes nothing; such a product **cannot be billed** (refused by the server); cashier cannot fill in prices; **Fill in prices & stock** saves cost, selling price and stock separately, first stock as opening stock and later as an adjustment, with audit log; refuses price 0, negative stock, an empty request and deleted products; once priced the product bills normally and stock goes down. |
| Deleting products | Cashier refused; deleted product leaves Inventory, POS search, barcode scan, new bills, purchases, edits and the stock report; the old bill, stock history and integrity check are unchanged; stock‑movement report still names it; SKU and barcode reusable; restore refused with a clear message while they are reused, then brings it back with SKU, barcode and stock; audit log. **Upgrade:** a database from the previous version gets the new columns on start, after an automatic pre‑migration backup, with all data kept. |
| Bluetooth / COM printer connection | With a simulated printer that, like a real Bluetooth printer, accepts only one connection: a test print in the Owner Dashboard window followed by a bill in the separate Billing window prints both (this failed before the fix with "Failed to open serial port", the error seen in the shop); back‑to‑back bills reuse the connection; the printer **stays connected** (10 minutes later still connected, one connection — this fails on the previous version, which let go after a few seconds); the windows hand it over on request in well under a second; Billing connects on start and reconnects by itself after the printer drops the link; after handing it to the Dashboard, Billing does not grab it back by itself but gets it for the next bill; a printer that refuses the first tries still prints; a printer held by a phone gives a clear message and prints on Retry once free. **Reconnecting without a click** (computer with several COM ports; a page may only ask for a port during a click): after a restart and after the printer was released or fell asleep, the next bill reconnects by itself through the desktop app, by the saved port name only; a missing printer gives a clear message and nothing goes to another port. These tests fail on the previous code with "Must be handling a user gesture" (why Connect had to be pressed again and again). |
| UPI QR | Standard `upi://pay` link with the exact amount; invalid UPI IDs refused. The QR **image sent to the printer** (ESC/POS raster, 58 mm and 80 mm) is rebuilt from the bytes and **decoded with a QR reader (jsQR)** back to the exact link, with squares of at least 1 mm (8 dots). The QR image is never wider than a 58 mm printer can print (384 dots) and the printer centres it: a bill made with the printer **set to 80 mm but loaded with 58 mm paper** still prints the whole QR, which decodes (this failed before: the right side was cut off). The link is kept short (no repeated shop name, `@` not escaped, name at most 30 characters) so the code has fewer, bigger squares. Bill before payment: says PAYMENT DUE, no bill number, no "paid" lines, fits the paper. Server: QR bill refused until the UPI ID is set; only the owner can set it (administrator and cashier refused); QR bill saves **no** sale and is audit‑logged; its total equals the sale recorded afterwards; same discount rules as a sale; can be switched off. |
| Customer credit | Credit bill needs a customer and the permission; nothing received and drawer unchanged; part cash + part credit; oldest bill settled first or one chosen; cash payments raise expected cash, UPI does not; same request twice recorded once; over‑payment refused; cancelling a payment; refunds lower the debt or return only what was paid; reports keep credit apart from collected money. |
| Assistant | Adding products from many wordings, asking for missing details, Undo; every other change waits for confirmation; name clashes, ambiguous names, spelling mistakes; SKU check, correction and swap (all or nothing); credit payments; odd input changes nothing; cashiers refused. |
| Upgrade | A version 2 database and one that had the withdrawn version 3 both upgrade to version 4, then bill, give credit and take a payment. |

Results:
- Linux (Node 22): **244 passed, 0 failed** (after customer credit and the assistant).
- Earlier, before UPI QR, Linux **97 passed**.
- **Windows** (GitHub Actions `windows-latest`, run 49523593038): **97 passed, 0 failed**. (The very first Windows run
  failed 12 export tests only because they used the Linux `unzip` tool; they now verify Excel files with a built‑in checker.)

Extra manual check: exported `.xlsx` files were opened with *openpyxl* and `.pdf` files with *pypdf* (strict mode) — both read correctly.

## 2. Browser end‑to‑end test — `tests/e2e/run-e2e.mjs` (Chromium)
Drives the real screens like a person: first‑time setup → recovery key → billing login with the PIN keypad → open drawer
₹10,000 → quick bill ₹1,550, customer paid ₹1,600 → **change ₹50 shown** → payout ₹500 → owner dashboard shows
**expected closing cash ₹11,050**, sales ₹1,550 and expense ₹500 → API cross‑check → owner sets the UPI ID in
Settings → UPI QR → billing screen shows a UPI QR for ₹420, **read back from the screen with a QR decoder** → UPI sale
completes → quick bill ₹1,000 with 10% discount → pays ₹900, change ₹100 → dashboard shows ₹100 discount →
Inventory → import 2 products by pasting rows → they appear with their stock → delete a product (warning shows its stock) → find it under Show deleted → restore →
import a product list with no prices → "No price yet (2)" and "Not set" shown → **Fill in prices & stock**: Enter saves a
row and moves to the next product, Save all saves the rest → Inventory shows the prices and stock → credit bill for a new customer,
split cash + credit, payment of ₹600, Creditors page and one bill opened → assistant adds a product, changes a price after
"yes", lists SKU codes, says who owes → several itemised bills open at once, kept through
Quick bill and Lock → top bar fits at 1024/1280/1366 px → no browser console errors.
Result: all 43 checks passed on Linux. Screenshots are saved to `test-results/e2e/`.

## 3. Desktop app smoke test — `tests/e2e/electron-smoke.mjs` (Electron)
Starts the real **ShopPOS Server** and **ShopPOS Terminal** apps:
- dashboard loads through the secure `app://` page; pages have no Node.js access;
- Web Bluetooth and Web Serial are available to the page (needed for printers);
- the OS printer list can be read; printing to a non‑existent printer reports a failure (no fake success);
- the database is created in the app data folder; the server answers on the LAN port;
- a pairing code is created; the Terminal app discovers the server by UDP broadcast, pairs, opens the billing screen and records a UPI sale.

Also: a page cannot ask for a COM port without a click (control), but the desktop app's click‑free reconnect reaches the port list and picks only the saved name (a missing one is refused).
The Billing and Owner Dashboard windows exchange messages through a BroadcastChannel (used for the printer hand‑over).
Result: all 19 checks passed on Linux (Xvfb) and on **Windows**. The packaged Linux build of ShopPOS Server was also started
and answered `/api/health`. The same Windows run built both NSIS installers (`ShopPOS-Server-Setup-1.0.0.exe`,
`ShopPOS-Terminal-Setup-1.0.0.exe`); they were **built** there but have not yet been installed and clicked through by a person.

## 4. What was not tested
See [HARDWARE-TEST-CHECKLIST.md](HARDWARE-TEST-CHECKLIST.md): printing and scanning a UPI QR on a real thermal printer
and paying it with a real UPI app, physical Bluetooth/USB/driver printers, cash drawer,
barcode scanner, installing the `.exe` on a real Windows PC (installer UI, firewall rule, auto‑start, uninstall), and a
multi‑computer network in a shop.
