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

## Itemised bill — `F3` (if allowed)
- Search products by name or SKU, or scan a barcode (the scanner types into the search box and presses Enter).
- Change quantity, remove lines, add a discount if you are allowed (there is a maximum set by the owner).
- Add a customer name/phone/GSTIN if the customer wants a GST invoice. Tick **Inter-state** for IGST.
- Prices come from the product list; employees cannot change product prices.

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
