# Test report: POS and Inventory applications

**Date:** 2026-12-09 · **Scope:** Application 1 (POS, Billing & Business Management),
Application 2 (Inventory & Stock Management) and the shared database · **Result: all
automated tests pass.**

All results below come from actual runs, made in one session after a clean `db reset` and a
fresh production build of both apps. Nothing was skipped, disabled or marked as
expected-to-fail.

## Environment

| Item | Value |
|---|---|
| Database | Supabase local stack (CLI 2.122.1), PostgreSQL 17.11, all 14 migrations applied |
| Apps | Next.js 15.5 production builds (`next build` + `next start`): POS on :3000, Inventory on :3001, Node.js 22 |
| Browser | Chromium via Playwright 1.63 (headless) |
| Machine | Linux container, 4 vCPU, 15 GB RAM. Database, app and tests all on one machine. |

## Summary

| Layer | Command | Result |
|---|---|---|
| GST and money maths (`packages/shared`) | `npm run test:shared` | **16 / 16 passed** |
| App unit tests (`apps/pos`) | `npm run test --workspace apps/pos` | **29 / 29 passed** |
| TypeScript | `npm run typecheck --workspace apps/pos` | **no errors** |
| ESLint (next/core-web-vitals, typescript) | `npm run lint --workspace apps/pos` | **no errors, no warnings** |
| Inventory app unit tests (`apps/inventory`) | `npm run test --workspace apps/inventory` | **10 / 10 passed** |
| TypeScript and ESLint (`apps/inventory`) | `typecheck`, `lint` | **no errors, no warnings** |
| Database, security and concurrency (both apps) | `npm run test:db` | **122 / 122 passed** (74 POS + 48 inventory) |
| Browser end-to-end, POS | `npm run test:e2e` | **75 / 75 checks passed** (17 s) |
| Browser end-to-end, Inventory with POS | `npm run e2e:inventory --workspace tests` | **57 / 57 checks passed** (11 s), 5 runs in a row after the last fix |
| Load (opt-in) | `npm run load --workspace tests` | **passed**: figures below |

## Database tests: POS (74)

| File | Tests | What is proven |
|---|---|---|
| `billing.test.ts` | 19 | See below. |
| `security.test.ts` | 21 | See below. |
| `reversals.test.ts` | 10 | See below. |
| `offline_parity.test.ts` | 9 | See below. |
| `cash_reports.test.ts` | 7 | See below. |
| `privileges.test.ts` | 6 | See below. |
| `gst_report.test.ts` | 2 | GST report split by rate, HSN and B2B, net of credit notes; refused to cashiers and for an invalid period. |

**`billing.test.ts`**
- A sale deducts stock and writes one ledger movement per item.
- Prices come from the database, not the client.
- Split payments must add up exactly.
- Services sell without stock; fractional quantities are only allowed for weighed products.
- A failed sale leaves no trace: no sale, no stock change, no invoice number used.
- Insufficient stock is caught, including when the same product is on two lines.
- Archived products cannot be sold.
- Idempotency: 5 simultaneous submissions of one bill produce exactly 1 sale.
- Five cashiers at once: no lost updates, and the ledger chain is unbroken.
- **Five cashiers racing for the last unit: exactly one wins.**
- Carts sharing products in opposite order do not deadlock.
- Invoice numbering is per business and per financial year.
- Issued invoices keep their seller details, and that snapshot cannot be edited.

**`security.test.ts`**
- Tenant isolation: reads, sales, invoice documents and inserts across businesses, and
  anonymous access.
- A cashier cannot see other people's sales, costs, financials, reports, employees, the audit
  log or settings.
- Nobody can write stock, sales or ledgers directly, not even the owner. Even the service role
  cannot rewrite completed sales or the ledger.
- Password-reset authorisation rules, and temporary passwords forcing a change.
- Permission overrides, and the owner's approval of admin permission changes.
- Suspension ends access immediately.
- One open shift per employee.
- Every sale is in the audit log.
- Supabase Auth rejects weak passwords.

**`reversals.test.ts`**
- Cancellation through approval reverses stock exactly once; a rejection changes nothing.
- Refund without return leaves stock as it was. A sellable return restocks only the accepted
  quantity. A damaged return goes to damaged stock.
