# Shared Backend Contract v2 (POS ⇄ Inventory)

**Both applications use this one Supabase project and these migrations.** Neither app
may create its own copy of any table below, keep its own stock counter, or write a
stock quantity except through the functions listed here. Change this contract only by
adding a new migration in `supabase/migrations/` and updating this document in the
same commit.

## 1. Ownership

| Object | Owner (writes) | Reader |
|---|---|---|
| tenants, business_profiles, tenant_settings, locations, registers | shared (settings.manage) | both |
| users, permissions, role_permissions, user_permission_overrides | shared (employees.manage / owner) | both |
| product_categories, products | shared (products.manage) — usually Inventory | both |
| product_costs | Inventory (receiving, `product_cost_change`, `product_set_cost`, import) | users with `products.view_cost` |
| product_cost_history | append-only; written by a trigger on `product_costs` | users with `products.view_cost` |
| inventory | **nobody directly** — only `apply_stock_movement()` via business functions | both |
| inventory_movements | append-only; written by `apply_stock_movement()` | `inventory.view_movements` |
| sales, sale_items, payments | POS (`pos_create_sale`) | POS; Inventory analytics |
| cancellations, refunds, refund_items | POS (`sale_cancel`, `refund_request`) | both |
| shifts, cash_movements, cash_reconciliations, expenses | POS | POS |
| approval_requests, approval_actions | shared queue | both |
| audit_logs, alerts | append-only / shared | both |
| suppliers, product_suppliers, purchase_orders, goods_receipts, supplier_payments, supplier_returns, stock_counts, stock_count_entries, stock_adjustments, damaged_goods (+ items) | Inventory app, through its RPCs (§8) | Inventory |

## 2. Identifiers and types

- Primary keys: `uuid` (`gen_random_uuid()`); every business table has `tenant_id uuid`.
- Cross-table foreign keys include `tenant_id` (`(tenant_id, x_id) → (tenant_id, id)`),
  so a row can never point at another business's row.
- Money `numeric(14,2)`, quantity `numeric(14,3)`, cost `numeric(14,4)`, rates
  `numeric(5,2)`. Never floating point. PostgREST returns numerics as JSON numbers;
  the apps convert with `decimal.js` (`packages/shared/src/money.ts`).
- Time: `timestamptz`, set by the database. Business day boundaries: Asia/Kolkata.
- SKU unique per tenant (case-insensitive); barcode unique per tenant when present.

## 3. Identity and permissions

- A Supabase Auth user has exactly one row in `public.users` (tenant, role, status).
- `current_tenant_id()` and `has_permission(key)` derive everything from the JWT.
- Roles: `owner, admin, manager, supervisor, accountant, cashier, inventory_manager,
  stock_operator`. Permission keys: see `public.permissions` / `packages/shared/src/permissions.ts`.
- `my_permissions()` returns the caller's effective permission list (for menus).
- Users are never deleted (`status`: active / suspended / deactivated).

## 4. Stock model

| Column | Meaning |
|---|---|
| `qty_on_hand` | sellable physical units at the location |
| `qty_reserved` | part of on-hand held back (not sellable) |
| `qty_available` | generated: `qty_on_hand − qty_reserved` — what POS may sell |
| `qty_damaged` | damaged / unsellable units, **not** part of on-hand |
| `qty_pending_inspection` | returned units awaiting inspection, not part of on-hand |

`CHECK`s forbid negative buckets and `reserved > on_hand`.

### Movement types (`public.movement_type`)

| Type | Bucket | Sign | Written by |
|---|---|---|---|
| opening_stock | on_hand | + | Inventory (`inventory_set_opening_stock`) |
| purchase_receipt | on_hand | + | Inventory (goods receiving) |
| sale | on_hand | − | POS (`pos_create_sale`), unique per sale item |
| sale_cancellation | on_hand | + | POS, unique per sale item, `reverses_movement_id` = the sale movement |
| customer_return_restock / _damaged / _inspection | on_hand / damaged / pending_inspection | + | POS refunds |
| inspection_release, damage_writeoff, damaged_disposal | paired bucket moves (`group_id`) | ± | Inventory |
| adjustment_increase / adjustment_decrease / count_adjustment | on_hand | ± | Inventory (approved) |
| supplier_return | on_hand | − | Inventory |
| reservation / reservation_release | reserved | ± | either |
| transfer_out / transfer_in | on_hand | ± | Inventory (future multi-location) |
| correction_reversal | any | ± | Inventory, `reverses_movement_id` required |

Every movement row stores previous and resulting quantity of its bucket, unit cost
(the actual cost for purchase receipts and costed opening stock, otherwise the weighted average
at the time; readable only through the `inventory_movement_costs` view), reference type/id/number, user and time.
`inventory_movements` rejects UPDATE, DELETE and TRUNCATE.

### The stock primitive (internal)

```
apply_stock_movement(tenant, location, product, type, bucket, quantity, …references) → inventory_movements
lock_inventory_rows(location, product_ids[])   -- FOR UPDATE ordered by product_id
```
Not executable by clients. Every new Inventory function must: check permission with
`require_permission(...)`, lock rows with `lock_inventory_rows` **before** reading
quantities, then call `apply_stock_movement` for each change, inside one function
(= one transaction). Lock order: inventory rows → document sequence → other rows.

## 5. Client API (RPC) — the complete list a browser may call

