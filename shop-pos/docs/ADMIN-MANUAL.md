# ShopPOS — Owner / administrator manual

Open the dashboard from the **ShopPOS Server** icon (or tray icon → *Open owner dashboard*). Sign in with your
username and password. The dashboard signs you out after 15 minutes without use (configurable).

Roles:
- **Owner** – everything, including security settings, backups and restore.
- **Administrator / manager** – dashboard, approvals, employees, reports; not restore or security settings.
- **Cashier** – billing screen only; can never sign in to the dashboard.

## Overview
Choose a period: Today, Yesterday, Last 7 days, Last 30 days, This month, This year, or Custom dates. Each figure is
compared with the previous period of the same length (▲/▼ %).

Figures: total sales (what customers paid, after discounts), transactions, average bill, net sales after refunds,
discounts given, cash / UPI / card collections, expenses,
opening cash, **expected closing cash**, counted cash, discrepancy, employee activity, sales by hour/day/month,
payment mix, alerts (refunds waiting for approval, low stock, cash differences, failed logins) and the latest bills.
It refreshes every 10 seconds, so bills from all counters appear live.

### How expected cash is calculated
```
Expected cash = Opening cash
              + cash received from customers − change given
              − cash expenses paid from the drawer − cash withdrawals
              + cash deposits/top-ups
              − approved cash refunds
```
UPI and card payments are **not** in the drawer, so they are not included.
Example: opening ₹10,000 + cash sale ₹1,550 (customer gave ₹1,600, change ₹50) − tea expense ₹500 = **₹11,050**.

## Transactions
Search all bills by date, bill number, employee, payment method or counter. Open a bill to see items, payments,
GST, refunds, print history (original and duplicates) and to print. Bills can never be edited or deleted.

## Approvals
Refunds and cancellations requested by employees wait here. **Approve** or **Reject** with a note. A cash refund
is taken from the drawer of the counter where it was requested; that drawer must be open with enough cash.
A decided request cannot be changed.

## Cash & drawers
Each counter has a drawer session: opened with an opening count, closed with an actual count. You see:
expected vs counted cash and the **discrepancy** (an alert is raised above the limit set in Settings → Security,
default ₹100). Record **withdrawals** (e.g. cash taken to the bank) and **deposits** (top-ups) with a reason —
every movement is logged with time, person and reason, and can never be overwritten. Closed sessions are final.

## Creditors (customers who pay later)
- **Selling on credit:** on the billing screen choose **Credit** as the payment method and pick or add the customer. For part now and the rest later, use **Split…** with Credit for the rest. The receipt shows the customer's name and the balance due.
- **Creditors page:** every customer with the total pending. Click one to see each bill with its total, what was paid later and what is pending; click a bill to open it. **Change name or phone** renames the customer.
- **Receive payment** settles the oldest bill first; **Pay this bill** settles one bill. Cash put into a drawer is added to that drawer's expected cash; cash "kept outside the drawers" is not.
- A payment entered by mistake can be cancelled with a reason, until the drawer it went into is closed. Payments are never deleted.
- **Refunds:** choose "Credit" to lower what the customer owes, or another method to return money they already paid.
- Credit counts as a sale on the day of the bill, but never as money received.
- **Employees** cannot use credit until you tick "Sell on credit…" for them in Employees → Edit.

## Jarvis, the assistant
Press **Ask Jarvis** (or `Ctrl+J`) on any dashboard page and type what you need. Examples: *Add product Blue Pen price 10 cost 6 stock 100* · *Check my SKU codes* · *Change price of Blue Pen to 12* · *Add 50 to stock of Blue Pen* · *Ramesh paid 500 by UPI* · *Who owes me money?* · *Sales this month* · *Make a backup*. Type *help* for the full list.
- A new product or credit customer is added straight away when everything needed is clear, with an **Undo** button. Every other change waits until you press the button or type *yes*.
- **Check my SKU codes** lists all codes in number order and marks look-alikes, skipped numbers, the same product entered twice and codes that do not fit, and can correct badly written ones.
- It runs on this computer without internet and sends nothing out. It understands shop requests in English; it is not a general AI, so it cannot chat about other things.
- Only the owner and administrators have it. Everything it changes is checked and written to the audit log like any other change.

## Expenses
Record expenses by category, payment method, and whether the cash came out of a drawer. Attach a photo or PDF of
the receipt. Mistakes are **voided** with a reason (kept in the record), never deleted.

## Inventory
Products: name, SKU, barcode, category, HSN code, GST rate, price inclusive/exclusive of GST, cost, stock,
low‑stock level, unit. **Add stock** on a product: add or remove a quantity, or set the counted quantity, with a
reason. **Purchases** from suppliers increase stock. Every change is in the stock history. Sales reduce stock and
approved item refunds return it.

