# Deployment guide (production)

> **Status:** this system has **not been deployed** yet. Deployment needs accounts owned by
> the business (Supabase and Vercel, plus a domain if wanted). The steps below have been
> written against the code in this repository. They cover both applications: the POS and
> the Inventory app are two Vercel projects on **one** Supabase project. Steps 1–3 use the same migrations and
> settings that the local tests run on. Steps 4–6 (hosting) have not been run, so check
> each result as you go.

## What you need and what it costs

| Service | Plan for a real shop | Indicative price | Why |
|---|---|---|---|
| Supabase | **Pro** | about US$25/month per organisation | Daily backups, no pausing. The free plan pauses after a week without use and has no backups, so it is not suitable for sales records. |
| Vercel | **Pro** | about US$20/month per member | The Hobby plan is for non-commercial use only. One team plan hosts both apps (two projects). |
| Domain (optional) | — | about ₹800–1,500/year | e.g. `pos.yourshop.in` |

Prices change. Check the providers' pricing pages before signing up. Nothing in this system
charges you on its own; these are the providers' charges.

## 1. Create the Supabase project

1. Sign in at supabase.com and create an organisation and a project.
   - **Region:** Mumbai (`ap-south-1`) for shops in India.
   - Store the **database password** in a password manager. You need it for migrations.
2. From **Project Settings → API**, note:
   - the **Project URL**,
   - the **anon / publishable key** (goes in the app, safe in the browser),
   - the **service_role / secret key**. This one is **secret**: server only, never in the
     browser, never in git, never in chat.

## 2. Apply the database migrations

From `pos-suite/` on a trusted computer:

```bash
npx supabase login
npx supabase link --project-ref <your-project-ref>
npx supabase db push
```

`db push` applies every file in `supabase/migrations/` in order. These are the same migrations
the test suite runs on. They create all tables, Row Level Security policies, functions, grants
and the private storage buckets (`expense-receipts`, `product-images`, `damage-photos`, `purchase-invoices`). Run it again whenever new migrations are
added; files that were already applied are skipped.

**Do not** edit tables, policies or functions in the Supabase dashboard. Every schema change
goes through a new migration file, so the POS and Inventory apps always share the same
contract.

## 3. Configure Supabase Auth (dashboard)

The local settings live in `supabase/config.toml`, but some of them (such as `site_url`) are
local values. Set these on the hosted project by hand. Do **not** run `supabase config push`
without reviewing `supabase config diff` first.

| Where (Authentication → …) | Setting | Value |
|---|---|---|
| Sign In / Providers → Email | Allow new users to sign up | **Off**. Accounts are created only by the owner (Employees) and the bootstrap script. |
| Sign In / Providers → Email | Confirm email | Off. Employees are created already confirmed. |
| Sign In / Providers → Email | Minimum password length | **10** |
| Sign In / Providers → Email | Password requirements | **Letters and digits** |
| URL Configuration | Site URL | your POS address, e.g. `https://pos.yourshop.in` |
| URL Configuration | Redirect URLs | add the Inventory address too, e.g. `https://stock.yourshop.in/**` |
| Rate Limits | Sign-ins/sign-ups, token refreshes | See the note below. |
| Attack Protection | Leaked password protection (if your plan has it) | On |

**Rate limits:** all sign-ins and session refreshes reach Supabase from the app's server, so
Supabase's per-IP limits count the whole shop as one address. The hosted defaults (about 30
sign-ins per 5 minutes) are enough for one shop. With many staff, or several shops on one
project, raise them. The app applies its own limits to failed sign-ins per account.

## 4. Create the first business and owner

On a trusted computer. The script needs the service-role key, so use an environment variable
and do not save it in a file:

```bash
SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SERVICE_ROLE_KEY=<secret key> \
  npm run bootstrap -- --email owner@yourshop.in --name "Owner Name" \
    --business "Shop Name" --legal-name "Legal Name Pvt Ltd" --state-code 27 --gstin <GSTIN>
```

The script prints the owner's password **once**. Sign in and keep it in a password manager.

## 5. Deploy the app to Vercel

1. Import the Git repository in Vercel (**Add New → Project**).
2. **Root Directory:** `pos-suite/apps/pos`. Framework preset: **Next.js**.
   Keep "Include source files outside of the Root Directory" **on**: the app uses
   `packages/shared` from the npm workspace.
