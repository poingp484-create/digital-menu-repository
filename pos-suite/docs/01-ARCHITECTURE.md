# POS Suite — Architecture and Plan (Phase 1)

This document answers section 26 ("How to begin") of the POS specification, items A–J.
The shared database contract that the Inventory application must also use is in
[`02-SHARED-CONTRACT.md`](./02-SHARED-CONTRACT.md).

## Project inspection (what was found)

- The git repository (`digital-menu-repository`) contained only an unrelated static
  storefront ("SOLEMN", plain HTML/CSS/JS, no backend). Nothing in it is reused and
  nothing in it is changed.
- No existing Supabase project, schema, auth model, POS or inventory code existed.
  The shared contract therefore had to be designed from scratch here, **once**, and
  both applications build on it.
- Everything for this ecosystem lives in `pos-suite/`:

```
pos-suite/
  supabase/            ONE Supabase project: config + all migrations (shared by both apps)
    migrations/        numbered SQL migrations; the only place the schema is defined
    tests/             database tests (pgTAP-style plain SQL + Node concurrency tests)
  packages/shared/     TypeScript shared by both apps: money, GST maths, types, permissions
  apps/pos/            Application 1 — POS, Billing & Business Management (Next.js)
  apps/inventory/      Application 2 — Inventory & Stock Management (Next.js, built later)
  docs/                architecture, contract, manuals, test report, checklists
```

## (A) Application architecture

```
 Tablets / phones / laptops (cashiers)        Owner's computer
        │  PWA (Next.js, React)                     │
        ▼                                           ▼
 ┌──────────────────────┐                 ┌──────────────────────┐
 │  apps/pos (Vercel)   │                 │ apps/inventory       │
 │  Server Components,  │                 │ (Vercel, later)      │
 │  Server Actions,     │                 │                      │
 │  Route Handlers      │                 │                      │
 └─────────┬────────────┘                 └─────────┬────────────┘
           │ user JWT (anon key + session cookie)   │
           ▼                                        ▼
 ┌──────────────────────────────────────────────────────────────┐
 │ ONE Supabase project                                         │
 │  Auth (GoTrue) · PostgREST · Realtime · Storage              │
 │  PostgreSQL = single source of truth                         │
 │   - RLS on every table (tenant isolation + permissions)      │
 │   - SECURITY DEFINER functions for every stock/financial     │
 │     write (pos_create_sale, refunds, cancellations, shifts…) │
 │   - append-only ledgers: inventory_movements, audit_logs     │
 └──────────────────────────────────────────────────────────────┘
```

Key principles:

1. **The database enforces the rules.** Stock quantities, sales, payments, refunds,
   cash reconciliations and audit logs cannot be written directly by any client
   (`INSERT/UPDATE/DELETE` revoked, no RLS write policy). They change only through
   `SECURITY DEFINER` functions that check the caller's tenant and permissions
   and run in a single transaction.
2. **Server-authoritative maths.** The client computes a live preview of totals with
   the same algorithm (`packages/shared/src/tax.ts`), but the bill that is stored is
   recomputed inside `pos_create_sale` from prices in the database. A tampered client
   cannot change a price.
3. **Requests run as the user.** Next.js server code uses the user's session (anon
   key + cookie), so RLS applies. The service-role key is used only in server-only
   modules for two things: creating/suspending Auth accounts and logging failed
   logins. It is never bundled into browser code (`import "server-only"`).
4. **Multi-tenant from day one.** Every business row carries `tenant_id`; a user
   belongs to exactly one tenant; `current_tenant_id()` is derived from the JWT, never
   from request input.

## (B) Database schema

Full column-level definition: `02-SHARED-CONTRACT.md`. Summary of tables:

| Area | Tables |
| --- | --- |
| Tenancy | `tenants`, `business_profiles`, `tenant_settings`, `locations`, `registers` |
| Identity & access | `users`, `permissions`, `role_permissions`, `user_permission_overrides` |
| Catalogue | `product_categories`, `products`, `product_costs` (cost kept apart so RLS can hide it) |
| Stock | `inventory` (one row per location × product), `inventory_movements` (append-only ledger) |
| Selling | `payment_methods`, `sales`, `sale_items`, `payments`, `document_sequences` |
| Reversals | `cancellations`, `refunds`, `refund_items` |
| Cash | `shifts`, `cash_movements`, `cash_reconciliations` |
| Expenses | `expense_categories`, `expenses`, `expense_revisions` |
| Control | `approval_requests`, `approval_actions`, `audit_logs`, `alerts`, `offline_sync_rejections` |
| Inventory app (reserved, created by Application 2) | `suppliers`, `product_suppliers`, `purchase_orders`, `purchase_order_items`, `goods_receipts`, `goods_receipt_items`, `stock_counts`, `stock_count_items`, `stock_adjustments`, `damaged_goods` |

