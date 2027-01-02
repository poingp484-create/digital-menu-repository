# ShopPOS — Tests still to do on real hardware

These could **not** be done in the development environment (a Linux cloud machine with no Bluetooth, no printers, no
cash drawer and no real Windows desktop). Everything else is covered by automated tests — see [TESTING.md](TESTING.md).
Please go through this list in the shop **before going live**, with a few test bills, and note the results.

Tip: do the tests on a fresh install, then restore a clean backup (or reinstall and delete
`%APPDATA%\ShopPOS Server\data`) before real use so test bills are not in your books.

## 1. Installers on Windows
- [ ] `ShopPOS-Server-Setup` installs on Windows 10 / 11; desktop and Start‑menu shortcuts work; icon shows.
- [ ] After a Windows restart, ShopPOS Server starts by itself in the tray.
- [ ] Closing the window leaves the tray icon; *Quit* from the tray asks for confirmation and stops it.
- [ ] Windows Firewall rule "ShopPOS Server" exists (Windows Security → Firewall → Advanced settings → Inbound rules).
- [ ] Uninstall, reinstall: all data is still there.
- [ ] Update: install the same/newer version over it: data still there.

## 2. Bluetooth printer — paired in Windows (COM port)
- [ ] Pair the printer in Windows; its outgoing COM port is listed.
- [ ] In ShopPOS, *Choose COM port…* lists the port; **Test print** prints the test page (shop name, both character rows, ₹ shown as "Rs.").
- [ ] **Test print in the Owner Dashboard (Settings → Printer), then within a few seconds make a bill in the
      Billing window**: the bill prints (it may take a few seconds while the dashboard lets go of the printer).
- [ ] Test page *paper width check*: `|<` and `>|` on one line (else change the paper width).
- [ ] UPI QR bill: the QR is complete on all four sides, centred, and scans.
- [ ] A real bill prints automatically with correct layout on **58 mm** (32 columns) and/or **80 mm** (48 columns).
- [ ] Long item names wrap correctly; totals line up on the right.
- [ ] Paper cut works (printers with a cutter) or is harmless (without).
- [ ] Turn the printer **off**, make a bill: the bill is saved, an error with *Retry* appears; turn it on, press F8 / Retry → prints.
- [ ] Restart ShopPOS: the printer is remembered, and the **first bill prints without pressing Connect**.
- [ ] Leave Billing open for 30 minutes without bills: the printer pill still shows *Connected*.
- [ ] Switch the printer off and on: the pill shows *Not connected*, then *Connected* again by itself within a minute.
- [ ] Reprint from *My bills*: marked **DUPLICATE**; blocked for a cashier without the reprint permission.
- [ ] The **test page** ends with a QR code: scan it with a phone camera; it must read "ShopPOS printer test - QR code OK".
- [ ] **UPI QR bill**: set the UPI ID, make a ₹1 bill, choose UPI → *Print bill with UPI QR*. Scan the printed QR with
      Google Pay / PhonePe / Paytm: the app must show **₹1.00** and the shop name. Pay it, see it on the shop's UPI app,
      then press Complete.

- [ ] Sell one bill on credit and print it: the customer's name and BALANCE DUE are on the paper.

## 3. Bluetooth Low Energy printer (only if you have one)
- [ ] *Scan for printers…* finds it; Test print works.
- [ ] Long receipts are complete (if not, set chunk size 20 and retest).
- [ ] Printer off/on and out of range: error shown, sale kept, reconnect works.

## 4. Windows driver printer (if used)
- [ ] The printer appears in the list; test print and bill print come out without a print dialog, at the right width.

## 5. Cash drawer (if connected to the printer)
- [ ] With *Open cash drawer* ticked, the drawer opens on each print.

## 6. Barcode scanner
- [ ] In *Itemised bill*, scanning a product's barcode adds it to the bill (USB scanners in keyboard mode, Enter suffix).

## 7. Several counters on the shop network
- [ ] ShopPOS Terminal finds the server automatically (or by typed address) and pairs with the code.
- [ ] Two counters billing at the same moment: both bills saved, different bill numbers, dashboard shows both.
- [ ] Unplug the server's network cable / turn off Wi‑Fi: counters show *Cannot reach the shop server* and recover
      by themselves when it is back.
- [ ] Each counter prints to its own printer.
- [ ] Removing a device in Settings logs that counter out.

## 8. A full day
- [ ] Open drawer → bills in cash/UPI/card/split → payout → refund with approval → close drawer with count.
- [ ] Dashboard expected cash equals the counted cash (or the difference is explained).
- [ ] Export the day's reports to PDF and Excel and open them on the computer.
- [ ] Backup → Download to a USB drive → restore it on another PC with ShopPOS Server.
