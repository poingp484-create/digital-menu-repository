# Integration: POS and Inventory

How the two applications work together, as built and tested. The design and the reasons
behind it are in [05-INVENTORY-ARCHITECTURE.md](05-INVENTORY-ARCHITECTURE.md). Table and
function contracts are in [02-SHARED-CONTRACT.md](02-SHARED-CONTRACT.md).

## One database, no synchronisation layer

Both apps are clients of **one** Supabase project. They share tables, accounts, roles, RLS
policies and database functions. Nothing is copied between them, so there is no sync job,
queue, webhook or second stock figure that could drift.

| Data | Owner of the rules | Used by |
|---|---|---|
| Products, categories, prices, GST | shared tables | POS sells them; Inventory manages them (either app can edit, with permission) |
| Stock (`inventory`) | database functions only | POS checks and deducts it; Inventory shows and changes it |
| Stock ledger (`inventory_movements`) | append-only, written in the same transaction as every stock change | both |
| Sales, refunds, cancellations | POS functions | Inventory reads them for analytics; never re-enters them |
| Suppliers, purchase orders, receipts, counts, damage, adjustments | Inventory functions | POS shows the resulting stock |
| Approvals, alerts, audit log, employees | shared tables and functions | both apps list and decide approvals |

## Flows

| Event | What happens in the database (one transaction) | Seen in the other app |
|---|---|---|
| POS sale | `pos_create_sale` locks the stock rows, checks availability, deducts, and writes one `sale` movement per line (unique per sale item, so a retry cannot deduct twice) | Inventory product pages and the overview update live; movements, analytics and low-stock alerts include it |
| POS offline sale | Kept on the device; on reconnect it goes through `pos_create_sale` with its `client_txn_id`, exactly once | Same as a sale, at the moment it syncs |
| POS cancellation | Reverses each sale movement once (`sale_cancellation`) | Stock goes back up; the ledger shows the reversal |
| POS refund | Goods **not returned**: no stock change. **Returned sellable** → `customer_return_restock` (+sellable). **Returned damaged** → `customer_return_damaged` (+damaged, never sold). **Hold for inspection** → `customer_return_inspection` | Inventory shows the units in the matching bucket; *Inspect returned units* releases inspected units to sellable or damaged |
| Product created or imported in Inventory | Row in `products` (+ opening stock movement) | Appears in POS billing search immediately (tested in the browser) |
| Purchase order placed | Order rows only; **no stock change** | Nothing changes in the POS |
| Goods received | Accepted units: `purchase_receipt` movement, average cost update; rejected units: recorded on the receipt only | POS can sell the accepted units at once |
| Adjustment, count correction, damage | Applied immediately within the limits, otherwise after approval; always as movements | POS stock checks use the new quantity on the next sale (tested) |

## Live updates

- Both apps subscribe to Supabase Realtime (`postgres_changes`) on `inventory`, `products`,
  `sales`, `stock_counts` and `stock_count_items`, which the migrations add to the
  `supabase_realtime` publication.
- The socket is **authorised with the signed-in user's token** before subscribing
  (`authorizeRealtime` in each app's `lib/supabase/client.ts`). RLS applies to realtime events,
  so each user receives only their own business's rows. Without the token, nothing is delivered.
- An event only triggers a re-read (`router.refresh()` in Inventory; a row refresh in POS
  billing). Displayed numbers always come from a fresh, permission-checked query, never from
  the event itself.
- If realtime is unavailable, nothing is wrong with the data: the indicator shows *Not live*
  and a reload shows current figures. Stock checks at the moment of sale are always done in
  the database, so a stale screen can never cause overselling.

## Duplicate and failure protection

| Risk | Protection |
|---|---|
| A sale sent twice (retry, offline replay) | `client_txn_id` unique per business; one ledger row per sale item |
| A receipt or supplier return submitted twice | `client_txn_id` on the document; the replay returns the original |
| A count entry synced twice from a device | Device `entry_id`; the replay is reported as a duplicate |
| Two counters disagree | Marked as a conflict; a manager settles it before the count can be submitted |
| A sale during a count | The count compares with the stock **at counting time**; later sales are not losses |
| Two tills selling the last unit | Row locks in a fixed order; exactly one succeeds (tested) |
| An approval applied twice | Each request is applied once, re-checked when carried out |

## Tests that prove the integration

- `tests/inventory_stock.test.ts` → *POS integration*: 100 − 2 − 1 − 4 = 93 with a replay that
  deducts nothing; a product created in Inventory is sellable in the POS; an adjustment is what
  the POS sells against; a change reaches a signed-in client through Realtime.
- `tests/e2e/inventory.mjs`, in a real browser against both production builds: a sale in the
  POS UI changes the open Inventory page without a reload, and the database shows one
  deduction; a product imported in Inventory is found by POS billing search.

## Changing the shared database

1. Every change is a new file in `supabase/migrations/`. Never edit the hosted schema by hand.
2. A new client-callable function must be granted explicitly and added to
   `tests/privileges.test.ts`, or that test fails.
3. Migrations only add or extend, so the app version already deployed keeps working while the
   other app is updated.
4. Regenerate `packages/shared/src/database.types.ts` (`npx supabase gen types typescript
   --local --schema public`) and type-check **both** apps.
