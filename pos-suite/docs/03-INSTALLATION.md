# Installation guide (local / development)

This guide gets the POS running on one computer with a local Supabase. To put it online for a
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

`.env.local` is ignored by git. Do not commit it.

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

Everyone else (managers, cashiers and so on) is added by the owner from **Employees** in the app.

## 6. Run the app

For daily use, or to test offline billing, use a production build. The offline service worker
is only active in a production build.

```bash
npm run build --workspace apps/pos
npm run start --workspace apps/pos
```

For development with live reload:

```bash
npm run dev --workspace apps/pos
```

Open http://localhost:3000 and sign in as the owner. Then, in order:

1. **Settings → Business:** check the legal name, address, state, GSTIN and invoice prefix.
2. **Settings → Billing rules:** set the discount and refund approval limits and the cash
   tolerance.
3. **Settings → Counters** and **Payment methods**.
4. **Products:** add products with HSN code, GST rate and opening stock.
5. **Employees:** add staff. Each new employee gets a temporary password and must choose
   their own at first sign-in.

## 7. Run the tests

```bash
npm run test:shared                    # GST and money maths
npm run test --workspace apps/pos      # app unit tests
npm run test:db                        # database tests (needs the local Supabase running)
npm run test:e2e                       # browser tests (needs the production build running on :3000)
```

The browser tests use the Chromium that Playwright provides. On a new machine, install it once:

```bash
npx playwright install chromium
```

To test against another address, set `BASE_URL`, for example `BASE_URL=http://localhost:3001 npm run test:e2e`.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `Invalid login credentials` for a new employee | Employees sign in with the email the owner entered; the temporary password is shown only once. Ask a manager to reset it. |
| Sign-in page says too many attempts | 8 failed attempts in 10 minutes lock that email on that server for the rest of the window. Wait, or ask a manager. |
| Billing says "start a shift" | The business requires an open shift to bill. Use **My Shift → Start shift**. |
| Offline billing does nothing | The service worker runs only in a production build (`build` + `start`), over HTTPS or on `localhost`. |
| `Docker daemon not running` | Start Docker Desktop, then `npm run db:start`. |
| Port 54321 or 3000 already in use | Stop the other program, or `npx supabase stop` and start again. |