- Refunds can never exceed what was sold, across several refunds.
- Partial refunds add up exactly to the bill total, round-off included.
- A cashier's refund is re-validated when approved.
- A partly refunded bill cannot be cancelled.
- A discount approval can be used once only.

**`offline_parity.test.ts`**
- An offline sale keeps the device's sale time and its shift.
- A duplicate sync is idempotent.
- An old-price sale is kept and raises an alert.
- A sale synced after its shift closed is recorded and flagged.
- A rejected sale is kept for review, never dropped; a confirmed sale cannot be marked rejected.
- Implausible device clocks are not trusted.
- **The database tax calculation equals the shared TypeScript calculation on 300 random bills.**

**`cash_reports.test.ts`**
- The specification's cash example: 10,000 + 15,000 − 2,000 = expected 23,000; counted 22,500
  gives −500.
- Cash refunds, withdrawals and deposits are included in expected cash.
- Cashiers cannot withdraw.
- Expense category limits, edit history, and voids instead of deletes.
- Receipt paths are confined to the business's own folder.
- The summary report matches the ledger.

**`privileges.test.ts`**
- Only the documented functions are callable.
- Anonymous users can call nothing.
- RLS is on every table.
- No direct writes or deletes.
- Every `SECURITY DEFINER` function pins `search_path`.

## POS app unit tests (29)

| File | Tests | Covers |
|---|---|---|
| `lib/invoice.test.ts` | 15 | Amount in words (Indian numbering: lakh, crore; rupees and paise), HSN/rate tax summary sums exactly |
| `lib/offline/sync.test.ts` | 10 | Offline queue: network failure or unknown outcome queues durably (never lost), retry and backoff, removal only after confirmation, replayed confirmation is success, rejections kept for a person, only the signed-in user's bills sync |
| `lib/passwords.test.ts` | 2 | Password policy; 5,000 generated temporary passwords all meet it |
| `lib/export.test.ts` | 2 | CSV quoting with numbers kept numeric; formula-like text neutralised (spreadsheet injection). XLSX output is checked in the browser tests. |

## Browser end-to-end: POS (75 checks)

Each run creates a new business through the database and drives a real Chromium against the
production build. Any JavaScript error, failed request (other than designed refusals) or
Content-Security-Policy violation fails the suite.

- **billing (18):**
  - Security headers are sent.
  - Billing is blocked until a shift is open.
  - Barcode and tap billing, with the correct total (₹680.00) and change.
  - First invoice number.
  - Invoice PDF, A4 print and amount in words.
  - Stock decreases (40 → 39).
  - An offline sale is queued and confirmed exactly once after reconnecting.
  - **The 9th wrong sign-in is locked out.**
- **operations (44):**
  - Employee creation and the forced password change.
  - The cashier's navigation is limited, and `/reports`, `/employees` and `/products` return 404.
  - Blind cash count; expected cash ₹1,080 and the −₹425 difference.
  - Cashier expense with a receipt; the cashier sees only their own bills.
  - Partial refund and the approval flow.
  - CSV and XLSX exports.
  - Overview figures and chart, including the table view.
  - Summary report as PDF, Excel and CSV; GST report with HSN.
  - Activity log, alerts, counters and the role matrix.
  - An old invoice keeps its seller name.
  - A suspended cashier is signed out.
- **offline (13):**
  - The service worker caches billing and the receipt shell.
  - Billing works after a reload while offline.
  - Provisional receipt and the offline page.
  - Queue in IndexedDB, drained on reconnect: **exactly one** new sale on the server.
  - Cached pages are removed on sign-out.

Screenshots of every step are written to `tests/e2e/artifacts/` (not committed).

## Database tests: Inventory (48)

All run against the real shared database, through the same functions and RLS as the apps,
with separate users per role.