All keys are UUIDs, money is `numeric(14,2)`, quantities `numeric(14,3)`, costs
`numeric(14,4)`, timestamps `timestamptz` set by the database.

## (C) Permission matrix

Roles are fixed (`owner`, `admin`, `manager`, `supervisor`, `accountant`, `cashier`,
`inventory_manager`, `stock_operator`); each tenant can change which permissions a role
has (`role_permissions`) and grant/revoke individual permissions per user
(`user_permission_overrides`). The `owner` always has every permission.

Default matrix (✔ = granted by default):

| Permission | owner | admin | manager | supervisor | accountant | cashier | inventory_manager | stock_operator |
|---|---|---|---|---|---|---|---|---|
| `sales.create` | ✔ | ✔ | ✔ | ✔ | | ✔ | | |
| `sales.view_own` | ✔ | ✔ | ✔ | ✔ | | ✔ | | |
| `sales.view_all` | ✔ | ✔ | ✔ | ✔ | ✔ | | | |
| `sales.export` | ✔ | ✔ | ✔ | | ✔ | | | |
| `sales.discount_override` | ✔ | ✔ | ✔ | | | | | |
| `sales.cancel_request` | ✔ | ✔ | ✔ | ✔ | | ✔ | | |
| `refunds.request` | ✔ | ✔ | ✔ | ✔ | | ✔ | | |
| `approvals.decide` | ✔ | ✔ | ✔ | | | | | |
| `dashboard.view_financials` | ✔ | ✔ | ✔ | | ✔ | | | |
| `reports.financial` | ✔ | ✔ | ✔ | | ✔ | | | |
| `reports.inventory` | ✔ | ✔ | ✔ | | ✔ | | ✔ | |
| `products.view` | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |
| `products.manage` | ✔ | ✔ | ✔ | | | | ✔ | |
| `products.view_cost` | ✔ | ✔ | | | ✔ | | ✔ | |
| `inventory.view` | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |
| `inventory.view_movements` | ✔ | ✔ | ✔ | | ✔ | | ✔ | |
| `inventory.receive` | ✔ | ✔ | | | | | ✔ | |
| `inventory.adjust_request` | ✔ | ✔ | ✔ | | | | ✔ | ✔ |
| `inventory.count` | ✔ | ✔ | | | | | ✔ | ✔ |
| `inventory.damage_report` | ✔ | ✔ | ✔ | | | | ✔ | ✔ |
| `inventory.valuation` | ✔ | ✔ | | | ✔ | | | |
| `purchases.manage` | ✔ | ✔ | | | | | ✔ | |
| `suppliers.manage` | ✔ | ✔ | | | | | ✔ | |
| `shifts.own` | ✔ | ✔ | ✔ | ✔ | | ✔ | | |
| `shifts.view_all` | ✔ | ✔ | ✔ | ✔ | ✔ | | | |
| `cash.manage` | ✔ | ✔ | ✔ | | | | | |
| `expenses.create` | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | | |
| `expenses.manage` | ✔ | ✔ | | | ✔ | | | |
| `employees.manage` | ✔ | ✔ | | | | | | |
| `audit.view` | ✔ | ✔ | | | | | | |
| `alerts.view` | ✔ | ✔ | ✔ | ✔ | ✔ | | ✔ | |
| `settings.manage` | ✔ | ✔ | | | | | | |

Every permission is checked in three places: navigation (hide), server action/route
(reject), and the database (RLS policy or function check). Only the database check
is relied on for security; the other two are for usability.

## (D) POS ↔ Inventory integration design

- One `products` table. Inventory creates/edits products; POS reads them (and an admin
  can also edit them from the POS Products page). `sku` and `barcode` are unique per
  tenant, so there can never be duplicate catalogue records.
- One `inventory` row per (location, product): `qty_on_hand`, `qty_reserved`,
  `qty_damaged`, `qty_pending_inspection`, and generated `qty_available =
  qty_on_hand − qty_reserved`.
- Every change to those numbers writes a row in `inventory_movements` (append-only,
  previous/resulting quantity, reference to the sale/refund/receipt, user, time).
- POS owns: `sale` deductions, `sale_cancellation` reversals, `customer_return_*`.
  Inventory owns: `opening_stock`, `purchase_receipt`, adjustments, counts, damage,
  supplier returns, transfers.
- Both apps subscribe to Supabase Realtime on `inventory`/`products` for display, then
  re-read from the database; realtime events are never used as the source of truth.

## (E) Financial transaction workflow

