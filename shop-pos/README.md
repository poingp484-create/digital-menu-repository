# ShopPOS

A self‑hosted point‑of‑sale and shop management system for Indian retail shops. It runs on your own Windows computers.
There are no subscriptions, no cloud database and no internet requirement.

- **ShopPOS Server**: the main computer. It holds the database and runs the owner dashboard, backups and an optional billing screen.
- **ShopPOS Terminal**: extra billing counters that connect to the server over the shop's local network.

## Features
- **Quick billing**: enter the bill amount and the amount paid, and the change is shown instantly. Supports cash, UPI, card, split and custom payment methods.
- **Discounts** in ₹ or % on quick and itemised bills (per item too), within a limit set by the owner; shown on receipts, the dashboard and reports.
- **Import existing stock** from Excel, CSV or rows pasted from Excel, with a check of every row before anything is saved. A product list without prices works too; then **Fill in prices & stock** on one screen.
- **UPI QR with the exact amount**: shown on the billing screen and printed at the bottom of the bill before the customer pays (made from the shop's UPI ID; no payment company needed).
- **Itemised billing** (optional): product search, barcode scanning, discounts within limits, and GST (CGST/SGST/IGST, HSN, inclusive or exclusive pricing). Prints a tax invoice or a receipt.
- **Employees**: each person has their own code and PIN. Shifts, attendance, per‑employee permissions and activity logs are recorded. Employees never see shop totals or other employees' figures.
- **Owner dashboard**:
  - Sales and collections by payment method, average bill, expenses, and opening, expected and counted cash with discrepancies.
  - Employee activity.
  - Date filters with comparison to the previous period. The dashboard updates live.
- **Cash control**:
  - Cash drawer sessions with a blind count at closing.
  - Withdrawals and deposits are logged with a reason.
  - Refunds and cancellations need approval.
  - Records can't be overwritten.
- **Expenses**: expenses have categories and receipt photo/PDF attachments. Wrong entries are voided, never deleted.
- **Inventory**: products, stock levels, low‑stock alerts, adjustments, suppliers, purchases and history.
- **Reports**: 12 report types, exportable to PDF, Excel and CSV, and printable.
- **Security**:
  - Hashed passwords and PINs, lockouts and session expiry.
  - Device pairing, server‑side permissions and an immutable, hash‑chained audit log.
  - Integrity check and an owner recovery key.
- **Data**: SQLite with automatic verified backups and restore. Data is stored in `%APPDATA%` and kept on uninstall.
- **Receipt printers**:
  - Bluetooth (paired COM port or BLE), USB serial, or any Windows printer, using ESC/POS.
  - 58 mm and 80 mm paper, auto‑print, cutter and cash drawer kick.
  - Duplicate marking and reconnect. A failed print never loses the sale.

## Documentation
| For | Read |
|---|---|
| Installing and first start | [docs/INSTALLATION.md](docs/INSTALLATION.md) |
| Cashiers / employees | [docs/EMPLOYEE-MANUAL.md](docs/EMPLOYEE-MANUAL.md) |
| Owner / managers | [docs/ADMIN-MANUAL.md](docs/ADMIN-MANUAL.md) |
| Backups, restore, lost password | [docs/BACKUP-AND-RECOVERY.md](docs/BACKUP-AND-RECOVERY.md) |
| Receipt printers (Bluetooth etc.) | [docs/BLUETOOTH-PRINTER-SETUP.md](docs/BLUETOOTH-PRINTER-SETUP.md) |
| Several counters, server off, remote access | [docs/MULTI-DEVICE-SETUP.md](docs/MULTI-DEVICE-SETUP.md) |
| Security and its limits | [docs/SECURITY.md](docs/SECURITY.md) |
| What was tested | [docs/TESTING.md](docs/TESTING.md) |
| Tests to do with your hardware before going live | [docs/HARDWARE-TEST-CHECKLIST.md](docs/HARDWARE-TEST-CHECKLIST.md) |

## Getting the Windows installers
On GitHub, go to **Actions → ShopPOS Windows build → latest successful run → Artifacts → ShopPOS-Windows-installers**.

## For developers
Requirements: Node.js 22+.
```
npm ci
npm run dev:ui            # UI with hot reload (also run `npm run build:node && npm run server` for the API)
npm run build             # UI (Vite) + server/Electron bundles (esbuild) into dist/
npm run server            # standalone server: node dist/server/standalone.cjs --data ./data --port 5080
npm run start:server-app  # desktop server app (Electron)
npm run start:terminal-app
npm test && npm run test:e2e && npm run test:electron
npm run dist:win          # Windows installers (needs Windows, or Linux with a working Wine)
```

Source layout:
- `src/server`: HTTP API, SQLite schema and migrations, billing/cash/refund services, reports, exporters, backups.
- `src/shared`: money, GST, receipt layout and ESC/POS encoding, permissions. Shared by the UI and the server.
- `src/ui`: React screens: `pos` (billing), `admin` (dashboard), `setup` (terminal pairing), `lib` (API, printing, components).
- `src/electron`: desktop apps: the `app://` protocol with the API proxy, device choosers, printing bridge, tray, discovery.
- `build`: installer configs, icons, the NSIS firewall rule. `tests`: unit, API, E2E and Electron tests.

The stack is Electron, React, TypeScript and Node.js. It uses the built‑in `node:sqlite` module, so there are no native modules to compile. There are no runtime dependencies beyond Electron.
