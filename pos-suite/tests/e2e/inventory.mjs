// Inventory app, driven in a real browser together with the POS app on the same database.
//   - security headers, sign-in, overview with real numbers
//   - a POS sale made in the POS UI appears live on the inventory screen (no reload)
//   - supplier -> purchase order (stock unchanged) -> partial delivery with a rejection
//     (stock rises by accepted units only) -> supplier payment
//   - stock count with an entry saved while offline, synced, then submitted with an explanation
//   - damage report with a photo
//   - stock operator: forced password change, adjustment goes for approval, owner approves;
//     no cost figures anywhere, valuation page 404 and its export 403
//   - exports (PDF, Excel, CSV), CSV product import (errors, then success), low stock -> pre-filled PO
import fs from "node:fs";
import path from "node:path";
import { ARTIFACTS, BASE as POS, check, openPage, shot, step, suite, uid, waitForTotal } from "./lib.mjs";

export const INV = (process.env.INV_BASE_URL ?? "http://localhost:3001").replace(/\/$/, "");

// Designed 4xx answers in these flows.
const allowed = (url, body) =>
  (url.includes("/api/exports/valuation") && body.includes("PERMISSION_DENIED")) ||
  (url.endsWith("/api/profile/password") && body.includes("WRONG_PASSWORD"));

async function signInAt(page, base, email, password) {
  await page.goto(`${base}/login`);
  await page.fill("#email", email);
  await page.fill("#password", password);
  await page.click("button[type=submit]");
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20000 });
}

/** The value shown on a stat card with this label. */
const stat = (page, label) => page.locator(`div:has(> div:text-is("${label}"))`).first().locator("> div").nth(1);
const num = (s) => Number(String(s).replace(/[^0-9.-]/g, ""));
const toastText = (page) => page.locator("[data-sonner-toast]").last().textContent();
async function noErrorToast(page) {
  const err = page.locator("[data-sonner-toast][data-type=error]");
  if (await err.count()) throw new Error("error toast: " + (await err.first().textContent()));
}

async function stockOf(biz, sku) {
  const { data, error } = await biz.admin.from("inventory")
    .select("qty_on_hand, qty_damaged, qty_pending_inspection, products!inner(sku, tenant_id)")
    .eq("products.sku", sku).eq("products.tenant_id", biz.tenantId).single();
  if (error) throw error;
  return { on_hand: Number(data.qty_on_hand), damaged: Number(data.qty_damaged) };
}
async function productId(biz, sku) {
  const { data } = await biz.admin.from("products").select("id").eq("tenant_id", biz.tenantId).eq("sku", sku).single();
  return data.id;
}

