# ShopPOS — Security and data integrity

What protects your money records, and the limits you should know.

## Accounts and access
- Every person has their own account. Employees sign in with **employee code + PIN**; the owner and administrators sign in
  to the dashboard with **username + password**.
- Passwords and PINs are stored only as **scrypt** hashes (never readable). Weak values (e.g. `1234`, `0000`, short
  passwords) are refused.
- **Lockout**: 5 wrong attempts lock the account for 5 minutes. A computer with 25 failed attempts in 10 minutes is blocked
  for 10 minutes.
- **Sessions** expire after inactivity (billing screen locks after 10 minutes, dashboard signs out after 15 minutes by default)
  and after a maximum of 12 hours. Session tokens are random and stored on the server only as hashes.
- **Roles enforced by the server**: every request is checked on the server. A cashier's login can never reach dashboard
  data even if someone edits the web page or calls the API directly (this is covered by automated tests).
- Cashiers cannot see shop totals, other employees' bills, profit or reports. They can only see their own bills.

The assistant ("Jarvis") and the Creditors page need an owner or administrator login, checked by the server. The assistant runs only on the server computer; no data goes to any outside service. It has no write access of its own: changes are sent as the normal dashboard requests, with the same checks and audit log. Employees with the credit permission see each customer's pending amount, not the shop's total.

## Devices
- Only the main computer and **paired** counter computers can use ShopPOS. Pairing uses a one‑time 6‑digit code valid for
  15 minutes. Each paired computer gets a secret device key (stored encrypted with the Windows account on that computer).
- Removing a device in Settings logs it out immediately.
- First‑time setup, owner password recovery and server‑computer actions work only on the main computer itself.

## Records that cannot be changed
- Bills, bill items, payments, cash movements, stock movements and the audit log **cannot be updated or deleted** — the
  database itself refuses (SQLite triggers), not just the screens.
- Expenses can only be **voided** with a reason (kept on record). Refunds are separate records that need approval; once
  decided they are final. Closed cash sessions are final.
- Bill numbers come from one counter in the database: no gaps and no duplicates, even with many counters billing at once
  (tested with 100 simultaneous bills). Each bill attempt carries a unique key so double‑clicks or network retries
  cannot create a second bill.
- Bills and the audit log are linked in **SHA‑256 hash chains**: editing or deleting a record outside ShopPOS breaks the
  chain, and *Audit & security → Run check now* reports exactly where.

## Approvals and alerts
- Refunds/cancellations need approval by the owner or an administrator (in the dashboard, or on the spot with their code
  and PIN). Discounts above the limit and price changes by cashiers are refused.
- Alerts on the dashboard: refunds waiting, low stock, cash differences above the limit, failed logins.
- Every important action is in the audit log with time, person, computer and IP address.

## Data safety
- Database writes use WAL journaling with full synchronisation: a bill reported as saved survives a power cut.
- Automatic verified backups; restore makes a safety backup first; integrity check at every start.
- Data is stored in `%APPDATA%\ShopPOS Server\data`, not in a temporary folder, and is kept when ShopPOS is uninstalled.

## Known limits — please read
- **Network traffic is not encrypted.** Counters talk to the server over plain HTTP on the shop's own network. Anyone who
  controls your Wi‑Fi could in theory read it. Use WPA2/WPA3 Wi‑Fi with a strong password, do not give the shop Wi‑Fi
  password to customers (use a separate guest network for them), and never forward port 5080 to the internet.
- **No remote access** is set up. See [Multi-device setup](MULTI-DEVICE-SETUP.md).
- **Windows account**: anyone who can sign in to Windows on the main computer can copy the database file. Protect the main
  computer with a Windows password and turn on BitLocker device encryption if available.
- Backups are not encrypted. Keep USB backup drives somewhere safe.
- The installers are not code‑signed (that needs a paid certificate), so Windows shows a SmartScreen warning.
- This software has been tested automatically and in simulated use (see the testing report). It has not been audited by an
  independent security firm.
