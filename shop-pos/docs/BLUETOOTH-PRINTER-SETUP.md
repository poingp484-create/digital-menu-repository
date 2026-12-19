# ShopPOS — Receipt printer setup (Bluetooth, USB, Windows printers)

Printers are set up **on each computer** that prints: on the billing screen click the printer pill (top bar, shows
*Set up printer*), or in the dashboard Settings → **Printer (this computer)**. You can add several printers and
choose the default. Supported paper: **58 mm** (32 characters per line) and **80 mm** (48 characters).

ShopPOS sends standard **ESC/POS** commands, which almost all thermal receipt printers understand.

## Which connection type to choose

| Your printer | Choose | Notes |
|---|---|---|
| Bluetooth printer (most portable 58 mm printers) | **Bluetooth paired in Windows (COM port)** | Most reliable. Pair in Windows first. |
| Bluetooth printer that does not appear as a COM port (BLE‑only) | **Bluetooth Low Energy** | Connects directly from ShopPOS. |
| USB printer that shows a COM port (USB‑serial) | **Bluetooth paired in Windows (COM port), or USB serial** | Pick its COM port. |
| Any printer with a Windows driver (USB/network thermal, A4) | **Windows printer with a driver** | Prints through Windows silently. No cutter/drawer commands. |

## A. Bluetooth printer via Windows pairing (recommended)
1. Turn the printer on. Windows **Settings → Bluetooth & devices → Add device → Bluetooth**. Choose the printer.
   If asked for a PIN, try **0000** or **1234** (see the printer's manual).
2. Find its COM port: **Settings → Bluetooth & devices → Devices → More Bluetooth settings → COM Ports** tab. Note the
   **Outgoing** port (e.g. COM5) for your printer.
3. In ShopPOS: *Add printer* → type **Bluetooth paired in Windows (COM port)** → **Choose COM port…** → select that COM
   port → baud rate **9600** (Bluetooth ignores this, keep 9600) → paper width → options → **Save printer**.
4. Click **Test print**. A test page with the shop name, character lines and a ₹ test is printed.

## B. Bluetooth Low Energy printer
1. Do **not** pair it in Windows (ShopPOS connects directly). Turn the printer on near the computer.
2. *Add printer* → **Bluetooth Low Energy** → **Scan for printers…** → choose your printer in the list → Save → **Test print**.
3. If prints come out garbled or cut off, set **Data chunk size** to **20** and test again.

## C. Windows printer with a driver
Install the printer's Windows driver, then *Add printer* → **Windows printer with a driver** → choose it from the list.
Receipts are printed silently without a dialog.

## Options
- **Print automatically after each bill** – prints the receipt as soon as the bill is saved.
- **Cut paper** – for printers with an auto‑cutter.
- **Open cash drawer** – for cash drawers connected to the printer's RJ11 "DK" port.
- **Default printer** – the one used for bills.

## Status and reconnecting
The printer pill shows *Connected*, *Ready*, *Connecting*, *Disconnected* or *Error*. Click it (or press **F8**) to
reconnect. ShopPOS reconnects to the saved printer by itself; if the printer was off, turn it on and press F8.

The **Billing** window connects to the printer as soon as it opens and **stays connected**. If the printer drops the
link (switched off, asleep, out of range), Billing reconnects by itself (after 3 s, 10 s, 30 s, then every minute) —
no click needed, and only to the saved printer (by its port name; never another port).

A Bluetooth printer accepts **only one connection at a time**. If you do a *Test print* in the Owner Dashboard, the
Dashboard asks Billing to hand the printer over, prints, and keeps it; the next bill asks for it back the same way
(takes about a second). Billing never grabs it back on its own while the Dashboard has it.

**A failed print never loses the sale.** The bill is already saved on the server before printing starts. A message
with *Retry* appears; you can also print it later from the last bill or *My bills*.

## Duplicates
The first successful print of a bill is the original. Any later print is marked **DUPLICATE** on the receipt, needs the
*reprint* permission, and is recorded (who, when, which printer) in the bill's print history.

## What is on the receipt
Shop name, address, phone, GSTIN (if registered), *TAX INVOICE* or *RECEIPT*, bill number, date/time, counter, cashier,
customer (if entered), items with quantity/rate/amount (itemised bills), discount, CGST/SGST or IGST, round‑off, **TOTAL**,
payment method(s) and references, amount received, change returned, refunds, and your footer text. The ₹ sign is printed
as "Rs." because most thermal printer fonts do not contain ₹.

## Troubleshooting
| Problem | Try |
|---|---|
| COM port not in the list | Printer paired? On? Check the *COM Ports* tab in Windows Bluetooth settings; remove and re‑pair the printer. |
| "Could not connect to the printer" | Printer on, charged and near the computer? Not connected to a **phone** (turn off the phone's Bluetooth or close the printer app)? Then press *Retry*. |
| Printed UPI QR does not scan (but the one on screen does) | Hold the phone 15–20 cm away so it can focus, and flatten the paper. Replace the paper or charge the printer if the print is pale. |
| "Access denied / port busy" | Another program (printer utility) has the port open. Close it. Restart ShopPOS. |
| BLE scan finds nothing | Printer on and not connected to a phone. Bluetooth turned on in Windows. Printer may not support BLE — use option A. |
| Garbled characters | Lower *Data chunk size* to 20 (BLE). Check paper width setting. |
| Text too wide / wraps, "TOTAL R" then "s.140.00", amounts on their own line | **Wrong paper width.** Portable/mobile Bluetooth printers almost always use **58 mm (2 inch)** paper: Printer → Edit → Paper width → 58 mm. The test page has a *paper width check* line (`|<` … `>|` must be on one line). The billing screen shows the width next to the printer name. |
| Nothing prints, no error | Paper loaded the right way round (thermal side)? Printer battery charged? |

## Honest status of printer support
The printing code (ESC/POS encoding, COM‑port writing, BLE writing, Windows silent printing) is implemented and the
receipt bytes are covered by automated tests. **It has not yet been tested with a physical printer**, because the
development environment has no Bluetooth or printers. Please run the checks in
[Hardware test checklist](HARDWARE-TEST-CHECKLIST.md) with your printer before relying on it in the shop.
