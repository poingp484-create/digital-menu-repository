# Security

How the POS and Inventory applications protect the business's data, what has been tested, and what remains the
operator's responsibility. To report a vulnerability, contact the business owner privately;
do not open a public issue.

## Principles

1. **The database is the security boundary.** The app hides what a user may not use, and its
   server code rejects it as well. Only the database checks are relied on: Row Level Security
   (RLS) on every table, and permission checks inside every function that changes stock,
   money or people.
2. **Least privilege by default.** Execute rights on database functions are revoked
   globally and granted one by one. A test (`tests/privileges.test.ts`) fails if any function
   becomes callable that is not on the documented list.
3. **Nothing is deleted.** No client role can `DELETE` from any table. Sales, payments, stock
   movements and the audit log cannot be updated either; corrections are new, audited records
   (cancellations, refunds, credit notes, expense voids).
4. **Secrets stay on the server.** Only the public URL and the anon key reach the browser.

## Tenant isolation

- Every business row carries `tenant_id`. The tenant is read from the signed-in user's record
  (`current_tenant_id()`), **never from request input**.
- RLS policies on every table compare `tenant_id` with the caller's tenant. Tests confirm that
  another business sees none of a tenant's rows: it cannot read invoices, sell their products
  or insert into their catalogue, and anonymous users get nothing.
- Expense receipts are in a **private** storage bucket. Files sit under the tenant's own
  folder, the policies check that folder, and the database rejects receipt paths outside it.
  Receipts open only through short-lived signed URLs.

## Roles and permissions

