# Inventory manual

The Inventory app (for example `https://stock.yourshop.in`, or http://localhost:3001 locally)
manages purchasing, receiving, stock counts, damaged goods, valuation and reports. It uses
**the same database and the same sign-in** as the POS:

- A POS sale reduces stock immediately. Nobody re-enters sales in Inventory.
- A product created or changed in Inventory is what the POS sells.
- Stock changes only through recorded **movements** (sale, receipt, adjustment, count,
  damage, return). Movements are never edited or deleted; a mistake is corrected with a new,
  opposite movement.

What you see depends on your role. Part 1 is for owners, administrators and inventory
managers. Part 2 is for stock operators and staff who receive deliveries.

---

## Part 1: owners, administrators and inventory managers

### First setup

1. **Settings → Inventory rules** (owner or admin):
   - *Stock adjustments and count differences: approval above (units).* Larger changes wait
     for an approver. 0 means every change needs approval.
   - *Damaged, expired or lost goods: approval above (₹ at cost).*
   - *Returns to suppliers need approval* and *Manual changes to a product's average cost need
     approval*.
   - *Keep stock for (days of average sales)*: used for reorder suggestions.
   - *Unusual sales alert*: today's units above this multiple of the 28-day daily average.

   The owner's own actions never wait for approval. Anyone without the *approve* permission
   always waits. Nobody can approve their own request.
2. **Settings → Roles** (or **Employees & Permissions**): check what each role may do. Who
   may see purchase costs and stock value is a separate permission. Give it only to people
   who need it.
3. **Categories:** build the category tree (for example Grocery → Oils). Categories are retired,
   not deleted.
4. **Suppliers → New supplier:** name, contact, state and GSTIN. A GSTIN is checked for its
   format, and its first two digits must match the state.
5. **Products:** per product, set the minimum stock and reorder quantity. To load many
   products at once, use **Products → Import** (next section).
6. Do a **full stock count** (see *Stock counting*) to confirm the opening stock.

### Importing products (CSV or Excel)

1. **Products → Import → Download template.** Fill one row per product. *sku*, *name* and
   *selling_price* are required. *cost*, *opening_stock* and *supplier* are accepted only from
   people allowed to set them.
2. Upload the file. Nothing is saved yet: every row is checked and you see a preview.
3. If any row is wrong, the **Error report** lists the spreadsheet row, the column and the
   problem. Nothing is imported until every row is valid: fix the file and upload it again.
4. When the file is clean, press **Import**. New categories are created as listed.

### Purchasing

1. **Purchases → New purchase order:** choose the supplier, then scan or search products.
   The last purchase cost is filled in. Check quantity, cost (excluding GST) and GST rate.
2. **Save draft** keeps it editable. **Save and place order** sends it.
   **Placing an order does not change stock.** Stock rises only when goods are received.
3. From **Low Stock**, tick products and press **Create purchase order** to start an order
   that is already filled in with the suggested quantities.
4. An order shows what is ordered, received, rejected and still due. Under the **⋯** menu:
   - **Cancel** an order with no deliveries.
   - **Close** an order after at least one delivery, when nothing more will come. A reason
     is required.

### Receiving goods

**Goods Receiving** lists orders waiting for delivery. Press **Receive** on the order:

1. Enter the supplier's invoice number and date, and attach a photo or PDF of the invoice
   (optional, up to 10 MB).
2. Count what arrived. Each scan adds 1 to that product's *Delivered*. You can also type the
   quantity, or press **Everything due arrived**.
3. If some units are damaged or wrong, enter them as **Rejected** with a reason. Rejected
   units never enter stock.
4. **Record receipt.** Accepted units are added to sellable stock, the product's weighted
   average cost is updated, and the order becomes *partially received* or *received*.

A delivery without an order: **Goods Receiving → Receive without an order** (needs purchase
and cost permissions).

A receipt shows its total for the accepted units. **Record payment** records what was paid
to the supplier (part or full). The receipt then shows *unpaid*, *partial* or *paid*.

**Returning goods to a supplier:** open the supplier and use **Return goods**. Sellable
stock goes down and a credit at average cost is recorded. Depending on the setting, it may
first wait for approval.

### Stock counting

1. **Stock Counting → Start a count:** a category, chosen products, or every tracked product.
2. Staff count on their phones or tablets (Part 2). Progress, differences and conflicts show
   live on the count page.
3. **Conflicts:** if two people entered different numbers for the same product, press
   **Settle conflict**, enter the correct quantity and how it was settled.
4. **Review and submit:** each difference needs a short explanation. Matching products close.
   Differences become count corrections in the ledger, or wait for approval if above the
   limit. Products not counted keep their stock.

The POS keeps selling during a count. A sale made after a product was counted is **not**
treated as missing stock.

### Adjustments, damage and returns

On a product page (**Inventory →** product), the **Stock actions** menu offers:

- **Adjust stock:** enter the correct quantity or a change (+5, −2), a reason (correction,
  found, missing, theft, data entry error, other) and an explanation.
- **Report damaged, expired or lost:** damaged and expired units move to *damaged* stock (not
  sellable); lost units leave stock. Add up to 5 photos.
- **Inspect returned units:** customer returns marked *for inspection* in the POS wait here
  until you release them to sellable or damaged stock.
- **Dispose of damaged units:** removes damaged stock that has been thrown away or sent back.

### Approvals

**Approvals** lists adjustments, damage reports, count differences, supplier returns and cost
changes that wait for a decision. Nothing changes until a request is approved; a rejected
request changes nothing. Each decision is logged.

### Watching stock

- **Overview:** units on hand, low and out of stock, sold and received, open orders. Money is
  shown in three separate figures:
  - *stock value at purchase cost* (on hand × weighted average cost);
  - *potential selling value*, which is **not** profit and not yet earned;
  - *damaged stock at cost*, kept apart from sellable stock.
- **Inventory:** every product with sellable, reserved, damaged and for-inspection stock.
  Product pages show **Live** and update by themselves when the POS sells.
- **Stock Movements:** the full ledger with filters. Every change has who, when, why and a
  reference to the sale, receipt, count or report.
- **Low Stock:** products at or below their minimum, or expected to run out within the cover
  days, with a suggested quantity. The assumptions behind each suggestion are listed.
- **Alerts:** low stock, out of stock, overdue deliveries, unusual sales and stock
  discrepancies. Resolve an alert once you have dealt with it.
- **Product Analytics:** units sold, revenue (with permission), days of stock, last sold,
  fast and slow movers. The page lists the assumptions used.
- **Inventory Valuation:** value now or **as at** a past date, by product and category, at
  weighted average cost. Only goods receipts, opening stock, imports with a cost and approved
  cost changes change the average.

### Reports and exports

**Reports** offers stock, low stock, movements, valuation, analytics, purchases, receipts,
suppliers, damaged goods, adjustments, counts and products. Each downloads as **PDF**,
**Excel** or **CSV** for the chosen period, and each needs the same permission as its screen.

---

## Part 2: stock operators and receiving staff

(Receiving staff are people whose role, or personal permissions, include *receive goods*.)

Sign in with the email and temporary password your manager gave you. The first time, you
must choose your own password (at least 10 characters, letters and a number).

You see only what your role allows. Purchase costs and stock values are not shown to you.

### Scanning

Any USB or Bluetooth barcode scanner works: click the **Scan or search** box and scan. On
phones and tablets whose browser supports it, the camera button scans with the camera.

### Counting stock

1. Open **Stock Counting** and the count your manager started.
2. Scan a product (or type in **Filter lines**) to jump to its line. Enter the number you
   counted and press **Save** or Enter.
3. **No connection?** Keep counting. Entries are kept on your device and the page shows
   *offline*. They are sent automatically when the connection returns (or press
   **Sync now**). Each entry is sent only once.

   Open the count page **while you still have a connection**: a page that was never opened
   cannot be loaded offline.
4. If someone else counted the same product differently, the line shows a conflict. Your
   manager settles it.
5. **Not synced** lists any entry the server refused, with the reason. Tell your manager
   before removing it from your device.

### Reporting damaged, expired or lost goods

Open the product (**Inventory**), then **Stock actions → Report damaged, expired or lost**.
Enter the quantity and what you found, and add photos. Above the business's limit, the report
waits for approval and stock changes only once it is approved.

### Correcting stock

**Stock actions → Adjust stock**, with a reason and an explanation. Your adjustment usually
waits for approval. Stock changes only when it is approved; until then the product page shows it as
*Waiting for approval*.

### Receiving deliveries (receiving staff)

**Goods Receiving → Receive** on the order. Scan each item as you unpack it: every scan adds
1. Enter damaged or wrong items as **Rejected** with a reason, then **Record receipt**. You do
not see or change prices.
