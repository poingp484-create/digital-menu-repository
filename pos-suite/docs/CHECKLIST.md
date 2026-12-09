# Production checklist

Ticked items were done and verified in this repository. Unticked items need the business's
own accounts or decisions, and must be done before or at go-live.

## Built and verified (POS application)

- [x] One Supabase schema for both apps, defined only by migrations (10 files; a clean
      `db reset` applies them all)
- [x] Row Level Security on every table; tenant isolation tested
- [x] Roles and permissions enforced in the database; the cashier restrictions are tested in
      the database and the browser
- [x] Sales, stock and cash changed only through audited, transactional functions; no deletes
- [x] Concurrency: no overselling, no deadlocks, unique gapless invoice numbers (tested,
      including load)
- [x] Idempotent sale submission; offline sales sync exactly once; refused offline sales kept
- [x] GST: CGST/SGST/IGST, HSN, inclusive and exclusive prices; database and client maths
      identical on 300 random bills
- [x] Invoices: A4, thermal, PDF, amount in words, seller snapshot
- [x] Refunds, cancellations, credit notes, stock reversal rules
- [x] Shifts, blind count, reconciliation, approvals for differences
- [x] Expenses with receipts (private storage), history and voids
- [x] Dashboard and reports with all date filters; PDF, Excel and CSV exports; GST report
- [x] Approvals, activity log, alerts
- [x] Password policy (app and Auth), temporary passwords, sign-in limits, sign-in history
- [x] Security headers including CSP; the service-role key is absent from the browser bundle
      (scanned)
- [x] Type check, lint, 119 database and unit tests, 75 browser checks: all passing
      ([TEST-REPORT.md](TEST-REPORT.md))
- [x] Documentation: README, installation, deployment, security, manuals, test report

## Before go-live (owner / operator)

- [ ] Create the Supabase project (Pro plan, Mumbai region) and store the database password
      safely
- [ ] `supabase db push` to the project
- [ ] Auth settings as in [04-DEPLOYMENT.md §3](04-DEPLOYMENT.md#3-configure-supabase-auth-dashboard):
      sign-up off, minimum password length 10, letters and digits, site URL, rate limits
- [ ] Create the Vercel project; set the 4 environment variables (service-role key marked
      sensitive)
- [ ] Domain and HTTPS
- [ ] Bootstrap the owner; store the password in a password manager
- [ ] Business profile: legal name, address, state, GSTIN, invoice prefix (check them against
      the GST certificate)
- [ ] **Accountant review** of GST rates, HSN codes, inclusive/exclusive settings and a sample
      GST report
- [ ] Billing rules: discount limit, refund limit, cash tolerance, shift required, offline policy
- [ ] Products imported with correct opening stock and cost
- [ ] Employees created with the correct roles; each has changed their temporary password
- [ ] Run the manual checks in [04-DEPLOYMENT.md §6](04-DEPLOYMENT.md#6-check-the-deployment)
      on the live address
- [ ] Test the printer (A4 and/or thermal) and barcode scanner on the shop's real devices
- [ ] Each billing device: open the POS once online (installs offline support); add it to the
      home screen; set a screen lock

## After go-live

- [ ] Daily: Approvals, Alerts (especially refused offline bills), Reconciliation
- [ ] Monthly: export the GST and Summary reports for the accountant
- [ ] Monthly: review employees; suspend anyone who has left
- [ ] Quarterly: test restoring a Supabase backup into a scratch project
- [ ] Rotate the service-role key if any exposure is suspected
- [ ] Consider: multi-factor sign-in for owner and admins, an edge rate limit on `/login`,
      point-in-time recovery

## Known limitations (accepted for this phase)

- No e-invoicing (IRN), e-way bill, cess or composition-scheme invoices
- No payment-gateway or terminal integration; payment is confirmed by the cashier
- App rate limits are per server instance
- Offline bills cannot see other devices' stock until they sync (mitigated by the offline
  stock policy and the rejection review)
- Purchases, suppliers, stock counts and adjustments come with the Inventory application
  (next phase)