| Function | Purpose |
|---|---|
| `my_permissions()`, `current_tenant_id()`, `has_permission(key)` | identity |
| `pos_create_sale(payload)` | the only way to create a bill (idempotent on `client_txn_id`) |
| `sale_document(sale_id)` | invoice data |
| `calc_bill(...)` | pure bill calculation (parity with `packages/shared/src/tax.ts`) |
| `sale_cancel`, `refund_preview`, `refund_request`, `discount_request` | reversals and approvals |
| `approval_decide`, `approval_cancel`, `alert_resolve` | queue |
| `shift_start`, `shift_summary`, `shift_close`, `cash_record_movement` | cash |
| `expense_create`, `expense_update`, `expense_void` | expenses |
| `pos_record_offline_rejection`, `pos_resolve_offline_rejection` | offline sync |
| `inventory_set_opening_stock`, `product_set_cost` | initial stock and cost (`product_set_cost` raises `APPROVAL_REQUIRED` when the caller's cost change needs approval; use `product_cost_change`) |
| `product_import`, `product_suppliers_set`, `product_cost_change` | Inventory: products |
| `purchase_order_save`, `purchase_order_set_status`, `receiving_open_orders`, `receiving_order_lines`, `goods_receipt_create`, `goods_receipt_record_payment`, `supplier_return_create` | Inventory: purchasing and receiving |
| `stock_adjustment_request`, `damage_report`, `damaged_dispose`, `inspection_release` | Inventory: stock changes |
| `stock_count_start`, `stock_count_record`, `stock_count_resolve`, `stock_count_submit`, `stock_count_cancel` | Inventory: physical counts |
| `inventory_overview`, `inventory_product_analytics`, `inventory_valuation`, `inventory_refresh_alerts`, `report_supplier_summary` | Inventory: dashboards, analytics, valuation |
| `admin_register_employee`, `admin_update_employee`, `admin_set_employee_status`, `admin_change_permissions`, `owner_set_role_permission`, `update_my_profile`, `log_login_success` | people |
| `report_summary`, `report_timeseries`, `report_employee_performance`, `report_product_performance`, `report_expense_breakdown`, `report_operational_status` | reporting |

`tests/privileges.test.ts` fails if any other function becomes callable. New functions
are added to that allowlist in the same commit as their migration.

Service-role only: `bootstrap_tenant`, `log_login_failure`.

### Errors

Functions raise `message = '<CODE>'` (e.g. `INSUFFICIENT_STOCK`, `PERMISSION_DENIED`)
with JSON or text in `details`. The shared `toApiError()` maps codes to messages.

## 6. Approvals

`approval_requests.type` already includes the Inventory types (`stock_adjustment`,
`damage_writeoff`, `stock_count_variance`, `supplier_return`, `cost_change`).
`approval_decide()` applies an approved request by calling
`public.approval_apply_<type>(approval_requests) returns jsonb` if it exists — the
Inventory app adds those functions; it does not edit `approval_decide`. If the applier
raises an error, the decision is rolled back and the request stays pending.
Nobody approves their own request except the owner.

## 7. Realtime

`inventory`, `products`, `sales`, `stock_counts` and `stock_count_items` are in the `supabase_realtime` publication. RLS
applies to realtime. Apps treat events as "something changed — refetch"; displayed
figures always come from a fresh query. A client **must** authorise the realtime socket with the signed-in user's
access token before subscribing (`authorizeRealtime()` in each app's
`lib/supabase/client.ts`). Without it the socket joins as `anon`, RLS hides every row, and
no event is ever delivered.

## 8. Inventory application objects (migrations 0011–0014)

Tables: `suppliers`, `product_suppliers`, `purchase_orders`, `purchase_order_items`,
`goods_receipts`, `goods_receipt_items`, `supplier_payments`, `supplier_returns`,
`supplier_return_items`, `stock_adjustments`, `damaged_goods`, `stock_counts`,
`stock_count_items`, `stock_count_entries`, `product_cost_history`. Document rows are
never deleted (draft purchase-order lines excepted); clients write them only through
the RPCs in §5. Purchase documents are visible only with `purchases.manage`; receiving
staff use `receiving_*`, which return no costs.

Rules every caller can rely on:

- **Stock rises only on receipt.** Creating or placing a purchase order writes no
  movement. `goods_receipt_create` adds accepted units only (received − rejected), is
  idempotent on `client_txn_id`, and refuses receiving more than was ordered.
- **Valuation: perpetual weighted average.** On each receipt
  `new_avg = (Q × avg + q × c) / (Q + q)` with Q = all physical units of the product
  (on hand + damaged + pending inspection, all locations); if Q ≤ 0 the new average is c.
  Every change to `product_costs.average_cost` is appended to `product_cost_history`
  with its source (`product_created`, `opening_stock`, `purchase_receipt`, `import`,
  `manual`, `approval`). Historical valuation = ledger quantities at the moment ×
  the cost in force at that moment.
- **Approvals** (`stock_adjustment`, `damage_writeoff`, `stock_count_variance`,
  `supplier_return`, `cost_change`): the owner never needs one; a user without
  `approvals.decide` always does; an approver needs one above
  `stock_adjustment_approval_qty` / `damage_writeoff_approval_value` (0 = always), or
  when `supplier_return_requires_approval` / `cost_change_requires_approval` is on.
  Rejection or cancellation changes no stock.
- **Counts are movement-aware.** A line's system quantity is the on-hand quantity at the
  moment it was counted, rebuilt from the ledger, so sales during a count are not
  reported as losses; the correction applied is `counted − system`. A product is in at
  most one open count and cannot be adjusted meanwhile. Count entries are idempotent
  by `entry_id`; a different quantity from a different person is a conflict to settle,
  never an overwrite.
- **Money is permission-gated.** Costs and values need `products.view_cost` or
  `inventory.valuation`; revenue in analytics needs `reports.financial` or
  `inventory.valuation`.

Settings added to `tenant_settings`: `supplier_return_requires_approval`,
`cost_change_requires_approval`, `reorder_cover_days`, `unusual_sales_multiplier`.
Storage buckets (private, per-tenant folder): `purchase-invoices`, `damage-photos`.