3. If the build cannot find `@pos-suite/shared`, set **Install Command** to
   `cd ../.. && npm ci`, so the whole workspace installs from `pos-suite/package-lock.json`.
4. **Environment Variables** (Production, and Preview if you use it):

   | Name | Value | Notes |
   |---|---|---|
   | `NEXT_PUBLIC_SUPABASE_URL` | Project URL | |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | anon / publishable key | |
   | `SUPABASE_SERVICE_ROLE_KEY` | service_role / secret key | **Sensitive.** No `NEXT_PUBLIC_` prefix. |
   | `NEXT_PUBLIC_APP_URL` | `https://pos.yourshop.in` | |

   `NEXT_PUBLIC_SUPABASE_URL` is also read **at build time** to build the Content-Security-Policy.
   After changing it, redeploy.
5. Deploy, then add your domain under **Settings → Domains**. HTTPS is automatic. Offline billing
   and the installable app need HTTPS.
6. Region: set **Functions region** to Mumbai (`bom1`) to sit next to the database.

## 5b. Deploy the Inventory app to Vercel

Repeat step 5 as a **second Vercel project** from the same repository:

1. **Root Directory:** `pos-suite/apps/inventory`. Same install settings as the POS.
2. **Environment Variables:** the **same** `NEXT_PUBLIC_SUPABASE_URL`,
   `NEXT_PUBLIC_SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` as the POS (it is the same
   database). It does not use `NEXT_PUBLIC_APP_URL`.
3. Domain, for example `stock.yourshop.in`. Functions region Mumbai (`bom1`).

There is no sync job, queue or webhook to configure between the two apps: a POS sale changes
the shared stock row inside the same database transaction, and the Inventory screens receive
the change through Supabase Realtime (on by default in hosted projects).

**Email alerts** are not set up. Alerts appear in the app (**Alerts**) only. Sending them by
email would need an email service (for example Resend or Amazon SES, which have free tiers and
paid plans) and its API key; nothing has been configured or signed up for.

## 6. Check the deployment

Do these by hand on the live address, with a test product, before the shop uses it:

1. Sign in as the owner. In **Settings → Business**, check the GSTIN, state and invoice prefix.
2. Create a cashier in **Employees** and sign in as them in a private window. They must be
   forced to change the temporary password, and must not see Overview, Reports, Products
   or Employees.
3. Start a shift and make a sale. Check the invoice print and PDF, and that stock went down.
4. Turn the network off (browser dev tools → Offline). Make a sale, turn the network on,
   and check that it appears once in Transactions.
5. Close the shift with a wrong count. The difference must appear in **Approvals**.
6. Refund part of a sale and check the credit note.
7. In the browser's developer tools, check that no response or JavaScript file contains the
   service-role key.

Then the Inventory app:

8. Sign in to the Inventory app as the owner. Open a product under **Inventory**; the header
   must say **Live**. Sell that product in the POS in another window: the Inventory page must
   update within a few seconds without reloading, and **Stock Movements** must show the sale once.
9. Create a supplier and a purchase order. Stock must **not** change. Receive part of it with
   one unit rejected: stock rises by the accepted units only.
10. Add a stock operator in **Employees**. Signed in as them, **Inventory Valuation** and
    **Purchases** must not exist (page not found) and no cost appears on product pages. An
    adjustment they make must wait in **Approvals**.

Then work through [CHECKLIST.md](CHECKLIST.md).

## Updating

1. Merge the change.
2. Run `npx supabase db push` **before** the new app version goes live, if the change has
   migrations. Migrations here only add or extend; they keep the previous app version working.
3. Vercel deploys both apps from the main branch. Open devices pick up the new version on their next
   page load. Bills that are still queued offline keep their identifiers and sync as normal.

## Backups and recovery

- Supabase Pro takes daily backups (kept 7 days). Point-in-time recovery is a paid add-on.
  Consider it once the shop depends on the system.
- Export reports regularly from **Reports** (Excel/CSV) as an independent copy for the accountant.
- No data is ever deleted by the app. Mistakes are corrected with cancellations, refunds and
  voids, all of them audited.

## Rotating keys

If the service-role key may have leaked:

1. In Supabase, rotate the key under **Project Settings → API**. With the newer API keys,
   create a new secret key and delete the old one.
2. Update `SUPABASE_SERVICE_ROLE_KEY` in **both** Vercel projects and redeploy both.
3. Review **Activity Logs** and Supabase's Auth logs for the exposure period.
