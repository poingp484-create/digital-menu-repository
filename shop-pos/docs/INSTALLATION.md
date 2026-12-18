# ShopPOS — Installation and first-time setup

ShopPOS runs entirely on your own computers. There is no subscription, no cloud account and no internet
connection needed for billing. All data stays on the shop's main computer.

## What you install where

| Computer | Install | What it does |
|---|---|---|
| **Main computer** (one only, e.g. the owner's / back-office PC) | `ShopPOS-Server-Setup-1.0.0.exe` | Holds the database, runs the shop server, owner dashboard, backups. Can also be used as a billing counter. |
| **Each extra billing counter** (optional) | `ShopPOS-Terminal-Setup-1.0.0.exe` | Billing screen only. Connects to the main computer over the shop's Wi‑Fi / network cable. |

If you have only one counter, install only **ShopPOS Server** and use *Open billing screen* on the same computer.

### Requirements
- Windows 10 or 11, 64‑bit. 4 GB RAM or more. About 400 MB of disk space.
- For more than one computer: all computers on the **same** local network (same router / Wi‑Fi).
- Optional: a thermal receipt printer (58 mm or 80 mm), barcode scanner (USB "keyboard" type works directly).

## Getting the installers

The installers are built automatically on a Windows machine by GitHub Actions every time the code changes:

1. Open the repository on GitHub → **Actions** → **ShopPOS Windows build**.
2. Open the latest run with a green tick.
3. Under **Artifacts**, download **ShopPOS-Windows-installers** (a .zip). Unzip it.

The installers are not code‑signed (a signing certificate is a paid product). Windows SmartScreen will show
"Windows protected your PC". Click **More info → Run anyway**. This is expected for unsigned software.

## Installing ShopPOS Server (main computer)

1. Run `ShopPOS-Server-Setup-1.0.0.exe`. Accept the administrator prompt (it is needed to add the Windows Firewall rule that lets counters connect).
2. Keep the default folder and finish. A **ShopPOS Server** icon appears on the desktop.
3. Start it. The **First-time setup** screen appears:
   - **Step 1 – Your shop:** shop name (printed on receipts), address, phone, state; tick *registered for GST* and enter your GSTIN if you have one.
   - **Step 2 – Owner account:** your name, a dashboard **username and password** (at least 8 characters with letters and numbers), an **employee code** and a **PIN** (4–8 digits) used on the billing screen and to approve refunds.
4. A **recovery key** is shown once. Write it on paper and keep it safe at home. It is the only way to reset a forgotten
   owner password (see [Backup and recovery](BACKUP-AND-RECOVERY.md#lost-owner-password--the-recovery-key)). Tick the box and continue.
5. You are now in the owner dashboard.

Setup can only be done on the main computer itself, never from another device.

### What happens to the server window
- Closing the dashboard window does **not** stop the server — it keeps running in the system tray (bottom‑right, near the clock) so counters can keep billing.
- To really quit: right‑click the tray icon → **Quit ShopPOS Server…**
- ShopPOS Server starts automatically (hidden in the tray) when Windows starts, so the shop is ready every morning.

### Where your data is stored
`%APPDATA%\ShopPOS Server\data\` (type that into the File Explorer address bar), containing:
- `shoppos.db` – the database (all bills, cash, stock, employees, audit log)
- `backups\` – automatic and manual backups
- `receipts\` – photos/PDFs of expense receipts
- Logs: `%APPDATA%\ShopPOS Server\logs\`

This folder is **not** removed when you uninstall or update ShopPOS. Dashboard → Settings → Network & about
shows the exact path, and the tray menu has **Open data folder**.

## Recommended first steps in the dashboard
1. **Settings → Shop & GST**: check details; GST rates and HSN codes are set per product.
2. **Settings → Billing**: bill number prefix (default `INV`), rounding, maximum cashier discount.
3. **Settings → Receipt**: footer text, what to print; see the live preview.
4. **Settings → Payment methods**: Cash, UPI and Card exist; add others (e.g. "Paytm wallet", "Credit / Udhaar").
   **Settings → UPI QR**: type your UPI ID (find it in your UPI app under your profile, e.g. `myshop@okhdfcbank`), scan
   the ₹1 test QR with your phone, then Save. Bills can then show and print a QR code with the exact amount.
5. **Employees → Add employee**: one account per person, each with their own code and PIN.
6. **Inventory** (optional): add products if you want itemised bills and stock tracking. To load what you already
   have in the shop, use **Import existing stock…** with an Excel sheet (see the Owner manual).
7. **Settings → Printer (this computer)**: see [Bluetooth printer setup](BLUETOOTH-PRINTER-SETUP.md).
8. Extra counters: see [Multi-device setup](MULTI-DEVICE-SETUP.md).

## Updating
Run the newer `ShopPOS-Server-Setup-x.y.z.exe` over the existing installation. Your data folder is kept and the
database is upgraded automatically — a backup named `…-pre-migration.db` is made first.

## Uninstalling
Windows Settings → Apps → ShopPOS Server → Uninstall. The data folder stays. To remove the data too, delete
`%APPDATA%\ShopPOS Server` by hand **after** copying a backup somewhere safe.

## Running without the desktop app (advanced)
`npm run build && node dist/server/standalone.cjs --data D:\ShopData --port 5080` runs the server with Node.js 22+.
The dashboard is then at `http://localhost:5080/` and billing at `http://localhost:5080/pos`. Bluetooth printing
and silent printing need the desktop app.
