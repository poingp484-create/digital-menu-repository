# Inventory application: architecture and plan

This document answers section 30 ("How to begin") of the Inventory specification, items A–L.
It builds on [01-ARCHITECTURE.md](01-ARCHITECTURE.md) (the POS) and the
[shared contract](02-SHARED-CONTRACT.md).

## Inspection result

- The POS project and its shared backend exist and are tested. They include:
  - one Supabase project, with all migrations in `pos-suite/supabase/migrations`;
  - tenants, users, the permission model, products, categories, `inventory`, and the
    append-only `inventory_movements` ledger;
  - the internal stock primitive `apply_stock_movement`, the approval queue, alerts and audit logs.
- The contract already **reserves** the Inventory tables, movement types, approval types
  (`stock_adjustment`, `damage_writeoff`, `stock_count_variance`, `supplier_return`,
  `cost_change`) and settings (`valuation_method`, `stock_adjustment_approval_qty`,
  `damage_writeoff_approval_value`).
- **No competing structure is needed.** The Inventory app adds only the reserved tables, the
  functions that write them, and a few settings, all in new migrations under the same folder.
  Nothing the POS created is recreated or changed in meaning.

## (A) Inventory architecture

```
 apps/pos (port 3000)                apps/inventory (port 3001)
 billing, cash, reports              products, stock, purchases, counts,
        │                            damage, analytics, valuation
        │ user session (anon key + cookie, RLS applies)    │
        ▼                                                  ▼
 ┌──────────────────────────────────────────────────────────────────┐
 │ ONE Supabase project                                             │
 │  products · product_categories · product_costs · inventory       │
 │  inventory_movements (append-only ledger) ← apply_stock_movement │
 │  POS:  pos_create_sale, refunds, cancellations                   │
 │  INV:  goods receipts, supplier returns, adjustments, counts,    │
 │        damage, inspection, cost changes, analytics, valuation    │
 │  shared: approval_requests → approval_apply_<type>(), alerts,    │
 │          audit_logs, users / permissions                         │
 └──────────────────────────────────────────────────────────────────┘
```

- A separate Next.js application with its own navigation, dashboard and workflows. It has
  the same stack, design language and security model as the POS.
- Shared, contract-level code (database types, money, permission keys) comes from
  `packages/shared`. UI components are the app's own, because each app has its own interface.
- Every stock-changing action is one `SECURITY DEFINER` database function: one transaction,
  with permission checks, row locks, ledger rows and an audit entry. The browser never writes
  a quantity.

## (B) Shared database integration plan

| Concern | Plan |
|---|---|
| Products, categories | Same tables. A product created here appears in POS search immediately (same row), and vice versa. SKU and barcode uniqueness is per tenant. |
| Selling price | Edited here or in the POS: the same column. Past sales keep `sale_items.unit_price`. |
| Stock | `inventory` rows change only through `apply_stock_movement`, called by Inventory functions. POS sales deduct through `pos_create_sale`. Both appear in the same ledger. |
| Sales data | Read-only from `sales` / `sale_items` / `inventory_movements` for analytics. No sale is ever re-entered. |
| Approvals | New `approval_apply_<type>` functions for the five inventory types. `approval_decide` is unchanged. The POS Approvals page already lists these types. |
| Permissions | Existing keys (`inventory.*`, `purchases.manage`, `suppliers.manage`, `reports.inventory`, `products.view_cost`, …). No new roles. |
| Alerts | Existing table. Inventory raises `stock_discrepancy`, `overdue_delivery` and `unusual_sales` (types already allowed), deduplicated by key. |
| Realtime | `inventory` and `products` are already published. Inventory screens refetch when an event arrives. |
| Privileges | Each new client function is added to `tests/privileges.test.ts` in the same commit. |

## (C) Entities and relationships (new tables)

All tables have UUID keys, `tenant_id`, composite foreign keys `(tenant_id, x_id)`, RLS, no
delete, and audit triggers. Document numbers come from `next_document_number`, gapless per
financial year.

