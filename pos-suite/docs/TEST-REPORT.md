# Test report: POS application

**Date:** 2026-12-09 · **Scope:** Application 1 (POS, Billing & Business Management) and
the shared database · **Result: all automated tests pass.**

All results below come from actual runs, made in one session after a restart of the database
and app. Nothing was skipped, disabled or marked as expected-to-fail.

## Environment

| Item | Value |
|---|---|
| Database | Supabase local stack (CLI 2.122.1), PostgreSQL 17.11, all 10 migrations applied |
| App | Next.js 15.5 production build (`next build` + `next start`), Node.js 22 |
| Browser | Chromium via Playwright 1.63 (headless) |
| Machine | Linux container, 4 vCPU, 15 GB RAM. Database, app and tests all on one machine. |

## Summary

| Layer | Command | Result |
|---|---|---|
| GST and money maths (`packages/shared`) | `npm run test:shared` | **16 / 16 passed** |
| App unit tests (`apps/pos`) | `npm run test --workspace apps/pos` | **29 / 29 passed** |
| TypeScript | `npm run typecheck --workspace apps/pos` | **no errors** |
| ESLint (next/core-web-vitals, typescript) | `npm run lint --workspace apps/pos` | **no errors, no warnings** |
| Database, security and concurrency | `npm run test:db` | **74 / 74 passed** |
| Browser end-to-end | `npm run test:e2e` | **75 / 75 checks passed** (17 s) |
| Load (opt-in) | `npm run load --workspace tests` | **passed**: figures below |

## Database tests (74)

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

## App unit tests (29)

| File | Tests | Covers |
|---|---|---|
| `lib/invoice.test.ts` | 15 | Amount in words (Indian numbering: lakh, crore; rupees and paise), HSN/rate tax summary sums exactly |
| `lib/offline/sync.test.ts` | 10 | Offline queue: network failure or unknown outcome queues durably (never lost), retry and backoff, removal only after confirmation, replayed confirmation is success, rejections kept for a person, only the signed-in user's bills sync |
| `lib/passwords.test.ts` | 2 | Password policy; 5,000 generated temporary passwords all meet it |
| `lib/export.test.ts` | 2 | CSV quoting with numbers kept numeric; formula-like text neutralised (spreadsheet injection). XLSX output is checked in the browser tests. |

## Browser end-to-end (75 checks)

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

## Defects found and fixed during testing (this phase)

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
- **Physical hardware:** barcode scanners (tested as keyboard input, which is how USB
  scanners behave) and thermal printers (the print layout is tested, the device is not).
- Browsers other than Chromium, and small phone screens. The layout is responsive, but not
  automatically tested at phone sizes.
- GST outcomes against a chartered accountant's review.
