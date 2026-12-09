# POS Suite

A point-of-sale, billing and business-management system for Indian retail shops, built on
**one Supabase project** that a second application (Inventory & Stock Management) will share.

| | |
|---|---|
| `apps/pos` | Application 1: POS, Billing & Business Management (Next.js 15, React 19) |
| `apps/inventory` | Application 2: Inventory & Stock Management (to be built next, on the same database) |
| `packages/shared` | Code both apps use: money, GST calculation, permissions, database types |
| `supabase/` | The single database: configuration and all migrations |
| `tests/` | Database, security, concurrency and browser end-to-end tests |
| `docs/` | Architecture, contract, guides, manuals, test report, checklist |

**Status:** the POS application is built and tested locally (see [Test report](docs/TEST-REPORT.md)).
It has **not been deployed**: deployment needs a Supabase and a Vercel account owned by the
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

Open http://localhost:3000 and sign in with the printed password. Details and
troubleshooting: [Installation guide](docs/03-INSTALLATION.md).

## Scripts (run from `pos-suite/`)

| Command | What it does |
|---|---|
| `npm run db:start` / `npm run db:reset` | Start the local database / rebuild it from the migrations |
| `npm run bootstrap -- …` | Create a business and its owner (needs the service-role key) |
| `npm run test:shared` | Unit tests for GST and money maths |
| `npm run test --workspace apps/pos` | Unit tests for the app (invoices, exports, offline sync, passwords) |
| `npm run test:db` | Database tests: billing, concurrency, refunds, cash, GST, security, privileges |
| `npm run test:e2e` | Browser tests against a running production build (see below) |
| `npm run load --workspace tests` | Optional load test (concurrent cashiers on shared products) |
| `npm run typecheck --workspace apps/pos` / `npm run lint --workspace apps/pos` | TypeScript and ESLint |

The browser tests need the app running (`npm run build` then `npm run start` in `apps/pos`)
and create their own test business on each run. Screenshots go to `tests/e2e/artifacts/`.

## Environment variables (`apps/pos`)

| Name | Where it is used | Secret? |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | browser and server | no |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | browser and server; safe because every table has Row Level Security | no |
| `SUPABASE_SERVICE_ROLE_KEY` | **server only**: creating or suspending sign-in accounts, logging failed sign-ins | **yes** |
| `NEXT_PUBLIC_APP_URL` | links | no |

Never give the service-role key a `NEXT_PUBLIC_` prefix and never commit `.env.local`.

## Documentation

- [Architecture and plan](docs/01-ARCHITECTURE.md) · [Shared database contract](docs/02-SHARED-CONTRACT.md)
- [Installation guide](docs/03-INSTALLATION.md) · [Deployment guide](docs/04-DEPLOYMENT.md)
- [Security](docs/SECURITY.md)
- [Owner and administrator manual](docs/MANUAL-OWNER.md) · [Cashier manual](docs/MANUAL-CASHIER.md)
- [Test report](docs/TEST-REPORT.md) · [Production checklist](docs/CHECKLIST.md)

## Important limits

- GST calculations follow the configured rates and HSN codes, but **automatic tax
  compliance is not claimed**. E-invoicing (IRN), e-way bills, cess and the composition
  scheme are not implemented. Have an accountant check the configuration and reports.
- No payment terminal or UPI gateway is integrated: the cashier confirms the money was received.
- Request rate limits in the app are per server instance. Supabase Auth applies its own limits.
