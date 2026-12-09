# POS Suite

A point-of-sale, billing and business-management system for Indian retail shops, and an
inventory and stock-management system, both built on **one Supabase project**. A POS sale
changes the shared stock in the same database transaction, so there is no sync job and no
second copy of stock.

| | |
|---|---|
| `apps/pos` | Application 1: POS, Billing & Business Management (Next.js 15, React 19) |
| `apps/inventory` | Application 2: Inventory & Stock Management (Next.js 15, React 19), same database |
| `packages/shared` | Code both apps use: money, GST calculation, permissions, database types |
| `supabase/` | The single database: configuration and all migrations |
| `tests/` | Database, security, concurrency and browser end-to-end tests |
| `docs/` | Architecture, contract, guides, manuals, test report, checklist |

**Status:** both applications are built and tested locally (see [Test report](docs/TEST-REPORT.md)).
They have **not been deployed**: deployment needs a Supabase and a Vercel account owned by the
business (see [Deployment guide](docs/04-DEPLOYMENT.md)).

## What the POS does

- **Billing:** search, tap or barcode-scan products. Cash, UPI, card and split payments. GST with
  CGST + SGST or IGST, prices including or excluding tax, HSN codes and customer GSTIN.
  A4 and thermal print, and PDF invoices. Keyboard shortcuts: **F2** search, **F9** charge.
- **Offline billing:** bills are saved on the device when the connection drops and sent
  exactly once when it returns. A bill the server refuses is kept for review, never dropped.
- **Shifts and cash:** opening cash, blind closing count, expected cash, differences with
  approval, withdrawals and deposits.
- **Refunds and cancellations** never delete anything. They create credit notes and stock
  reversals, and need approval where the rules say so.
- **Expenses:** categories, receipts and edit history. Expenses are voided, never deleted.
- **Owner dashboard and reports:** filter by today, yesterday, 7 days, 30 days, this month,
  last month or a custom range. Reports cover sales, profit, products, staff, expenses and GST,
  and export to PDF, Excel and CSV.
- **Employees and roles:** 8 roles plus per-person overrides. A cashier never sees revenue,
  profit, costs or other people's data; this is enforced in the database, not just hidden.
- **Control:** approvals, an append-only activity log and alerts.

## What the Inventory app does

- **Live stock** from the same database the POS sells from: sellable, reserved, damaged and
  for-inspection quantities, updated on screen as the POS sells. Every change is an
  append-only ledger movement with who, when, why and a reference.
- **Purchasing:** suppliers (GSTIN checked), purchase orders (stock unchanged until goods
  arrive), receiving by barcode scan with partial and rejected deliveries, supplier invoices,
  payments and supplier returns.
- **Stock counts** by category, chosen products or everything, on phones and tablets, with
  offline entries synced once, conflicts between counters, and correct handling of sales made
  during the count.
- **Damaged, expired and lost goods** with photos; adjustments with reasons; inspection of
  customer returns; approval limits for all of them.
- **Low stock and reorder suggestions** to a pre-filled purchase order; alerts for low and out
  of stock, overdue deliveries, unusual sales and stock discrepancies.
- **Valuation** at weighted average cost, now or as at a past date; **analytics** with stated
  assumptions; **12 reports** in PDF, Excel and CSV; product import from CSV or Excel with
  preview and error report.
- **Permissions:** costs and stock value are a separate permission. A stock operator counts,
  reports damage and requests adjustments, but never sees a cost (enforced in the database).

## Quick start (local)

Requirements: Node.js 20 or newer, and Docker (for the local Supabase).

```bash
cd pos-suite
npm install
npm run db:start            # local Supabase in Docker; prints its URL and keys
```

Create `apps/pos/.env.local` from `apps/pos/.env.example`, using the values `db:start` printed
(`API_URL`, `ANON_KEY`, `SERVICE_ROLE_KEY`). Then create the first business and owner:

```bash
SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SERVICE_ROLE_KEY=<service role key> \
  npm run bootstrap -- --email owner@shop.in --name "Asha Rao" --business "Asha Stores" --state-code 27
```

```bash
npm run build --workspace apps/pos && npm run start --workspace apps/pos
```