export async function inventory(browser, biz) {
  suite("inventory");
  const h = (await fetch(`${INV}/login`)).headers;
  check(/frame-ancestors 'none'/.test(h.get("content-security-policy") ?? "") && h.get("x-frame-options") === "DENY"
    && h.get("x-content-type-options") === "nosniff" && !h.get("x-powered-by"), "inventory app sends security headers");
  check((await fetch(`${INV}/`, { redirect: "manual" })).status >= 300, "signed-out visit is redirected to sign-in");

  const owner = await openPage(browser, { allowed, offlineNoise: true });
  const riceId = await productId(biz, "RICE-5");
  let current = owner;

  await step("overview", current, async () => {
    await signInAt(owner, INV, biz.email, biz.password);
    check(new URL(owner.url()).pathname === "/", "owner lands on the inventory overview");
    await owner.waitForSelector("text=Units on hand");
    // createBusiness: 40 + 3 + 200 + 50 + 25 = 318 units; value 40*520 + 3*150 + 200*6 + 50*55 + 25*40 = 26200
    check(num(await stat(owner, "Units on hand").textContent()) === 318, "overview units on hand = 318 (opening stock)");
    check(num(await stat(owner, "Stock value at purchase cost").textContent()) === 26200, "overview stock value at cost = ₹26,200.00");
    check(num(await stat(owner, "Low stock").textContent()) === 1, "overview: one product low (oil, 3 ≤ min 5)");
    await shot(owner, "inv-overview");
  });

  await step("live POS sale", current, async () => {
    await owner.goto(`${INV}/inventory/${riceId}`);
    await owner.waitForSelector("text=Live");
    const before = num(await stat(owner, "On hand").textContent());
    check(before === 40, `rice on hand shown as 40 (got ${before})`);
    const pos = await openPage(browser);
    await step("POS sale", pos, async () => { await signInAt(pos, POS, biz.email, biz.password);
    const { error } = await biz.sb.rpc("shift_start", { p_opening_cash: 1000 });
    if (error && !/SHIFT_ALREADY_OPEN/.test(error.message)) throw error;
    await pos.goto(`${POS}/billing`);
    await pos.getByLabel("Search products").fill("8901234500011");
    await pos.keyboard.press("Enter");
    await pos.getByLabel("Search products").fill("8901234500011");
    await pos.keyboard.press("Enter");
    await waitForTotal(pos, "1,300.00");
    await pos.keyboard.press("F9");
    await pos.getByLabel("Cash received").fill("1300");
    await pos.getByRole("button", { name: /Complete sale/ }).click();
    await pos.waitForSelector("text=Sale completed"); });
    await pos.context().close();
    // No reload: the inventory page listens for stock changes.
    await owner.waitForFunction(() => {
      const el = [...document.querySelectorAll("div")].find((d) => d.children[0]?.textContent === "On hand" && d.children.length >= 2);
      return el && el.children[1].textContent.trim() === "38";
    }, null, { timeout: 15000 });
    check(true, "POS sale of 2 rice shows on the inventory page live: 40 → 38");
    check((await stockOf(biz, "RICE-5")).on_hand === 38, "database: rice 38 (deducted once)");
    await owner.reload();
    check((await owner.locator("table", { hasText: "Sale" }).first().textContent()).includes("-2"), "movement history shows the sale -2");
    await shot(owner, "inv-live-sale");
  });

  let poId;
  const supplierName = `Fresh Foods ${biz.code}`;
  await step("supplier and purchase order", current, async () => {
    await owner.goto(`${INV}/suppliers`);
    await owner.getByRole("button", { name: "New supplier" }).click();
    await owner.fill("#s-name", supplierName);
    await owner.fill("#s-gstin", "27AAAAA0000A1Z");          // 14 characters: invalid
    await owner.getByRole("button", { name: "Save" }).click();
    await owner.waitForSelector("text=/GSTIN/i >> nth=1");
    check(await owner.locator("[role=dialog]").isVisible(), "invalid GSTIN is refused");
    await owner.fill("#s-gstin", "27AAACF1234A1Z5");
    await owner.fill("#s-phone", "9820012345");
    await owner.getByRole("button", { name: "Save" }).click();
    await owner.waitForURL(/\/suppliers\/[0-9a-f-]{36}$/);
    check(true, "supplier created");
    await owner.goto(`${INV}/purchases/new`);
    await owner.selectOption("#po-supplier", { label: supplierName });
    for (const [code, qty, cost] of [["8901234500011", "10", "500"], ["8901234500028", "12", "140"]]) {
      await owner.getByLabel("Find product").fill(code);
      await owner.keyboard.press("Enter");
      const name = code.endsWith("11") ? "Basmati Rice 5 kg" : "Sunflower Oil 1 L";
      await owner.getByLabel(`Quantity of ${name}`).fill(qty);
      await owner.getByLabel(`Unit cost of ${name}`).fill(cost);
    }
    await owner.getByRole("button", { name: "Save and place order" }).click();
    await owner.waitForURL(/\/purchases\/[0-9a-f-]{36}$/);
    poId = owner.url().split("/").pop();
    await owner.waitForSelector("text=ordered");
    const { data: po } = await biz.admin.from("purchase_orders").select("status, purchase_order_items(ordered_qty, unit_cost, gst_rate)").eq("id", poId).single();
    const total = po.purchase_order_items.reduce((t, l) => t + Number(l.ordered_qty) * Number(l.unit_cost) * (1 + Number(l.gst_rate) / 100), 0);
    // 10 × 500 × 1.05 + 12 × 140 × 1.05 = 5250 + 1764 = 7014
    check(po.status === "ordered" && Math.round(total * 100) === 701400, `PO placed, total ₹7,014.00 incl. GST (got ${po.status} ${total})`);
    check((await owner.locator("main").textContent()).includes("7,014.00"), "PO page shows the order total ₹7,014.00");
    const s = await stockOf(biz, "RICE-5");
    check(s.on_hand === 38, "placing the order does not change stock (rice still 38)");
    await shot(owner, "inv-po");
  });

  let grnId;
  await step("partial receipt with rejection", current, async () => {
    await owner.goto(`${INV}/receiving`);
    await owner.locator("tr", { hasText: supplierName }).getByRole("link", { name: "Receive" }).click();
    await owner.waitForURL(/\/receiving\/new\?po=/);
    await owner.fill("#gr-inv", `FF/${biz.code}/1`);
    // 6 rice arrive; scanning counts +1 each time.
    // Typed like a keyboard-wedge scanner: digits then Enter, back to back, without waiting.
    await owner.getByLabel("Find product").focus();
    for (let i = 0; i < 6; i++) { await owner.keyboard.type("8901234500011"); await owner.keyboard.press("Enter"); }
    await owner.waitForFunction(() => document.querySelector('input[aria-label="Delivered quantity of Basmati Rice 5 kg"]')?.value === "6");
    check(true, "six scans count six rice delivered");
    await owner.getByLabel("Delivered quantity of Sunflower Oil 1 L").fill("12");
    await owner.getByLabel("Rejected quantity of Sunflower Oil 1 L").fill("2");
    await owner.getByLabel("Reason for rejecting Sunflower Oil 1 L").fill("Leaking bottles");
    const invoice = path.join(ARTIFACTS, "supplier-invoice.pdf");
    fs.writeFileSync(invoice, "%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
    await owner.setInputFiles("#gr-file", invoice);
    await owner.getByRole("button", { name: "Record receipt" }).click();
    await owner.waitForURL(/\/receiving\/[0-9a-f-]{36}$/, { timeout: 20000 });
    grnId = owner.url().split("/").pop();
    check((await stockOf(biz, "RICE-5")).on_hand === 44, "rice 38 + 6 accepted = 44");
    check((await stockOf(biz, "OIL-1")).on_hand === 13, "oil 3 + 10 accepted = 13 (2 rejected not added)");
    const { data: po } = await biz.admin.from("purchase_orders").select("status").eq("id", poId).single();
    check(po.status === "partially_received", "PO is partially received (4 rice still due)");
    const { data: gr } = await biz.admin.from("goods_receipts").select("grand_total, attachment_path").eq("id", grnId).single();
    // 6 × 500 × 1.05 + 10 × 140 × 1.05 = 3150 + 1470 = 4620
    check(Number(gr.grand_total) === 4620 && !!gr.attachment_path, `receipt total ₹4,620.00 for accepted units, invoice stored (got ${gr.grand_total})`);
    await shot(owner, "inv-receipt");
  });

  await step("supplier payment", current, async () => {
    await owner.getByRole("button", { name: "Record payment" }).first().click();
    await owner.fill("#pay-amt", "2000");
    await owner.fill("#pay-ref", `UTR${biz.code}`);
    await owner.locator("[role=dialog]").getByRole("button", { name: "Record payment" }).click();
    await owner.waitForSelector("text=partial");
    const { data: gr } = await biz.admin.from("goods_receipts").select("amount_paid, payment_status").eq("id", grnId).single();
    check(Number(gr.amount_paid) === 2000 && gr.payment_status === "partial", "payment ₹2,000 recorded: partially paid");
    // Average cost of rice: (38 × 520 + 6 × 500) / 44 = 517.27
    await owner.goto(`${INV}/inventory/${riceId}`);
    check(num(await stat(owner, "Weighted average cost").textContent()) === 517.27, "rice weighted average cost becomes ₹517.27");
  });

  let countId;
  await step("stock count with an offline entry", current, async () => {
    await owner.goto(`${INV}/counts`);
    await owner.getByRole("button", { name: "Start a count" }).click();
    await owner.selectOption("#cnt-scope", "category");
    await owner.selectOption("#cnt-cat", { label: "Stationery" });
    await owner.getByRole("button", { name: "Start count" }).click();
    await owner.waitForURL(/\/counts\/[0-9a-f-]{36}$/);
    countId = owner.url().split("/").pop();
    await owner.waitForSelector('input[aria-label="Counted quantity of Notebook 200 pages"]');
    // Pen counted online: matches 200.
    await owner.getByLabel("Counted quantity of Ball Pen Blue").fill("200");
    await owner.getByLabel("Counted quantity of Ball Pen Blue").press("Enter");
    await owner.waitForFunction(async () => true);
    await owner.context().setOffline(true);
    await owner.waitForSelector("text=offline: entries saved on this device");
    await owner.getByLabel("Counted quantity of Notebook 200 pages").fill("47");
    await owner.getByLabel("Counted quantity of Notebook 200 pages").press("Enter");
    await owner.waitForSelector("text=Sync now");
    const { data: offlineRows } = await biz.admin.from("stock_count_entries").select("id, counted_qty").eq("stock_count_id", countId);
    check(offlineRows.every((r) => Number(r.counted_qty) !== 47), "while offline the notebook entry stays on the device only");
    await owner.context().setOffline(false);
    await owner.waitForFunction(() => ![...document.querySelectorAll("button")].some((b) => b.textContent.includes("Sync now")), null, { timeout: 20000 });
    const { data: synced } = await biz.admin.from("stock_count_entries").select("counted_qty").eq("stock_count_id", countId);
    check(synced.some((r) => Number(r.counted_qty) === 47), "back online, the entry is sent once");
    // A second sync attempt (reload re-flushes) must not double it.
    await owner.reload();
    await owner.waitForSelector('input[aria-label="Counted quantity of Notebook 200 pages"]');
    const { count: n } = await biz.admin.from("stock_count_entries").select("id", { count: "exact", head: true }).eq("stock_count_id", countId);
    check(n === 2, `two entries in the database, no duplicates (got ${n})`);
    await owner.getByRole("button", { name: "Review and submit" }).click();
    const dlg = owner.locator("[role=dialog]");
    await dlg.getByText("Notebook 200 pages: counted 47, system 50 (-3)").waitFor();
    check(await dlg.getByRole("button", { name: "Submit count" }).isDisabled(), "a difference needs an explanation before submitting");
    await dlg.locator("input").first().fill("Three found torn, thrown away");
    await dlg.getByRole("button", { name: "Submit count" }).click();
    await owner.waitForSelector("text=/Count completed: 1 corrected, 1 matched/");
    await owner.getByRole("button", { name: "Review and submit" }).waitFor({ state: "detached" });
    check(await owner.getByText("completed", { exact: true }).first().isVisible(), "count page shows the count as completed");
    check((await stockOf(biz, "NB-200")).on_hand === 47, "notebook stock corrected 50 → 47 by the count");
    check((await stockOf(biz, "PEN-B")).on_hand === 200, "matching pen count changes nothing");
    await shot(owner, "inv-count");
  });

  await step("damage with photo", current, async () => {
    const sugarId = await productId(biz, "SUGAR");
    await owner.goto(`${INV}/inventory/${sugarId}`);
    await owner.getByRole("button", { name: "Stock actions" }).click();
    await owner.getByRole("menuitem", { name: /Report damaged/ }).click();
    await owner.fill("#dmg-qty", "1.5");
    await owner.fill("#dmg-desc", "Bag torn by rats in the back store");
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
    await owner.setInputFiles("#dmg-photos", { name: "torn-bag.png", mimeType: "image/png", buffer: png });
    await owner.getByRole("button", { name: "Submit report" }).click();
    await owner.waitForSelector("text=/DMG.*recorded/");
    const s = await stockOf(biz, "SUGAR");
    check(s.on_hand === 23.5 && s.damaged === 1.5, `sugar 25 → 23.5 sellable, 1.5 kg held as damaged (got ${s.on_hand}/${s.damaged})`);
    const { data: rep } = await biz.admin.from("damaged_goods").select("image_paths").eq("tenant_id", biz.tenantId).single();
    check(rep.image_paths?.length === 1 && rep.image_paths[0].startsWith(biz.tenantId + "/"), "photo stored under the business's folder");
    await owner.goto(`${INV}/damaged`);
    check(await owner.locator("img[alt]").first().isVisible(), "damage report shows its photo");
    await shot(owner, "inv-damaged");
  });

  // ---------- stock operator ----------
  const opEmail = `stock.${biz.code.toLowerCase()}@example.test`;
  const temp = `Temp${uid()}x9z`;
  const { data: u, error: eu } = await biz.admin.auth.admin.createUser({ email: opEmail, password: temp, email_confirm: true });
  if (eu) throw eu;
  const { error: er } = await biz.sb.rpc("admin_register_employee", {
    p_user_id: u.user.id, p_full_name: `Sunil ${biz.code}`, p_email: opEmail, p_employee_code: `S${biz.code}`, p_role: "stock_operator",
  });
  if (er) throw er;
  const op = await openPage(browser, { allowed });
  current = op;
  let adjNumber;
  await step("stock operator", current, async () => {
    await signInAt(op, INV, opEmail, temp);
    await op.waitForURL("**/profile?required=1");
    check(true, "temporary password sends the operator to My Profile");
    await op.fill("#pc", temp);
    await op.fill("#pn", "StockOperator123"); await op.fill("#pa", "StockOperator123");
    await op.getByRole("button", { name: /password/i }).click();
    await op.waitForSelector("text=Recent sign-ins");
    await op.goto(`${INV}/`);
    const nav = (await op.locator("aside").first().textContent()).replace(/\s+/g, " ");
    check(!/Valuation|Purchase orders|Suppliers|Settings|Employees/.test(nav) && /Stock Counting/.test(nav) && /Damaged Goods/.test(nav), "operator nav is limited: " + nav.slice(0, 140));
    check((await op.goto(`${INV}/valuation`)).status() === 404, "operator /valuation -> 404");
    check((await op.goto(`${INV}/purchases`)).status() === 404, "operator /purchases -> 404");
    const ex = await op.request.get(`${INV}/api/exports/valuation?format=csv`);
    check(ex.status() === 403, `operator valuation export -> 403 (got ${ex.status()})`);
    const mv = await op.request.get(`${INV}/api/exports/movements?format=csv`);
    check(mv.status() === 403, `operator movement export -> 403 (got ${mv.status()})`);
    await op.goto(`${INV}/inventory/${riceId}`);
    const body = await op.locator("main").textContent();
    check(!/average cost|at cost|₹5\d\d\.\d\d/i.test(body), "operator sees no cost figures on the stock page");
    // Adjustment: goes for approval, stock unchanged.
    await op.getByRole("button", { name: "Stock actions" }).click();
    await op.getByRole("menuitem", { name: /Adjust stock/ }).click();
    await op.fill("#adj-value", "43");
    await op.fill("#adj-reason", "One bag found split open in the shelf");
    await op.getByRole("button", { name: "Submit adjustment" }).click();
    await op.waitForSelector("text=/sent for approval/");
    adjNumber = (await toastText(op)).match(/ADJ\S+/)?.[0];
    check(!!adjNumber && (await stockOf(biz, "RICE-5")).on_hand === 44, `operator adjustment ${adjNumber} waits for approval; rice still 44`);
    await shot(op, "inv-operator");
  });

  current = owner;
  await step("owner approves", current, async () => {
    await owner.goto(`${INV}/approvals`);
    const row = owner.locator("div", { hasText: adjNumber }).filter({ has: owner.getByRole("button", { name: "Approve" }) }).last();
    await row.getByRole("button", { name: "Approve" }).click();
    await owner.locator("[role=dialog]").getByRole("button", { name: "Approve" }).click();
    await owner.waitForFunction((n) => !document.body.textContent.includes(n) || document.body.textContent.includes("approved"), adjNumber, { timeout: 15000 });
    check((await stockOf(biz, "RICE-5")).on_hand === 43, "after approval rice 44 → 43");
    const { data: mv } = await biz.admin.from("inventory_movements").select("movement_type, quantity").eq("tenant_id", biz.tenantId).eq("product_id", riceId).order("created_at", { ascending: false }).limit(1).single();
    check(mv.movement_type === "adjustment_decrease" && Math.abs(Number(mv.quantity)) === 1, "ledger records adjustment_decrease of 1");
  });

  await step("exports", current, async () => {
    const magic = { pdf: "%PDF", xlsx: "PK\u0003\u0004", csv: null };
    for (const [kind, fmt] of [["stock", "pdf"], ["movements", "xlsx"], ["valuation", "csv"], ["purchases", "xlsx"], ["counts", "pdf"]]) {
      const r = await owner.request.get(`${INV}/api/exports/${kind}?format=${fmt}&range=month`);
      const b = await r.body();
      const ok = r.status() === 200 && (magic[fmt] ? b.subarray(0, 4).toString("latin1") === magic[fmt] : b.toString().includes(","));
      check(ok, `${kind} export as ${fmt.toUpperCase()} (${b.length} bytes, HTTP ${r.status()})`);
      fs.writeFileSync(path.join(ARTIFACTS, `inv-${kind}.${fmt}`), b);
    }
    const csv = fs.readFileSync(path.join(ARTIFACTS, "inv-valuation.csv"), "utf8");
    check(/RICE-5/.test(csv) && /OIL-1/.test(csv), "valuation CSV lists the products");
    const bad = await owner.request.get(`${INV}/api/exports/stock?format=csv&range=custom&from=2026-12-10&to=2026-12-01`);
    check(bad.status() === 400, "export with an impossible date range -> 400");
  });

  await step("CSV import", current, async () => {
    await owner.goto(`${INV}/products/import`);
    const file = path.join(ARTIFACTS, "import-bad.csv");
    fs.writeFileSync(file, `sku,name,selling_price,category,gst_rate,opening_stock,cost\nJAM-${biz.code},Mixed Fruit Jam,120,Spreads,12,10,80\nRICE-5,Duplicate rice,abc,Grocery,150,1,1\n`);
    await owner.setInputFiles("input[type=file]", file);
    await owner.waitForSelector("text=Error report");
    const errs = await owner.locator("table").first().textContent();
    check(/selling_price/.test(errs) && /gst_rate/.test(errs) && /already exists/.test(errs), "bad rows are listed with the column and problem: " + errs.replace(/\s+/g, " ").slice(0, 200));
    check(await owner.getByRole("button", { name: /Import 2 products/ }).isDisabled(), "import blocked while any row is wrong");
    check(!(await biz.admin.from("products").select("id").eq("tenant_id", biz.tenantId).eq("sku", `JAM-${biz.code}`).maybeSingle()).data, "nothing saved from a file with errors");
    fs.writeFileSync(file, `sku,name,selling_price,category,gst_rate,opening_stock,cost\nJAM-${biz.code},Mixed Fruit Jam,120,Spreads,12,10,80\n`);
    await owner.setInputFiles("input[type=file]", file);
    await owner.waitForSelector("text=Every row is valid");
    await owner.getByRole("button", { name: /Import 1 product/ }).click();
    await owner.waitForURL("**/products");
    check((await stockOf(biz, `JAM-${biz.code}`)).on_hand === 10, "imported product has opening stock 10");
    // The POS sells what Inventory created: same products table, no copy.
    const pos = await openPage(browser);
    await step("POS finds imported product", pos, async () => {
      await signInAt(pos, POS, biz.email, biz.password);
      await pos.goto(`${POS}/billing`);
      await pos.getByLabel("Search products").fill("Mixed Fruit");
      await pos.getByRole("button", { name: /Mixed Fruit Jam/ }).first().waitFor();
      check(true, "product imported in Inventory appears in POS billing search");
    });
    await pos.context().close();
  });

  await step("low stock to purchase order", current, async () => {
    // Bring oil low again: 13 on hand, min 5 → set min 20 so it is suggested.
    const oilId = await productId(biz, "OIL-1");
    await biz.sb.from("products").update({ min_stock_level: 20, reorder_quantity: 24 }).eq("id", oilId);
    await owner.goto(`${INV}/low-stock`);
    await owner.getByLabel("Select Sunflower Oil 1 L").check();
    await owner.getByRole("link", { name: "Create purchase order" }).click();
    await owner.waitForURL(/\/purchases\/new\?/);
    const qty = await owner.getByLabel("Quantity of Sunflower Oil 1 L").inputValue();
    check(Number(qty) > 0, `purchase order pre-filled with oil, quantity ${qty}`);
    await shot(owner, "inv-reorder");
  });

  check(owner.errors.length === 0, "no unexpected errors (owner): " + owner.errors.slice(0, 3).join(" | "));
  check(op.errors.length === 0, "no unexpected errors (operator): " + op.errors.slice(0, 3).join(" | "));
}