| Table | Purpose and key columns |
|---|---|
| `suppliers` | name, contact person, phone, email, address, state code, GSTIN, notes, `active` (archive). Unique name per tenant. |
| `product_suppliers` | product ↔ supplier, supplier SKU, last cost, preferred flag. |
| `purchase_orders` | `PO…` number, supplier, location, order date, expected date, status (`draft`, `ordered`, `partially_received`, `received`, `closed`, `cancelled`), notes. |
| `purchase_order_items` | product, ordered qty, unit cost (excl. GST), GST rate, received qty, rejected qty. |
| `goods_receipts` | `GRN…` number, supplier, optional PO, supplier invoice number and date, attachment, totals, payment status (`unpaid`, `partial`, `paid`), amount paid, `client_txn_id` (idempotency). |
| `goods_receipt_items` | product, received qty, accepted qty, rejected qty and reason, unit cost, GST rate, PO item link. |
| `supplier_payments` | payments against a GRN (amount, method, reference). Append-only. |
| `supplier_returns` / `supplier_return_items` | `SRN…` number, supplier, optional GRN, items, source bucket (sellable or damaged), credit value, status (`pending_approval`, `completed`, `rejected`). |
| `stock_adjustments` | `ADJ…` number, product, bucket, signed quantity, previous qty and proposed result at request, reason category and text, status, approval link. |
| `stock_counts` | `CNT…` number, scope (all, category, products), status (`open`, `submitted`, `completed`, `cancelled`), started/submitted by. |
| `stock_count_items` | product, counted qty, system qty **at the moment of counting**, variance, explanation, conflict flag, status. |
| `stock_count_entries` | every individual count entry (who, when, qty, device id), append-only, so original counts are always kept. |
| `damaged_goods` | `DMG…` number, product, qty, category (`damaged`, `expired`, `lost`, `unsellable_return`), description, image paths, responsible employee, value at average cost, status, approval link. |
| `product_cost_history` | every change of a product's average cost (receipt, manual change, opening), append-only. Used for historical valuation. |

## (D) Roles and permissions matrix (inventory functions)

Defaults; the owner can change any role or person in Roles & permissions.

| Function | Permission | owner | admin | manager | inventory_manager | stock_operator | accountant |
|---|---|---|---|---|---|---|---|
| View products and stock | `products.view`, `inventory.view` | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |
| Create/edit products, categories, import | `products.manage` | ✔ | ✔ | ✔ | ✔ | | |
| See purchase costs | `products.view_cost` | ✔ | ✔ | | ✔ | | ✔ |
| Stock movement ledger | `inventory.view_movements` | ✔ | ✔ | ✔ | ✔ | | ✔ |
| Purchase orders, purchase history, payables | `purchases.manage` | ✔ | ✔ | | ✔ | | |
| Suppliers | `suppliers.manage` | ✔ | ✔ | | ✔ | | |
| Receive goods | `inventory.receive` | ✔ | ✔ | | ✔ | (grant per person) | |
| Request adjustments | `inventory.adjust_request` | ✔ | ✔ | ✔ | ✔ | ✔ | |
| Physical counts | `inventory.count` | ✔ | ✔ | | ✔ | ✔ | |
| Report damage | `inventory.damage_report` | ✔ | ✔ | ✔ | ✔ | ✔ | |
| Valuation, purchase and selling value | `inventory.valuation` | ✔ | ✔ | | | | ✔ |
| Inventory reports and analytics | `reports.inventory` | ✔ | ✔ | ✔ | ✔ | | ✔ |
| Approve requests | `approvals.decide` | ✔ | ✔ | ✔ | | | |

Rules enforced in the database:
- **Purchase documents carry costs.** They are visible only with `purchases.manage`, which is
  meant to be held together with cost visibility.
- A receiving clerk (`inventory.receive` without `purchases.manage`) receives against an open
  purchase order through functions that never return costs. Receipts without a purchase order
  need `purchases.manage`.
