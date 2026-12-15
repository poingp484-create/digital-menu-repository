# ShopPOS — Using several billing counters

One computer is the **server** (ShopPOS Server). Every other counter runs **ShopPOS Terminal** and connects to it over
the shop's local network. All counters bill into the same database at the same time; bill numbers never clash.

```
   [Counter 2: ShopPOS Terminal] ──┐
                                   ├── shop Wi‑Fi / router ──  [Main PC: ShopPOS Server + database]
   [Counter 3: ShopPOS Terminal] ──┘                              (can also bill as Counter 1)
```

## 1. Prepare the network
- All computers on the same router (Wi‑Fi or cable). Guest Wi‑Fi networks often block computers from seeing each other — don't use them.
- On the **main computer**, set the network to **Private**: Windows Settings → Network & internet → Wi‑Fi (or Ethernet) →
  your network → *Network profile type* = **Private**. The installer opened Windows Firewall for ShopPOS only on Private networks.
- Best: give the main computer a fixed address in your router (DHCP reservation), so counters always find it.

## 2. Create a counter and a pairing code (main computer)
1. Dashboard → Settings → **Counters & devices**.
2. **Add counter**, e.g. "Counter 2" (each counter has its own cash drawer).
3. Choose that counter next to **Connect a new computer** and click it. A 6‑digit code is shown with the server
   address (e.g. `http://192.168.1.10:5080`). The code works once and expires in 15 minutes.

## 3. Connect the new counter
1. Install `ShopPOS-Terminal-Setup-1.0.0.exe` on the counter computer and start it.
2. The *Connect to shop server* screen searches the network. Click your shop when it appears — or type the server
   address (e.g. `192.168.1.10`).
3. Type a **Name for this computer** and the 6‑digit **Pairing code** → **Pair and start billing**. The billing login appears.

Only paired computers can use the billing screen; the owner can **Remove** a device at any time (it is logged out at once). The device key is
stored encrypted with the Windows user account.

## What happens when the main computer is off
- **Counters cannot bill** while the server is off, asleep or unreachable. They show *Cannot reach the shop server* and
  retry automatically. There is no offline billing mode, by design: a single database prevents duplicated bill
  numbers and keeps cash totals correct.
- Already saved bills are safe. A bill that was being typed when the connection dropped was not saved (check *My bills*).
- Keep the main computer on during shop hours, disable sleep (Settings → System → Power → *When plugged in, put my
  device to sleep* = Never), and put it and the router on a UPS.
- If the main computer breaks: install ShopPOS Server on another PC, restore the latest backup, re‑pair the counters.

## Remote access (from home / phone over the internet)
**Not provided and not set up.** ShopPOS only works on the shop's local network. The traffic between counters and
server is not encrypted (plain HTTP on your own network, protected by device pairing and logins), so **do not** expose
port 5080 to the internet with port forwarding. If you need access from home, use a private VPN you control (for example
a self‑hosted WireGuard on your router) — that is a separate setup that has not been configured or tested here.

## Why a web browser cannot be used as a counter
Opening `http://<server address>:5080/pos` in a browser on another computer shows the billing screen, but it is refused
as *not paired*: only the ShopPOS Terminal app can be paired, and browsers do not allow Bluetooth printing over plain
HTTP. Use the ShopPOS Terminal app on every extra counter.

## Changing the port
Default ports: TCP **5080** (app) and UDP **5081** (automatic discovery). To change the TCP port, create
`%APPDATA%\ShopPOS Server\data\config.json` containing `{"port": 5090}` and restart ShopPOS Server, then re‑pair counters
with the new address.