| File | Tests | What is proven |
|---|---|---|
| `inventory_stock.test.ts` | 18 | **POS integration:** each sale deducts exactly once (100 − 2 − 1 − 4 = 93) and a replayed sale deducts nothing; a product created in Inventory is sellable in the POS; an adjustment is what the POS sells against; a stock change reaches a signed-in client through Realtime. **Adjustments:** an operator's change waits for approval and is applied once; a rejected one changes nothing; approval limits; no stock below zero, no zero changes or missing reasons; movements can never be edited or deleted. **Damage:** sellable → damaged, lost leaves stock, disposal; an operator's report waits for approval and shows them no value; customer returns held for inspection, then released. **Counts:** 50/50, 30→28, 15→17 with a sale *during* the count (the sale is not a loss); a product in an open count cannot be adjusted or counted twice; partial counts; offline replays are duplicates and a second counter's different number is a conflict; rejected differences; a cashier cannot count. |
| `inventory_purchasing.test.ts` | 17 | Placing an order never changes stock; only drafts are editable; cancelling needs a reason; duplicate lines, negative costs and fractional whole-unit quantities refused. Partial delivery with rejections adds only accepted units and keeps the order open; a fully rejected delivery adds nothing and can be closed; an order with no delivery can only be cancelled; replayed receipts add stock once; first receipt sets the average cost; receiving without an order needs purchase permission; supplier payments up to the receipt total. A receiving clerk receives without seeing or changing costs; a cashier can do neither. Supplier returns (owner immediate; manager's waits, rejection changes nothing). Cost changes need approval and keep an unchangeable history. Another business sees none of the suppliers, orders or receipts. |
| `inventory_analytics.test.ts` | 13 | Overview shows real stock with purchase value separate from potential selling value, and hides every money figure without valuation permission; periods over a year refused. Product analytics with assumptions, no projection from too little history; revenue net of returned units on the same basis as units sold; revenue hidden without financial permission. Valuation at weighted average cost now and as at an earlier moment. Low-stock, overdue-delivery and unusual-sales alerts raised once and resolved. Supplier summary (purchases, payments, credits, owed). Bulk import: preview with row errors and nothing created; commit with new categories, costs and opening stock; per-column permissions. |

## Inventory app unit tests (10)

| File | Tests | Covers |
|---|---|---|
| `lib/count-queue.test.ts` | 3 | Offline count queue: recorded, duplicate and conflict answers clear entries, unanswered ones stay; a refused entry is never dropped; latest quantity per product |
| `lib/import-parse.test.ts` | 3 | CSV parsing (quotes, CRLF, BOM), header mapping, unknown/missing columns, own template accepted |
| `lib/passwords.test.ts` | 2 | Password policy and temporary passwords |
| `lib/export.test.ts` | 2 | CSV quoting and spreadsheet-injection neutralising |

## Browser end-to-end: Inventory with the POS (57 checks)

One run creates a new business and drives **both** production builds in Chromium. The
database is checked directly after each step, so a screen that only *looks* right fails.

- Security headers; signed-out visitors are redirected to sign-in.
- **Overview with real numbers:** 318 units, ₹26,200.00 at cost, one low-stock product.
- **Live POS integration:** with a product page open in Inventory, 2 units are sold in the POS
  UI. The Inventory page changes 40 → 38 **without a reload**; the database shows one
  deduction; the movement history shows the sale.
- **Purchasing:** supplier (invalid GSTIN refused); purchase order of ₹7,014.00 incl. GST;
  stock **unchanged** after placing it. Partial receipt: 6 barcode scans count 6; 2 of 12 oil
  rejected with a reason; supplier invoice attached. Stock rises by **accepted units only**
  (rice 38 → 44, oil 3 → 13); order partially received; receipt ₹4,620.00; payment ₹2,000
  recorded as partial; average cost ₹517.27.
- **Stock count offline:** an entry typed while offline stays on the device, is sent once
  on reconnect, and a reload does not duplicate it; a difference needs an explanation; the
  count completes with 1 corrected (50 → 47) and 1 matched.
- **Damage with a photo:** 1.5 kg of sugar moves to damaged; the photo is stored under the
  business's folder and shown on the report.
- **Stock operator:** forced password change; limited navigation; `/valuation` and
  `/purchases` return 404; valuation and movement exports return 403; no cost figures on the
  stock page; their adjustment waits for approval and the owner's approval applies it once
  (44 → 43, ledger entry).
- **Exports:** stock (PDF), movements (Excel), valuation (CSV), purchases (Excel), counts
  (PDF) verified by file signature; an impossible date range returns 400.
- **Import:** a file with errors lists them by row and column, blocks the import and saves
  nothing; a corrected file imports with opening stock; **the POS finds the new product in
  billing search.**
- **Low stock → purchase order:** selected rows open a pre-filled order.
- No unexpected JavaScript errors or failed requests for either user.

## Load test

Many cashiers bill at once with 3-line bills drawn from the same 4 products. Each bill
competes for the same stock rows, which is the worst case for locking. Latency is measured
from the client, through the Supabase REST API, to the committed sale.

| Concurrent cashiers | Bills | Errors | Throughput | p50 | p95 | p99 | max |
|---|---|---|---|---|---|---|---|
| 20 | 500 | 0 | 177 bills/s | 88 ms | 240 ms | 341 ms | 473 ms |
| 50 | 1,000 | 0 | 179 bills/s | 186 ms | 645 ms | 983 ms | 1,656 ms |

Every run checked: all invoice numbers unique, and stock reduced by exactly the quantity sold.
A busy shop counter makes roughly one bill per minute, so these figures leave a very large
margin. They are from a single local machine; production latency will add the network
round trip to the Supabase region.

## Defects found and fixed during testing (Inventory phase)

| Defect | Fix | Regression test |
|---|---|---|
| **Live updates never arrived in either app's browser.** The realtime socket joined without the user's token, so RLS hid every row; the indicator still said "Live" | Both apps authorise the socket with the session before subscribing; a refused subscription shows "Not live" | e2e live POS sale (40 → 38 without reload) |
| Fast barcode scans on goods receipt lost counts (6 scans → 4) and could add a product twice | Scans work on the latest lines, not a stale copy | e2e "six scans count six" |
| A scanner typing the next code during a product lookup had that code erased (seen as 6 scans → 5, intermittently) | The scan box is cleared before the lookup, not after; known codes are remembered | e2e scans typed through the keyboard like a scanner, 5 consecutive passing runs |
| The count page could turn into the browser's offline error page when the connection dropped just after an entry was saved: a page refresh started offline becomes a full page load | No refresh is started while offline; one refresh runs when the connection returns | e2e offline count, 5 consecutive passing runs |
| A purchase order could get the same product twice from a double scan | Second add of the same product ignored | — (same pattern as above) |
| A fully rejected delivery left the order impossible to close or cancel | Closing allowed once any delivery was recorded | `inventory_purchasing.test.ts` |
| Product revenue counted returned units, unlike units sold | Revenue net of returned units, assumption stated | `inventory_analytics.test.ts` |
| An export with an impossible custom date range was ignored instead of refused | Returns 400 | e2e exports |

## Defects found and fixed during testing (POS phase)

| Defect | Fix | Regression test |
|---|---|---|
| About 1 in 9 temporary passwords had no digit, so they broke the password rule | Generators redraw until the policy is met | `passwords.test.ts` |
| Supabase Auth accepted 6-character passwords if the app was bypassed | Auth configured to 10+ characters, letters and digits | `security.test.ts` |
| Failed sign-ins limited only per address and account, so rotating IPs allowed more guesses | Added a per-account limit | e2e lockout check |
| No Content-Security-Policy | CSP added | e2e header check, CSP violations fail the suite |
| Reprinting an old invoice used the *current* business details | Seller snapshot stored on each sale | `billing.test.ts` |
| F9 ignored when pressed right after scanning | Key handler reads current state | e2e billing |
| Offline receipt and offline page blank without network | Service worker caches their scripts | e2e offline |
| Signing out left billing pages cached on the device | Cache cleared on sign-out | e2e offline |

## Not covered by automated tests

- **Hosted deployment** (Supabase cloud + Vercel): not yet done; see
  [04-DEPLOYMENT.md](04-DEPLOYMENT.md) step 6 for the manual checks.
- **Camera scanning** in the Inventory app (needs a real camera; the browser's barcode
  detector is not available in headless Chromium). Keyboard-type scanning is tested.
- **Inventory load:** concurrency of stock changes is covered by the POS load test and the
  database's row locks; there is no separate load test of receipts and counts.
- **Physical hardware:** barcode scanners (tested as keyboard input, which is how USB
  scanners behave) and thermal printers (the print layout is tested, the device is not).
- Browsers other than Chromium, and small phone screens. The layout is responsive, but not
  automatically tested at phone sizes.
- GST outcomes against a chartered accountant's review.