- Money values in dashboards and reports (purchase value, selling value, damaged value) are
  returned only with `inventory.valuation`. Revenue by product needs `reports.financial` or
  `inventory.valuation`. Users without them get quantities only.
- **When approval is needed.** The rule is the same for every request:
  - the owner applies directly;
  - a user with `approvals.decide` applies directly when the size is at or below the configured
    threshold;
  - everyone else always creates an approval request.

  Thresholds:
  - adjustments and count variances: `stock_adjustment_approval_qty` (units);
  - damage write-offs: `damage_writeoff_approval_value` (₹ at average cost);
  - supplier returns: `supplier_return_requires_approval`;
  - cost changes: `cost_change_requires_approval`.

  A threshold of 0 means every non-owner request needs approval. Nobody approves their own
  request except the owner.

## (E) Stock calculation methodology

Per product and location (definitions in the contract):

```
on_hand  = opening + accepted purchase receipts + sale cancellations + customer returns restocked
           + inspection releases to sellable + approved increases (adjustments, count gains) + transfers in
           − sales − supplier returns − damage / loss write-offs
           − approved decreases (adjustments, count losses) − transfers out
available = on_hand − reserved            (what POS may sell)
damaged   = damaged returns + write-offs into damaged − disposals − supplier returns of damaged goods
pending_inspection = returns awaiting inspection − inspection releases
```

- Every term is a ledger row. The database checks that the current balance of every bucket
  equals the sum of its movements (tested).
- Reserved, damaged and pending-inspection stock is never available for sale.
- A POS sale deducts exactly once per sale line (unique index). A cancellation reverses each
  deduction exactly once. A refund without returned goods changes nothing. An accepted return
  restores only the accepted sellable quantity.

## (F) Purchase and receiving workflow

```
PO draft ──order──▶ ordered ──GRN (part)──▶ partially_received ──GRN (rest)──▶ received
   │                   │                                                     │
   └─cancel            └─cancel (nothing received) / close (stop waiting) ◀──┘
```

1. A purchase order **never changes stock**.
2. A goods receipt (GRN) records what arrived: received, accepted and rejected (with a reason,
   e.g. damaged in transit), the supplier invoice number and date, and an attachment.
   - Only accepted units enter `on_hand` (`purchase_receipt` movements), in one transaction.
   - The average cost is updated in the same transaction.
   - Receiving more than was ordered is refused.
   - Each receipt is idempotent: a retried submit with the same `client_txn_id` returns the
     first result.
3. Payments to suppliers are recorded against GRNs. Payable = accepted value incl. GST −
   payments − supplier-return credits.
4. Supplier returns take stock out (sellable or damaged bucket) with a credit value at the
   current average cost, after approval where configured.
5. A delivery not completed by the PO's expected date raises an `overdue_delivery` alert. The
   alert resolves when the PO is received, closed or cancelled.

## (G) POS synchronisation workflow

```
POS: pos_create_sale ─(same transaction)→ inventory row −qty, ledger row 'sale' (unique per sale item)
     └ commit → Postgres logical replication → Supabase Realtime 'inventory' UPDATE event
Inventory app: event → refetch quantities from the database (router.refresh) → tables, alerts, dashboard update
```

- The example from the specification is a test: opening stock 100, sales of 2, 1 and 4 leave
  **93**. Retrying a sale does not deduct again.
- Realtime events only trigger a refetch. Displayed numbers always come from a fresh query.
- An approved adjustment here changes `inventory` immediately, so the POS's stock check sees it
  on the next sale (tested).
- Low-stock and out-of-stock alerts come from the existing inventory trigger, so POS sales and
  Inventory actions raise them the same way. They are deduplicated per product while open.

## (H) Inventory valuation methodology: perpetual weighted average cost

- **One method only:** `tenant_settings.valuation_method = 'weighted_average'`. The column
  allows no other value, so methods cannot be mixed.