Open http://localhost:3000 and sign in with the printed password.

For the Inventory app, create `apps/inventory/.env.local` from `apps/inventory/.env.example`
with the **same** three Supabase values, then:

```bash
npm run build --workspace apps/inventory && npm run start --workspace apps/inventory
```

Open http://localhost:3001 and sign in with the same account. Details and troubleshooting:
[Installation guide](docs/03-INSTALLATION.md).

## Scripts (run from `pos-suite/`)

| Command | What it does |
|---|---|
| `npm run db:start` / `npm run db:reset` | Start the local database / rebuild it from the migrations |
| `npm run bootstrap -- …` | Create a business and its owner (needs the service-role key) |
| `npm run test:shared` | Unit tests for GST and money maths |
| `npm run test --workspace apps/pos` | Unit tests for the POS (invoices, exports, offline sync, passwords) |
| `npm run test --workspace apps/inventory` | Unit tests for Inventory (offline count queue, import parsing, exports, passwords) |
| `npm run test:db` | Database tests for both apps: billing, concurrency, refunds, cash, GST, security, privileges, stock, purchasing, counts, valuation |
| `npm run test:e2e` | POS browser tests against a running production build (see below) |
| `npm run e2e:inventory --workspace tests` | Inventory browser tests, driving the POS and Inventory together |
| `npm run load --workspace tests` | Optional load test (concurrent cashiers on shared products) |
| `npm run typecheck --workspace apps/<pos\|inventory>` / `npm run lint --workspace apps/<…>` | TypeScript and ESLint |

The browser tests need production builds running (`npm run build` then `npm run start`): the
POS on port 3000, and for the inventory suite also the Inventory app on port 3001. Each run
creates its own test business. Screenshots go to `tests/e2e/artifacts/`.

## Environment variables

`apps/pos` (template: `apps/pos/.env.example`):

| Name | Where it is used | Secret? |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | browser and server | no |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | browser and server; safe because every table has Row Level Security | no |
| `SUPABASE_SERVICE_ROLE_KEY` | **server only**: creating or suspending sign-in accounts, logging failed sign-ins | **yes** |
| `NEXT_PUBLIC_APP_URL` | links | no |

`apps/inventory` (template: `apps/inventory/.env.example`): the same `NEXT_PUBLIC_SUPABASE_URL`,
`NEXT_PUBLIC_SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` (server only: employee accounts
and failed sign-in logging).

Never give the service-role key a `NEXT_PUBLIC_` prefix and never commit `.env.local`.

## Documentation

- [Architecture and plan](docs/01-ARCHITECTURE.md) · [Shared database contract](docs/02-SHARED-CONTRACT.md)
- [Inventory architecture](docs/05-INVENTORY-ARCHITECTURE.md) · [POS–Inventory integration](docs/06-INTEGRATION.md)
- [Installation guide](docs/03-INSTALLATION.md) · [Deployment guide](docs/04-DEPLOYMENT.md)
- [Security](docs/SECURITY.md)
- [Owner and administrator manual](docs/MANUAL-OWNER.md) · [Cashier manual](docs/MANUAL-CASHIER.md)
- [Inventory manual](docs/MANUAL-INVENTORY.md) (managers and stock staff)
- [Test report](docs/TEST-REPORT.md) · [Production checklist](docs/CHECKLIST.md)

## Important limits

- GST calculations follow the configured rates and HSN codes, but **automatic tax
  compliance is not claimed**. E-invoicing (IRN), e-way bills, cess and the composition
  scheme are not implemented. Have an accountant check the configuration and reports.
- No payment terminal or UPI gateway is integrated: the cashier confirms the money was received.
- Request rate limits in the app are per server instance. Supabase Auth applies its own limits.
- Inventory: one location per business in the screens (no transfers yet); weighted average
  cost only (no FIFO, batches or expiry dates); only stock counting works offline; camera
  scanning only where the browser has a barcode detector (keyboard-type scanners work
  everywhere); alerts are in-app only, since email would need an email service account. Full
  list: [Production checklist](docs/CHECKLIST.md#known-limitations-accepted-for-this-phase).
