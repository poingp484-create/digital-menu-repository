# Owner and administrator manual

This manual is for the owner, administrators and managers. Cashiers have their own
[Cashier manual](MANUAL-CASHIER.md). What you see depends on your role: the owner sees
everything, and other roles see what **Settings → Roles & permissions** allows.

Purchasing, receiving, stock counts, damaged goods and valuation are in the **Inventory app**,
which uses the same sign-in and the same data: see the [Inventory manual](MANUAL-INVENTORY.md).

## First day setup

1. **Settings → Business:**
   - Legal name, address and **state**. The state decides CGST + SGST or IGST.
   - **GSTIN**. Its first two digits must match the state.
   - Invoice and credit-note prefixes, rounding, and the invoice footer.

   Each invoice keeps the business details it was issued with. Changing them later does not
   alter past invoices.
2. **Settings → Billing rules:**
   - **Discount needing approval (%):** a larger discount needs a manager.
   - **Managers may refund without a second approval up to (₹):** larger refunds and
     cancellations need a second person. Cashiers' requests always need approval. The
     owner's never do.
   - **Cash difference tolerance (₹):** larger drawer differences need an explanation and
     approval.
   - **Require an open shift to bill.** Recommended: every bill is then tied to a counted drawer.
   - **Allow billing while offline**, and what to sell offline. *Only items the device last
     saw in stock* is safer than *Any item*, which the server may reject when it syncs.
3. **Settings → Counters:** one per till or device.
4. **Settings → Payment methods:** cash, UPI, card and others. Tick *Needs a reference number*
   for UPI and card if you want the transaction ID recorded.
5. **Products:** for each product, enter:
   - SKU and barcode;
   - HSN/SAC code and GST rate;
   - whether the price includes tax;
   - unit;
   - cost (hidden from cashiers);
   - low-stock level and opening stock.
6. **Employees:** add staff with a role and employee code.
   - The temporary password is shown **once**. Give it to the person privately.
   - At first sign-in they must choose their own password.

## Daily overview

**Overview** shows sales, profit, bills, average bill, payments by method, top products, staff
performance, expenses, stock value and anything that needs attention. Use the date filter at the
top: Today, Yesterday, Last 7 days, Last 30 days, This month, Last month, or Custom. Each figure
is compared with the previous period of the same length.

## Sales and bills

- **Transactions** lists every bill. Filter by date, status, cashier and online/offline, or
  search by invoice number, customer or phone. Export to CSV or Excel.
- Open a bill to see its lines, taxes and payments, and to **Print** (A4 or thermal) or
  download a **PDF**.
- **Refund:** choose the lines and quantities, the refund method, and whether the goods came
  back.
  - Goods not returned: stock does not change.
  - Returned and sellable: stock goes back up, for the accepted quantity only.
  - Returned damaged: recorded as damaged stock, never sold again.

  A credit note number is issued.
- **Cancel** reverses a whole bill and its stock movements exactly once. A bill that has
  already been partly refunded cannot be cancelled; refund the rest instead.
- Nothing is ever deleted. Every refund and cancellation is in the Activity Logs.

## Shifts and cash

- **Shifts** lists all shifts. **Reconciliation** shows each closed shift as opening cash +
  cash sales − cash refunds − drawer expenses − withdrawals + deposits = expected cash, then
  what was counted, and the difference.
- Cashiers count their drawer **without seeing the expected amount**. A difference above the
  tolerance needs their explanation and goes to **Approvals**.
- **Cash Management:** record cash **withdrawn** from or **added** to a drawer during a shift.

## Expenses

Staff record expenses with a category and an optional receipt photo or PDF. Managers with
expense rights see all expenses, can edit them (the history is kept) and can **void** them.
Expenses are never deleted.

## Approvals

**Approvals** lists requests waiting for a decision:
- discounts above the limit;
- refunds and cancellations;
- cash differences;
- permission changes by admins (if that setting is on).

Approve, or reject with a reason. Cash differences are *disputed* rather than rejected,
because the counted money is a fact. You cannot approve your own request. An approved
discount can be used once only.

## Reports

**Reports** has tabs for Summary, Sales, Products, Employees, Expenses and GST. Choose a period
and download **PDF**, **Excel** or **CSV**.

- The **GST** tab shows taxable value and tax by rate, net of credit notes, an HSN summary,
  B2B invoices (customers with a GSTIN) and document counts. Give it to your accountant.
  It does not file returns.
- Profit uses the cost price recorded on each sale line.

## Employees and permissions

- **Employees:** add staff, change roles, suspend (access ends immediately) and **reset
  passwords**. A reset gives a new temporary password. Managers can reset staff passwords.
  Only the owner can reset an admin's.
- **Settings → Roles & permissions** (owner only): turn individual permissions on or off per
  role. Sensitive permissions ask for confirmation. Keep cashiers without financial
  permissions.

## Activity logs and alerts

- **Activity Logs:** who did what and when, with before/after values. Filter by area and person.
- **Alerts:**
  - low stock;
  - large cash differences;
  - offline bills synced late or at an old price;
  - **offline bills that were refused**, for example when the item sold out on another
    counter while this one was offline.

  A refused offline bill is kept, never deleted. Settle it with the customer, then mark it
  resolved with a note.

## Inventory overview

**Inventory Overview** shows stock on hand, low and out-of-stock items, and the stock value at
cost. Full stock management (purchases, suppliers, counts, adjustments) is in the separate
Inventory application.

## Good practice

- Give each person their own account. Never share the owner's account.
- Suspend leavers on their last day.
- Check **Approvals** and **Alerts** daily, and **Reconciliation** at the end of each day.
- Export the monthly GST and Summary reports for your accountant.