- On every accepted receipt:
  `new_avg = (Q × avg + q × c) / (Q + q)`, where Q is the product's total physical quantity
  (on hand + damaged + pending inspection, all locations), q the accepted quantity and c its
  unit cost excluding GST. If Q ≤ 0, `new_avg = c`.
- Everything else moves stock **at the current average** and does not change it:
  - sales: cost of goods sold;
  - customer returns: the unit returns at the current average;
  - supplier returns: credit valued at the average; any difference from the original invoice
    price is settled with the supplier, outside the valuation;
  - adjustments, counts and damage.
- **Manual cost changes** (e.g. correcting a wrong opening cost) go through
  `cost_change` approval where configured, and are recorded in `product_cost_history`.
- Figures:
  - **Stock value** = on-hand × average cost.
  - **Damaged stock value** = damaged × average cost, shown separately.
  - **Potential selling value** = available × selling price excluding GST.

  Selling value is labelled as *potential*, never as profit.
- **Historical valuation** at a date: the quantity from the ledger as of that date × the
  average cost in force then (from `product_cost_history`).
- Each ledger row stores the average cost at the time (`unit_cost`), so cost of goods sold
  and write-off values are exact for the time they happened.

## (I) Development milestones

**Status (2026-12-09):** phases 1–12 are done and tested ([TEST-REPORT.md](TEST-REPORT.md)).
Phase 13 is done as far as it can be without the owner's accounts: the
[deployment guide](04-DEPLOYMENT.md) covers both apps, and **nothing has been deployed**.

| Phase | Content |
|---|---|
| 1–2 | Inspect, this document, contract update |
| 3 | Authentication and permissions (shared users; Inventory navigation by permission) |
| 4 | Products and categories, bulk import with preview and error report, export |
| 5 | Inventory dashboard |
| 6 | Stock movement ledger screens |
| 7 | Suppliers, purchase orders, goods receiving, supplier returns, payables |
| 8 | Realtime synchronisation with POS |
| 9 | Physical counts (with offline entry queue), damaged goods, inspection |
| 10 | Product analytics and valuation |
| 11 | Approvals, reports (PDF/Excel/CSV), employees, activity, settings |
| 12 | Integration tests against the POS backend, security, performance, browser tests |
| 13 | Deployment guide (deployment itself needs the owner's accounts) |

## (J) External services

The same as the POS, and nothing new: GitHub, the **same** Supabase project, and a second
Vercel project for `apps/inventory`.

Optional email notifications for low stock need an email provider (e.g. an SMTP service),
which is not set up. **No email is sent**: there is no email setting, and **Settings →
Inventory rules** says so. In-app alerts work without it.

## (K) Estimated costs

The Supabase project is shared, so it adds no new database cost. A second Vercel project
on the same Pro team adds no per-project fee; usage-based charges may apply at high traffic.
The expected total stays roughly US$45–50/month for one shop, plus the domain(s). Check
current provider prices.

## (L) Technical risks

| Risk | Mitigation |
|---|---|
| Counting while the shop is selling | Movement-aware counting: each counted line records the system quantity **at the moment of counting**, taken from the ledger. The adjustment applies only the difference, so sales before or after the count are never double-counted. |
| Offline count entries synced late | Each entry has a unique id and its counting time. The system quantity at that time is rebuilt from the ledger. Conflicting entries by different people are flagged for review, never overwritten. |
| Receiving and selling the same product at once | Same row-lock order as the POS: inventory rows (by product id), then the document number, then other rows. Tested concurrently. |
| Cost visibility leaks | Costs live in cost-only tables, columns and views, gated by permission in the database. Purchase documents need `purchases.manage`. |
| Approval applied to stale data | Appliers re-check stock at approval time. If stock is no longer enough, the decision is rolled back and the request stays pending with the reason shown. |
| Import mistakes | Two steps: validate the whole file and show every error by row, then commit all-or-nothing, re-validating on the server. |
| Two apps drifting apart | One migrations folder, one contract document, shared database types, and privilege tests covering both apps. |