```
cashier builds cart ─▶ client preview (shared tax.ts) ─▶ cashier confirms payment
     ─▶ POST /api/sales {client_txn_id, items, discounts, payments}
     ─▶ rpc pos_create_sale (ONE database transaction):
          1 caller active + sales.create + open shift (if required)
          2 advisory lock on (tenant, client_txn_id); replay → return existing sale
          3 load products (tenant, active) + lock inventory rows FOR UPDATE, ordered
          4 recompute every line from DB prices: discount → taxable → CGST/SGST or IGST
          5 discount above threshold → needs override permission or approved request
          6 payments must exist, be active and sum exactly to the payable total
          7 next invoice number (row-locked counter, gapless per financial year)
          8 insert sale, sale_items, payments
          9 deduct inventory + insert one `sale` movement per item (unique per item)
         10 audit log; return invoice + new stock levels
     any failure ─▶ whole transaction rolls back (no sale, no deduction, no number used)
```

Cancellations and refunds never edit the sale. They create `cancellations` /
`refunds` rows (with credit-note numbers), reversal movements and audit entries, and
change only `sales.status` through the function that performs the reversal.

| Situation | Stock effect |
| --- | --- |
| Approved cancellation | each `sale` movement reversed by a `sale_cancellation` movement (unique per item) |
| Refund, goods not returned | none |
| Refund, goods returned and sellable | `customer_return_restock` for the accepted quantity only |
| Refund, goods returned damaged | `customer_return_damaged` into `qty_damaged`, never available |
| Failed / abandoned sale | nothing is written (transaction rolled back or never submitted) |

## (F) Concurrency and stock-deduction strategy

- `SELECT … FOR UPDATE` on the needed `inventory` rows, **ordered by product_id** (no
  deadlocks between two carts that share products), then check `qty_available`.
  Two cashiers selling the last unit: the second waits for the first to commit, then
  sees 0 and gets `INSUFFICIENT_STOCK`.
- `CHECK (qty_on_hand >= 0)` and `CHECK (qty_reserved <= qty_on_hand)` on the table as
  a last line of defence.
- Idempotency: the client creates `client_txn_id` (UUID) before submitting and reuses
  it on every retry; `pg_advisory_xact_lock` + `UNIQUE (tenant_id, client_txn_id)`.
- Never twice: partial unique indexes on `inventory_movements(sale_item_id)` for
  `sale` and for `sale_cancellation`; refunds lock the sale row and check that
  returned quantity never exceeds sold quantity.
- Invoice numbers: `document_sequences` row updated with a row lock inside the same
  transaction, so numbers are unique and no gaps are left by rolled-back sales.

## (G) Development milestones

| Phase | Content | Status |
|---|---|---|
| 1 | Inspect project, architecture, shared contract | done |
| 2 | Schema, tenant isolation, auth, permissions | done, tested |
| 3 | Product integration and POS interface | done, tested |
| 4 | Transactional billing, payments, stock deduction | done, tested |
| 5 | Employees, shifts, cash management | done, tested |
| 6 | Expenses, reporting, dashboard | done, tested |
| 7 | Refunds, cancellations, approvals, audit logs | done, tested |
| 8 | Offline billing and synchronisation | done, tested |
| 9 | Security testing, performance | done: see `TEST-REPORT.md` |
| 10 | Production deployment (needs the owner's accounts) | **not done**: see `04-DEPLOYMENT.md`, `CHECKLIST.md` |

## (H) External accounts required

All are owned by the business, not by the developer:

1. **GitHub** — source code (this repository).
2. **Supabase** — one project (database, auth, storage, realtime). Both apps use it.
3. **Vercel** — hosting for the two Next.js apps (two Vercel projects, one repo).
4. Optional: a domain name; an SMTP/email provider (password-reset and low-stock
   emails); a payment terminal/UPI provider is **not** integrated — the cashier
   confirms payment received on the device.

## (I) Estimated infrastructure costs (verify current prices when signing up)

| Item | Development | Production (one shop) |
|---|---|---|
| Supabase | Free plan (pauses when idle, no backups) | Pro ≈ US$25/month (daily backups, no pausing) |
| Vercel | Hobby (non-commercial use only) | Pro ≈ US$20/month per member (commercial use) |
| Domain | — | ≈ ₹800–1,500/year |
| Email (optional) | free tiers | free tier usually enough for one shop |

Expected total for one shop: roughly US$45–50/month plus the domain. Prices are
indicative as of the time of writing and are set by those providers.

## (J) Technical risks

| Risk | Mitigation |
|---|---|
| Offline sales cannot see other devices' stock | Offline policy setting; offline bills are provisional; rejected syncs are kept and shown, never dropped |
| GST rules vary (composition scheme, cess, e-invoicing above turnover limits) | Rates and HSN per product; inclusive/exclusive; CGST/SGST vs IGST by place of supply; **no claim of automatic compliance** — an accountant must validate the configuration |
| Serverless rate limiting is per instance | Supabase Auth has its own rate limits; app limiter documented as per-instance |
| Row locks under very high concurrency | Locks are held only for the duration of one sale (milliseconds); tested with parallel sales |
| Service-role key leakage | Server-only modules, never `NEXT_PUBLIC_`, documented rotation |
| Schema drift between the two apps | Single `supabase/migrations` folder in one repository; contract document versioned |
