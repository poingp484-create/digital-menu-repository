# Installation guide (local / development)

This guide gets both applications running on one computer with a local Supabase: the POS
(port 3000) and the Inventory app (port 3001). They share **one database**: there is nothing to
copy or synchronise between them. To put it online for a
shop, follow the [Deployment guide](04-DEPLOYMENT.md).

## 1. Requirements

| Software | Version | Why |
|---|---|---|
| Node.js | 20 or newer (tested on 22) | builds and runs the app |
| Docker | Docker Desktop or Docker Engine | runs the local Supabase |
| Git | any | to get the code |

The Supabase CLI is installed by `npm install` (it is a project dependency); you do not need to
install it globally.

## 2. Get the code and install packages

```bash
git clone <repository-url>
cd digital-menu-repository/pos-suite
npm install
```

## 3. Start the local database

```bash
npm run db:start
```

The first start downloads several Docker images, which can take several minutes. When it
finishes it prints `API_URL`, `ANON_KEY` and `SERVICE_ROLE_KEY`. You can print them again at
any time:

```bash
npx supabase status
```

All migrations in `supabase/migrations/` are applied automatically. To wipe the local
database and rebuild it from the migrations:

```bash
npm run db:reset
```

If an optional service image cannot be downloaded (for example, rate limits on Docker Hub),
start without the services the POS does not use:

```bash
npx supabase start -x logflare,vector,studio,imgproxy,edge-runtime,supavisor,postgres-meta,mailpit
```

## 4. Configure the app

```bash
cp apps/pos/.env.example apps/pos/.env.local
```

Edit `apps/pos/.env.local`:

```
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
NEXT_PUBLIC_SUPABASE_ANON_KEY=<ANON_KEY from supabase status>
SUPABASE_SERVICE_ROLE_KEY=<SERVICE_ROLE_KEY from supabase status>
NEXT_PUBLIC_APP_URL=http://localhost:3000
```

Then the Inventory app, with **the same** URL and keys (it is the same database):

```bash
cp apps/inventory/.env.example apps/inventory/.env.local
```

```
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
NEXT_PUBLIC_SUPABASE_ANON_KEY=<ANON_KEY from supabase status>
SUPABASE_SERVICE_ROLE_KEY=<SERVICE_ROLE_KEY from supabase status>
```

`.env.local` is ignored by git. Do not commit it. The `NEXT_PUBLIC_` values are built into the
browser code, so set them **before** `npm run build`; after changing them, build again.

## 5. Create the business and its owner

Public sign-up is switched off. The first account (the owner) is created by a script run from a
trusted computer:

```bash
SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SERVICE_ROLE_KEY=<service role key> \
  npm run bootstrap -- \
    --email owner@shop.in --name "Asha Rao" \
    --business "Asha Stores" --legal-name "Asha Stores Pvt Ltd" \
    --state-code 27 --gstin 27ABCDE1234F1Z5
```

| Option | Required | Meaning |
|---|---|---|
| `--email`, `--name` | yes | owner's sign-in email and full name |
| `--business` | yes | shop name shown in the app |
| `--state-code` | yes | two-digit GST state code (27 = Maharashtra, 29 = Karnataka, 07 = Delhi, …) |
| `--gstin` | no | leave out if the business is not GST-registered |
| `--legal-name` | no | name printed on invoices; defaults to `--business` |
| `--password` | no | at least 12 characters with letters and a number; if left out, a strong one is generated and printed **once** |

Everyone else (managers, cashiers, inventory managers, stock operators and so on) is added by the
owner from **Employees** in either app. One account signs in to both apps; what each person can
open depends on their role.

## 6. Run the app

For daily use, or to test offline billing, use a production build. The offline service worker
is only active in a production build.

```bash
npm run build --workspace apps/pos
npm run start --workspace apps/pos
```

The Inventory app, in a second terminal:

```bash
npm run build --workspace apps/inventory
npm run start --workspace apps/inventory      # http://localhost:3001
```

For development with live reload: `npm run dev --workspace apps/pos` (port 3000) and
`npm run dev --workspace apps/inventory` (port 3001).

Open http://localhost:3000 and sign in as the owner. Then, in order:

1. **Settings → Business:** check the legal name, address, state, GSTIN and invoice prefix.
2. **Settings → Billing rules:** set the discount and refund approval limits and the cash
   tolerance.
3. **Settings → Counters** and **Payment methods**.
4. **Products:** add products with HSN code, GST rate and opening stock.
5. **Employees:** add staff. Each new employee gets a temporary password and must choose
   their own at first sign-in.

Then, in the Inventory app (http://localhost:3001), as the owner:

1. **Settings → Inventory rules:** approval limits for adjustments, damage and counts, whether
   supplier returns and cost changes need approval, cover days for reorder suggestions.
2. **Suppliers:** add suppliers (GSTIN optional, checked if entered).
3. **Products → Import** to load many products from CSV or Excel (preview and error report
   before anything is saved), or set minimum stock and reorder quantities per product.

## 7. Run the tests

```bash
npm run test:shared                    # GST and money maths
npm run test --workspace apps/pos      # app unit tests
npm run test --workspace apps/inventory  # inventory app unit tests
npm run test:db                        # database tests (needs the local Supabase running)
npm run test:e2e                       # POS browser tests (needs the POS production build on :3000)
npm run e2e:inventory --workspace tests  # inventory browser tests (needs both apps: :3000 and :3001)
```

The browser tests use the Chromium that Playwright provides. On a new machine, install it once:

```bash
npx playwright install chromium
```

To test against other addresses, set `BASE_URL` (POS) and `INV_BASE_URL` (Inventory), for
example `BASE_URL=https://pos-staging.example.com npm run test:e2e`.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `Invalid login credentials` for a new employee | Employees sign in with the email the owner entered; the temporary password is shown only once. Ask a manager to reset it. |
| Sign-in page says too many attempts | 8 failed attempts in 10 minutes lock that email on that server for the rest of the window. Wait, or ask a manager. |
| Billing says "start a shift" | The business requires an open shift to bill. Use **My Shift → Start shift**. |
| Offline billing does nothing | The service worker runs only in a production build (`build` + `start`), over HTTPS or on `localhost`. |
| `Docker daemon not running` | Start Docker Desktop, then `npm run db:start`. |
| Port 54321, 3000 or 3001 already in use | Stop the other program, or `npx supabase stop` and start again. After rebuilding an app, stop its old server first: an old server keeps serving the previous build and pages fail with "Loading chunk failed". |
| Inventory pages say "Not live: reload for changes" | The realtime connection was refused or dropped. Data is still correct after a reload. Check that the Supabase URL in `.env.local` is reachable from the browser. |
| Camera button missing on the scan field | Camera scanning uses the browser's barcode detector (Chrome/Edge on Android, ChromeOS, macOS). Elsewhere use a USB or Bluetooth scanner, which types like a keyboard. |
