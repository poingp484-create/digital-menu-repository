# ShopPOS — Backup and recovery

## Automatic backups
ShopPOS Server makes a backup:
- every time it starts, and
- every 24 hours while running (change in Settings → Backups).

Backups are full copies of the database made safely while the shop is running (SQLite `VACUUM INTO`), then checked
(file header, `integrity_check`, required tables) before they are kept. The newest 30 automatic backups are kept;
**manual backups are never deleted automatically**.

Location: `%APPDATA%\ShopPOS Server\data\backups\`, names like `shoppos-20261215-213000-123-auto.db`.

## Keep a copy away from the computer — important
A backup on the same disk does not help if the computer is stolen, burnt, or the disk dies.
At least once a week: **Settings → Backups → Back up now**, then **Download**, and save it to a USB drive or
another computer. You can also copy the whole `backups` folder. No cloud service is used or needed.

## Restoring a backup (owner only)
1. Dashboard → Settings → Backups.
2. Choose a backup from the list → **Restore…**, or **Restore this file…** to use a file from a USB drive.
3. Confirm. Before restoring, ShopPOS automatically makes a **pre‑restore** backup of the current data, so a restore
   can be undone by restoring that file.
4. The file is checked first; a damaged or non‑ShopPOS file is refused.
5. After restore, everyone must sign in again.

Bills made after the backup was taken are not in the restored data — restore only when really necessary.

## Moving to a new computer
1. On the old computer: create a backup and download it to a USB drive.
2. Install ShopPOS Server on the new computer and complete the first‑time setup with any temporary details.
3. Settings → Backups → **Restore this file…** → choose the backup. Your real shop, employees and history return.
4. Re-pair the billing counters (Settings → Counters & devices) if the address of the server changed.

Alternative (with ShopPOS closed on both computers): copy the whole `%APPDATA%\ShopPOS Server\data` folder.

## Integrity check
Dashboard → Audit & security → **Run check now**. It checks the database file, the tamper‑evident chains of
bills and audit log, and missing bill numbers. The server also runs a database check at every start and writes the
result to the log. If a problem is reported, stop using that computer for billing, restore the latest good backup and
keep the damaged file for investigation.

## Lost owner password — the recovery key
There is no online reset (no internet service is involved). Instead, at the end of first‑time setup ShopPOS shows a
**recovery key** like `K7QM-2XPA-9TRD-HW4N-B6JE`. Write it on paper and keep it at home, not at the counter.

If the owner password is forgotten:
1. On the **main computer** (it does not work from other computers), open the dashboard and click
   **Forgot the owner password?** on the sign‑in screen.
2. Type the recovery key, a new password, and optionally a new PIN → **Set new password**.
3. You get a **new** recovery key (the old one stops working). Write it down again.

Every use (and every wrong attempt) is recorded in the audit log. If the key is lost while you still know the
password: Settings → Security → **Create new recovery key**. Administrators' and cashiers' passwords/PINs are reset by the
owner in Employees.

If both the password and the recovery key are lost, the data is still in the database file but a technician is needed.

## Power cuts
The database uses write‑ahead logging with full disk synchronisation: a bill is reported as saved only after it is on
disk. A power cut may lose the bill being typed, never a saved one. A UPS for the main computer and router is
strongly recommended.
