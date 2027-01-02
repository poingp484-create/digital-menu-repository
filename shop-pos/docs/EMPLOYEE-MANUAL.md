# ShopPOS — Employee manual (billing screen)

## Starting your shift
1. On the billing screen type your **employee code**, then tap your **PIN** on the keypad, then **Start billing**.
2. Your shift starts automatically and is recorded with the time.
3. If the cash drawer of this counter is closed you will be asked to **count the cash in the drawer** and enter it
   as the **opening cash**. Count carefully — this is the starting point for checking the cash at night.
   (If you don't have permission to open the drawer, ask the owner/manager.)

After 5 wrong PINs your account is locked for 5 minutes. The owner can unlock it sooner.

## Quick bill (most common) — `F2`
1. Type the **bill amount** → press **Enter**.
2. Choose the payment method: **Cash**, **UPI**, **Card** (or `Alt+1`, `Alt+2`, `Alt+3`…).
3. For cash, type what the customer gave you in **Customer paid** (or tap a suggestion such as ₹2,000).
   **Change to return** is shown in large numbers.
4. Press **Enter** (or **Complete sale**). The bill number and the change appear on the right.
5. The receipt prints automatically if a printer is set up with *Print automatically*.

Example: bill ₹1,550, customer pays ₹1,600 → change **₹50**.

- **Esc** clears the form.
- **Split…** – customer pays part cash, part UPI etc. Each part must add up to the bill exactly. Only cash can be more than the bill (for change).
- For UPI/card you can type the reference / approval number (optional).
- Clicking twice or a slow network can **not** create a duplicate bill — every bill attempt has a unique key.

## Discount
If you are allowed to give discounts, **Discount on the bill** appears on both billing screens.
- Choose **₹** to take an amount off, or **%** for a percentage (the rupee amount is shown next to it).
- *To pay after discount* shows what the customer pays; the change and the UPI QR use this amount.
- On the itemised bill you can also give a discount on a single item (Discount column). A bill discount is shared
  over the items in proportion, so GST is worked out correctly on each one.
- The owner sets the largest discount a cashier may give (Settings → Billing). Above it, the bill is refused: ask the owner.
- The discount is printed on the receipt and counted in the owner's reports.

## UPI payment with a QR code
When you choose **UPI** and the owner has set the shop's UPI ID, a QR code for the **exact bill amount** appears on the
screen. The customer scans it with any UPI app (Google Pay, PhonePe, Paytm, BHIM, bank apps) and the amount is already
filled in.

- **Show it on screen:** turn the screen to the customer, or click the QR code to show it large.
- **Print it on the bill:** press **Print bill with UPI QR**. The bill prints with all items and the total, marked
  **BILL - PAYMENT DUE / NOT YET PAID**, with the QR code at the bottom. Hand it to the customer to scan.
- **Then:** check that the money has arrived on the shop's UPI app or soundbox, and press **Complete sale**.
  Only then is the bill saved and given its bill number.
- ShopPOS **cannot** see UPI payments by itself. Never press Complete before you have seen the payment.
- If you change the bill after printing, the screen says *Bill changed after printing* — print it again.
- Normally the paid receipt is not printed again (the customer already has the bill). Use **Print receipt** under
  *Last bill* if a customer asks for it. The owner can switch on printing it every time.
- Works on the Quick bill and the Itemised bill screens.

## Itemised bill — `F3` (if allowed)
- Search products by name or SKU, or scan a barcode (the scanner types into the search box and presses Enter).
- A product showing **No price** has no selling price yet and cannot be added. Ask the owner to set it.
- Change quantity, remove lines, add a discount if you are allowed (there is a maximum set by the owner).
- Add a customer name/phone/GSTIN if the customer wants a GST invoice. Tick **Inter-state** for IGST.
- Prices come from the product list; employees cannot change product prices.

### Several bills at once
If a customer goes to look for something else, press **+ New bill** (`F6`) and serve the next one. Each tab is one bill; click a tab or press `F7` to go back to it. Type a name under **Customer details** to see that name on the tab.
- Waiting bills stay when you go to Quick bill or lock the screen. Only you see your own. Ending your shift or closing the program removes them.
- A waiting bill is not a sale yet: it is not in the reports and its stock is not reserved. If the owner changes a price meanwhile, the bill uses the new price and tells you.
- ✕ closes a bill without selling; it asks first if there are items.

## Selling on credit (if allowed)
1. Enter the bill and choose **Credit**. 2. Search the customer by name or phone, or press **+ New customer**. 3. Press **Complete sale**.
If they pay a part now, use **Split…**: one row for what they pay, one row **Credit** for the rest.
When they come to pay, press **Credit** at the top, choose the customer and press **Receive payment**. Put the cash in the drawer.

## My bills — `F4`
Shows **only your own** bills for today / last 7 days. Open a bill to see details, print the receipt or request a refund.
Printing a receipt **again** is marked **DUPLICATE** and needs the *reprint* permission.

## Refunds and cancellations
1. **Refund** (top bar) → enter the bill number → **Find**.
2. Choose *Refund part / all* or *Cancel whole bill*, the amount, how it is paid back, and the reason.
3. Either **Send for approval** (owner approves later in the dashboard), or if the owner/manager is present they type
   their code and PIN to **approve on the spot**.
4. A cash refund is taken out of this counter's drawer only after approval.

Bills are never deleted or edited. A refund is a separate, approved record.

## Pay out (cash expenses from the drawer)
**Pay out** → amount, category, what it was for → **Record payout**. Use this whenever cash leaves the drawer
(tea, delivery charges, etc.). The owner sees every payout.

## Printer status
The pill at the top shows the printer status. Click it to reconnect or press **F8**. If a receipt fails to print,
**the sale is still saved** — use *Print receipt* on the last bill or from My bills when the printer is back.

## Leaving the counter
- **Lock** – hides the screen; your shift continues. Unlock with your PIN. The screen also locks itself after a few minutes without use.
- **Close drawer** (end of day) – count the notes and coins; enter the counts. You will **not** be shown the expected amount (blind count). The owner sees any difference.
- **End shift** – logs you out and records the end time.

## What you can and cannot see
You see your own bills and the current bill. You cannot see the shop's total sales, other employees' figures,
profit or reports. This is enforced by the server, not just hidden on screen.

## If the screen says "Cannot reach the shop server"
The main computer is off, asleep, or the network is down. Bills **cannot** be made until it is back (nothing is
lost — the bill you were typing was not saved, so check *My bills* before re-entering it). Tell the owner.