**Import existing stock…** loads many products at once:
1. Download the Excel template, or use your own sheet. Recognised columns: Product name (or Item, Name), Selling price
   (or MRP, Price, Rate), Stock (or Qty, Quantity), and optionally SKU, Barcode, Category, Unit, Cost, GST %, HSN,
   Price includes GST (Yes/No), Low stock alert. Title rows above the headings are fine; other columns are ignored.
   Only **Product name** is required. A plain product list (SKU + name, no prices yet) imports too: those products
   are created with **no price** and 0 stock, shown as **Not set**, and billing refuses them until a price is set.
2. Choose the file (Excel .xlsx or CSV), or select the rows in Excel including the heading row, copy and paste.
   An Excel file with **several sheets** (e.g. "Page 1", "Page 2"…) is read completely; each sheet needs its heading
   row. Sheets without product headings (notes) are skipped and listed. The check shows the sheet and row of each product.
   Products may share a **name** (sizes or kinds at different prices, e.g. *Birthday cap* ₹30 and ₹40) as long as each
   has its **own SKU**; billing search then lists them by price with their SKU.
3. Choose what happens to products already in ShopPOS (matched by SKU, then barcode, then exact name):
   **add the quantity** to their stock, or **replace** their stock with the counted quantity. Their prices are not changed.
4. Press **Check**. Every row shows what will happen, and any problem is explained (missing price, wrong number,
   same product twice…). **Import** is possible only when no row has a problem, and then everything is saved at once.

**Fill in prices & stock** (Inventory) shows one row per product, in SKU order, with boxes for cost price
(optional), selling price and stock in the shop now. Type, press **Enter** to save that row and jump to the next
product's selling price, or press **Save … changed** to save every changed row. Tick **Only products with no price
yet** (on by default when some are missing) to see just those; **No price yet (N)** on the Inventory page filters the
main list the same way. The first stock entered is recorded as opening stock, later changes as adjustments; price
and stock changes are in the audit log.
**Delete** removes a product you no longer sell from Inventory, billing search and barcode scanning, after asking
(and warning if it still has stock). Past bills, purchases and its stock history are kept unchanged, as they must
be; its SKU and barcode become free for another product. Tick **Show deleted** to see deleted products and
**Restore** one (if its SKU or barcode has been reused meanwhile, ShopPOS says which product uses it). Deleting and
restoring are recorded in the audit log.

New products without an SKU get one automatically (P00001…). Imports are in the stock history and the audit log.
Old .xls files must be saved as .xlsx or CSV first.

## Employees
Add employees (name, code, PIN, role). Choose permissions for each cashier: itemised billing, discounts, refund
requests, reprinting, opening/closing the drawer, cash payouts, viewing stock. You can reset a PIN, unlock a locked
account, end a forgotten shift, disable an employee (their history stays) and view their activity and attendance.

## Reports and exports
Daily / weekly / monthly / yearly sales, transactions, employee performance, payment methods, expenses, cash
sessions, inventory valuation, stock movements, refunds, GST summary (CGST/SGST/IGST by rate and HSN), attendance
and audit log. Export each as **PDF, Excel (.xlsx), CSV**, or print. Exports protect against spreadsheet formula injection.

## Audit & security
Every important action (logins, sales, refunds, cash movements, setting changes, backups…) is written to an audit
log that cannot be edited. Bills and the audit log are linked by a tamper‑evident hash chain. **Run check now**
(integrity check) verifies the database file, both chains and that no bill numbers are missing.

## Settings
- **Shop & GST** – shop details, GSTIN, state. Without GST registration, receipts are plain receipts (no tax lines).
- **Billing** – bill prefix, rounding of itemised bills to the rupee, GST rate included in quick bills, cashier discount limit.
- **Receipt** – header/footer text and options, with preview.
- **Printer (this computer)** – printers are set up per computer; see the printer guide.
- **Payment methods** – add/enable/disable methods (cash, UPI, card and others).
- **UPI QR** (owner only) – the shop's UPI ID and the name customers see. With it, the billing screen shows a QR code for
  the exact amount when UPI is chosen, and cashiers can **Print bill with UPI QR** before the customer pays. A ₹1 test QR
  is shown so you can check the ID with your own phone before saving. Only the owner can change the UPI ID, because it
  decides which account customers pay into; every change is in the audit log, and so is every QR bill printed
  (*bill.upi_qr_printed*). ShopPOS does not check with the bank whether money arrived: cashiers must confirm on the
  shop's UPI app or soundbox before pressing Complete.
- **Counters & devices** – counters (registers), *Connect a new computer* (pairing code), rename or remove devices.
- **Backups** – see [Backup and recovery](BACKUP-AND-RECOVERY.md).
- **Security** – screen lock and sign‑out times, maximum session length, discrepancy alert limit (owner only), change your
  password, and (owner) create a new **recovery key** for a forgotten owner password.
- **Network & about** – server address for counters, data folder, version.

## Daily routine (suggested)
1. Morning: counters open drawers with the counted opening cash.
2. During the day: check Approvals when the badge shows a number.
3. Evening: each counter **closes the drawer** with a count; review discrepancies on Cash & drawers.
4. Weekly: copy the latest backup to a USB drive (Settings → Backups → Download).