- 8 fixed roles. Each business can change role permissions, and grant or revoke individual
  permissions per person. The owner always has every permission. The default matrix is in
  [01-ARCHITECTURE.md](01-ARCHITECTURE.md#c-permission-matrix).
- **What a cashier cannot see**, enforced in the database:
  - business revenue, profit, reports and the dashboard;
  - purchase costs (kept in a separate `product_costs` table);
  - other employees' records, sales, shifts and expenses;
  - the audit log and settings;
  - the expected cash in their drawer before they have counted it (blind count).
- A cashier who opens a restricted address (for example `/reports`) gets "not found", so the
  page's existence is not confirmed.
- When an admin changes permissions, the change can be held for the owner's approval
  (setting). Nobody can approve their own request.
- Suspending an employee ends their access immediately. The database rejects every call from
  a suspended account, and their open pages redirect to sign-in.

## Authentication

- Supabase Auth with email and password. **Public sign-up is disabled.** The owner is created
  by a script, and everyone else by a manager or the owner from Employees.
- Password rule: 10–72 characters, letters and at least one digit. It is enforced by the app
  **and** by Supabase Auth's own settings, and tested.
- New employees and password resets get a **temporary password**, shown once. The database
  marks the account, and every page except My Profile sends the person to change it first.
  Only the person themselves can clear that mark, by setting their own password (re-checked
  against the current one).
- Failed sign-ins are limited to 8 per 10 minutes per address and account, and 20 per
  30 minutes per account from any address. Failed and successful sign-ins are logged with
  the browser type. Recent sign-ins are shown on My Profile.
- Sessions use Supabase's short-lived access tokens (1 hour) with refresh. Signing out also
  clears pages the device has cached for offline use.

## Transactions and money

- Prices, discounts and taxes are **recalculated in the database** from catalogue prices. A
  changed price in the browser has no effect (tested).
- Each sale runs in one database transaction, with row locks taken in a fixed order: no
  overselling, no deadlocks, no lost updates (tested with concurrent cashiers and in the
  load test).
- Idempotency keys (`client_txn_id`) make retries and offline re-sends safe. One user cannot
  replay another user's key.
- Invoice numbers are gapless per business and financial year. Issued invoices keep a
  snapshot of the seller's details, which cannot be edited.
- Above-threshold discounts, refunds, cancellations and cash differences need approval. Each
  approval is used once and is re-checked when it is carried out.

## Audit

- `audit_logs` is append-only. It records who did what, when, and the before/after values for
  sales, refunds, cancellations, approvals, shifts, cash movements, expenses, products,
  employees, permissions, settings and passwords.
- Even the service role cannot rewrite completed sales or the stock ledger. Database triggers
  block it (tested).

## Web application

- Security headers on every response:
  - `Content-Security-Policy`: scripts from the app only; connections only to the app and the
    Supabase project; `frame-ancestors 'none'`; `object-src 'none'`.
  - `Strict-Transport-Security`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`,
    `Referrer-Policy`, `Permissions-Policy`.
  - No `X-Powered-By`.
- The database validates every write itself (constraints, and checks inside each function),
  whatever the client sends. API routes also validate their input before calling it.
- Server-only modules (`import "server-only"`) hold the service-role client, so the build
  fails if browser code imports them. The production bundle has been scanned and contains
  neither the service-role key nor the JWT secret.
- The service worker never caches API responses or other origins. Offline bills are kept in
  the browser's IndexedDB for this site only.

## Inventory application

The Inventory app uses the same database, the same accounts and the same rules as the POS.
It adds no second copy of stock and no service of its own.

- **One source of stock.** Stock lives only in `inventory` and changes only through database
  functions that write an `inventory_movements` row in the same transaction. Movements can
  never be updated or deleted, not even with the service role (tested). Corrections are new,
  reversing movements.
- **Costs are a separate permission.** Purchase costs, movement unit costs and damaged-stock
  values sit in separate tables (`product_costs`, `inventory_movement_costs`,
  `damaged_goods_costs`) readable only with *view purchase costs*. Stock value, valuation and
  revenue need *inventory valuation* or financial permissions. A stock operator, cashier or
  receiving clerk gets quantities only; their pages and exports carry no money figures (tested
  in the database and in the browser).
- **Purchasing is restricted.** Purchase orders, receipt values, supplier payments and
  supplier returns need *manage purchases*; prices on an order need *view costs* too. A
  receiving clerk receives against an order through functions that never return costs.
  Receiving without an order needs both.
- **Approvals.** Adjustments, damage reports, count differences, supplier returns and cost
  changes above the business's limits wait for an approver. The owner is never held; anyone
  without *approve* always is. Nobody approves their own request, and each request is applied
  exactly once.
- **Files.** Damage photos (`damage-photos`: JPEG, PNG or WebP, up to 5 MB) and supplier
  invoices (`purchase-invoices`: PDF or image, up to 10 MB) are private buckets with the size and
  type enforced by storage. Files must sit under the tenant's folder, and the database refuses
  paths outside it. They open only through short-lived signed URLs.
- **Restricted pages and exports.** Pages a role cannot use answer "not found". Report
  exports check the same permission as the report and answer 403 (tested for valuation and
  movements as a stock operator). Imports re-check permissions **per column**: costs, opening
  stock and supplier links are refused without the matching permission.
- **Live updates respect RLS.** The realtime connection is authorised with the signed-in
  user's token, so it delivers only rows the user may read. A refused subscription shows
  "Not live" instead of pretending to be live.
- **Idempotency.** Goods receipts and returns carry a client transaction id, and offline count
  entries a device entry id. A retried request is applied once (tested).

## Known limits and operator responsibilities

| Item | Detail |
|---|---|
| Rate limits are per server instance | On serverless hosting each instance counts separately. Supabase Auth's own limits still apply. For stronger protection, add an edge rate limit (e.g. Vercel Firewall) on `/login`. |
| `script-src 'unsafe-inline'` | Needed for Next.js inline bootstrap scripts without a per-request nonce. All other sources are restricted. |
| Offline data on the device | Queued offline bills and stock-count entries sit in the browser until they sync. Use device screen locks, and do not bill offline on shared personal devices. |
| Service-role key | Lives only in the hosting provider's encrypted settings. Rotate it if exposure is suspected (see [Deployment](04-DEPLOYMENT.md#rotating-keys)). |
| Multi-factor sign-in | Not enabled. Recommended for owner and admin accounts in a later phase. |
| Backups | Supabase Pro daily backups. Test a restore before relying on it. |
| GST compliance | Calculations follow the configured rates. Compliance must be confirmed by an accountant. |

## How security is tested

- `tests/security.test.ts`, 21 tests: tenant isolation, cashier visibility, direct-write
  blocking, suspension, password resets, temporary passwords, Auth password policy and audit
  coverage.
- `tests/privileges.test.ts`, 6 tests:
  - only documented functions are callable;
  - anonymous users can call nothing;
  - RLS is enabled on every table;
  - no direct writes or deletes;
  - every `SECURITY DEFINER` function pins `search_path`.
- `tests/inventory_*.test.ts`, 48 tests, including tenant isolation for suppliers, orders and
  receipts; cost and revenue hiding by permission; receiving without costs; append-only
  movements and cost history; and per-column import permissions.
- Browser tests (`tests/e2e`): restricted pages return 404 for a cashier and a stock
  operator, restricted exports return 403, the sign-in lockout works, both apps send the
  security headers, and the offline cache is cleared on sign-out.

Results: [TEST-REPORT.md](TEST-REPORT.md).
