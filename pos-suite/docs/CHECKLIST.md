# Production checklist

Ticked items were done and verified in this repository. Unticked items need the business's
own accounts or decisions, and must be done before or at go-live.

## Built and verified (POS application)

- [x] One Supabase schema for both apps, defined only by migrations (14 files; a clean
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
- [x] Type check, lint, database, unit and browser tests: all passing
      ([TEST-REPORT.md](TEST-REPORT.md))
- [x] Documentation: README, installation, deployment, security, manuals, test report

## Built and verified (Inventory application)

- [x] Same database, accounts and permissions as the POS; no second stock table, no sync job
- [x] Every stock change is a movement in the same transaction; movements and cost history
      are append-only (tested)
- [x] POS sale deducts once and appears live in Inventory (database and browser tested);
      products created in Inventory are sold by the POS (tested)
- [x] Suppliers (GSTIN check), purchase orders (stock unchanged until received), partial and
      rejected deliveries, supplier invoices, payments, supplier returns
- [x] Weighted average cost; valuation now and as at a past date; costs hidden without
      permission (database and browser tested)
- [x] Adjustments, damage (with photos), customer-return inspection, disposal, with
      approval limits
- [x] Stock counts: category, chosen products or all; offline entries synced once; conflicts
      between counters; sales during a count are not counted as losses
- [x] Low stock, out of stock, overdue delivery, unusual sales and stock discrepancy alerts;
      reorder suggestions to a pre-filled purchase order
- [x] Product analytics with stated assumptions; overview with purchase value, potential
      selling value and damaged value kept apart
- [x] 12 reports in PDF, Excel and CSV with permission checks; CSV/Excel import with preview
      and error report
- [x] USB/Bluetooth scanners (keyboard input) everywhere; camera scanning where the browser
      supports it
- [x] Environment template `apps/inventory/.env.example`; the service-role key is absent from
      the browser bundle (scanned)

## Before go-live (owner / operator)

- [ ] Create the Supabase project (Pro plan, Mumbai region) and store the database password
      safely
- [ ] `supabase db push` to the project
- [ ] Auth settings as in [04-DEPLOYMENT.md §3](04-DEPLOYMENT.md#3-configure-supabase-auth-dashboard):
      sign-up off, minimum password length 10, letters and digits, site URL, rate limits
- [ ] Create the Vercel project for the POS; set the 4 environment variables (service-role
      key marked sensitive)
- [ ] Create the second Vercel project for Inventory (`apps/inventory`) with the same 3
      Supabase variables; add its address to Auth → Redirect URLs
- [ ] Domain and HTTPS
- [ ] Bootstrap the owner; store the password in a password manager
- [ ] Business profile: legal name, address, state, GSTIN, invoice prefix (check them against
      the GST certificate)
- [ ] **Accountant review** of GST rates, HSN codes, inclusive/exclusive settings and a sample
      GST report
- [ ] Billing rules: discount limit, refund limit, cash tolerance, shift required, offline policy
- [ ] Products imported with correct opening stock and cost (Inventory → Products → Import)
- [ ] Inventory rules: approval limits for adjustments, damage and counts; supplier-return
      and cost-change approval; reorder cover days
- [ ] Minimum stock and reorder quantity per product; suppliers entered
- [ ] A first full stock count to confirm opening stock
- [ ] Employees created with the correct roles; each has changed their temporary password
- [ ] Run the manual checks in [04-DEPLOYMENT.md §6](04-DEPLOYMENT.md#6-check-the-deployment)
      on the live address
- [ ] Test the printer (A4 and/or thermal) and barcode scanner on the shop's real devices
- [ ] Each billing device: open the POS once online (installs offline support); add it to the
      home screen; set a screen lock

## After go-live

- [ ] Daily: Approvals, Alerts (especially refused offline bills), Reconciliation
- [ ] Daily: Inventory → Alerts and Low Stock; receive deliveries against their orders
- [ ] Monthly: a category stock count; Inventory Valuation export for the accountant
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
- One location per business in the screens (the schema has locations; transfers between
  locations are not built)
- Inventory app has no offline mode except stock counting, and the count page must be opened
  while online before the connection drops. If the connection drops at the exact moment the
  page is refreshing, the page can fail to load; entries already saved stay on the device and
  are sent when the page is opened again online
- Camera scanning only where the browser has a barcode detector (Chrome/Edge on Android,
  ChromeOS, macOS); a keyboard-type scanner works everywhere
- Alerts are shown in the apps only; no email or SMS (would need an email/SMS provider account)
- Valuation uses weighted average cost only (no FIFO or batch/expiry tracking)
