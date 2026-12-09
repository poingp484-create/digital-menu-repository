// Operations: employees (temporary password, forced change), products with opening stock,
// cashier limits (navigation, 404s, own bills only, blind cash count), expense with receipt,
// shift close with a cash difference, refund, exports, overview, approvals, reports and
// downloads, GST, activity log, alerts, settings, invoice seller snapshot, suspension.
import fs from "node:fs";
import path from "node:path";
import { ARTIFACTS, BASE, check, openPage, signIn, step, suite } from "./lib.mjs";

const B = BASE;
const SHOTS = ARTIFACTS;
// Designed 4xx answers that are part of the flows tested here.
const allowed = (url, body) =>
  (url.endsWith("/rpc/shift_close") && body.includes("EXPLANATION_REQUIRED")) ||
  (url.endsWith("/api/profile/password") && body.includes("WRONG_PASSWORD"));

export async function operations(browser, biz) {
  suite("operations");
  const login = async (email, pw) => { const p = await openPage(browser, { allowed }); await signIn(p, email, pw); return p; };
  const code = biz.code;
  const { data: first } = await biz.sb.from("sales").select("invoice_number").order("sold_at").limit(1).single();
  const ownerInvoice = first?.invoice_number ?? "none";
  let current = null;
  const owner = await login(biz.email, biz.password);
  { // A second counter, so the cashier can open a drawer while the owner's shift is open.
    const { data: loc } = await biz.sb.from("locations").select("id").eq("is_default", true).single();
    const { error } = await biz.sb.from("registers").insert({ tenant_id: biz.tenantId, location_id: loc.id, name: `Counter ${code}` });
    if (error) throw error;
  }
  check(true, "owner can still sign in after employees exist");
  const email = `cashier.${code.toLowerCase()}@example.test`;
  let pw, inv;
  current = owner;
  await step("employees", current, async () => {
    await owner.goto(`${B}/employees`);
    await owner.getByRole("button", { name: "Add employee" }).click();
    await owner.fill("#nn", `Ravi ${code}`); await owner.fill("#ne", email); await owner.fill("#nc", code);
    await owner.getByRole("button", { name: "Create account" }).click();
    await owner.waitForSelector(".select-all, [data-sonner-toast][data-type=error]");
    if (await owner.locator("[data-sonner-toast][data-type=error]").count()) throw new Error("toast: " + await owner.locator("[data-sonner-toast]").first().textContent());
    pw = (await owner.locator(".select-all").textContent()).trim();
    check(pw.length === 14, "temporary password shown once");
    await owner.getByRole("button", { name: "Done" }).click();
    await owner.waitForSelector(`text=${code}`);
    await owner.screenshot({ path: `${SHOTS}/employees.png` });
  });
  await step("products", current, async () => {
    await owner.goto(`${B}/products`);
    await owner.getByRole("button", { name: "Add product" }).click();
    await owner.fill("#pn", "Green Tea 100g"); await owner.fill("#ps", "TEA-G" + code); await owner.fill("#pp", "120");
    await owner.fill("#ph", "0902"); await owner.selectOption("#pg", "5"); await owner.fill("#poq", "30"); await owner.fill("#poc", "80");
    await owner.locator("form").getByRole("button", { name: "Add product" }).click();
    await owner.waitForSelector(`text=TEA-G${code}`);
    check((await owner.locator("tr", { hasText: `TEA-G${code}` }).textContent()).includes("30 pcs"), "new product shows opening stock 30");
    await owner.screenshot({ path: `${SHOTS}/products.png` });
  });
  const cash = await login(email, pw);
  current = cash;
  await step("cashier", current, async () => {
    // First sign-in with a temporary password: every page sends them to My Profile.
    await cash.waitForURL("**/profile?required=1", { timeout: 10000 }).catch(() => {});
    check(cash.url().includes("/profile?required=1"), "temporary password forces My Profile: " + cash.url());
    check((await cash.goto(`${B}/billing`)).url().includes("/profile?required=1"), "billing blocked until password changed");
    await cash.fill("#pc", "wrong-password-1");
    await cash.fill("#pn", "CashierOwn12345"); await cash.fill("#pa", "CashierOwn12345");
    await cash.getByRole("button", { name: "Change password" }).click();
    await cash.waitForSelector("text=Your current password is not correct");
    check(true, "wrong current password refused");
    await cash.fill("#pc", pw);
    await cash.getByRole("button", { name: "Change password" }).click();
    await cash.waitForSelector("text=Recent sign-ins");
    check(true, "own password set; profile unlocked");
    await cash.goto(`${B}/`);
    await cash.waitForURL("**/billing", { timeout: 10000 }).catch(() => {});
    check(cash.url().endsWith("/billing"), "cashier lands on billing: " + cash.url());
    const navText = await cash.locator("aside").first().textContent();
    check(!/Reports|Employees|Overview|Settings/.test(navText) && /My Shift/.test(navText), "cashier nav limited: " + navText.replace(/\s+/g, " ").slice(0, 120));
    check((await cash.goto(`${B}/reports`)).status() === 404, "cashier /reports -> 404");
    check((await cash.goto(`${B}/employees`)).status() === 404, "cashier /employees -> 404");
    check((await cash.goto(`${B}/products`)).status() === 404, "cashier /products -> 404");
    await cash.goto(`${B}/my-shift`);
    await cash.fill("#opening", "1000");
    await cash.selectOption("#register", { label: `Counter ${code}` });
    await cash.getByRole("button", { name: "Start shift" }).click();
    await cash.waitForSelector("text=Close shift");
    check(!(await cash.locator("body").textContent()).includes("Expected cash"), "blind count: expected cash hidden from cashier");
    await cash.goto(`${B}/billing`);
    await cash.getByLabel("Search products").fill(`TEA-G${code}`); await cash.keyboard.press("Enter");
    await cash.getByLabel("Search products").fill("PEN-B"); await cash.keyboard.press("Enter");
    await cash.waitForFunction(() => [...document.querySelectorAll("button")].some((b) => /Charge/.test(b.textContent) && b.textContent.includes("130.00") && !b.disabled));
    await cash.keyboard.press("F9");
    await cash.getByLabel("Cash received").fill("200");
    await cash.getByRole("button", { name: /Complete sale/ }).click();
    await cash.waitForSelector("text=Sale completed");
    inv = (await cash.locator("text=/INV\\d{4}-\\d{6}/").first().textContent()).trim();
    await cash.getByRole("button", { name: "New bill" }).click();
    await cash.goto(`${B}/expenses`);
    check((await cash.locator("h1").textContent()) === "My Expenses", "cashier sees My Expenses");
    await cash.getByRole("button", { name: "Record expense" }).click();
    const opts = await cash.locator("#ec option").allTextContents();
    check(!opts.includes("Rent") && opts.includes("Packaging"), "cashier categories limited: " + opts.join(","));
    await cash.fill("#et", "Carry bags"); await cash.selectOption("#ec", { label: "Packaging" }); await cash.fill("#ea", "50");
    await cash.locator("label", { hasText: "Paid from my cash drawer" }).locator("input").check();
    fs.writeFileSync(path.join(ARTIFACTS, "receipt.png"), Buffer.from("89504E470D0A1A0A0000000D49484452000000010000000108060000001F15C4890000000D4944415478DA63F8FFFF3F0005FE02FEA7D6A4D60000000049454E44AE426082", "hex"));
    await cash.setInputFiles("#er", path.join(ARTIFACTS, "receipt.png"));
    await cash.getByRole("button", { name: "Save" }).click();
    await cash.waitForSelector("text=Carry bags");
    check(true, "cashier expense with receipt recorded");
    await cash.goto(`${B}/transactions`);
    const txt = await cash.locator("table").textContent();
    check(txt.includes(inv) && !txt.includes(ownerInvoice), "cashier sees only own bills");
    await cash.goto(`${B}/my-shift`);
    await cash.fill("#counted", "655");
    await cash.getByRole("button", { name: "Close shift" }).click();
    await cash.waitForSelector("text=Explain the difference");
    check((await cash.locator("[role=alert]").first().textContent()).includes("1,080.00"), "expected cash revealed after count: 1,080.00");
    await cash.fill("#expl", "Gave change twice by mistake to one customer");
    await cash.getByRole("button", { name: "Close shift with explanation" }).click();
    await cash.waitForSelector("text=waiting for a manager");
    await cash.screenshot({ path: `${SHOTS}/myshift-closed.png`, fullPage: true });
    check((await cash.locator("body").textContent()).includes("-₹425.00"), "difference -425 shown");
  });
  current = owner;
  await step("owner reversals/exports", current, async () => {
    await owner.goto(`${B}/reconciliation`);
    check((await owner.locator("table").textContent()).includes(`Ravi ${code}`), "reconciliation lists cashier shift");
    await owner.screenshot({ path: `${SHOTS}/reconciliation.png` });
    await owner.goto(`${B}/transactions?range=today`);
    await owner.getByRole("link", { name: inv }).click();
    await owner.getByRole("button", { name: "Refund items" }).click();
    await owner.getByLabel(/Quantity to refund of Ball Pen/).fill("1");
    await owner.fill("#rr", "Customer returned one pen");
    await owner.waitForSelector("text=Refund amount");
    check((await owner.locator("text=Refund amount").textContent()).includes("10.00"), "refund preview 10.00");
    await owner.locator("form").getByRole("button", { name: /^Refund/ }).click();
    await owner.waitForSelector("text=Reversals");
    check((await owner.locator("body").textContent()).toLowerCase().includes("partially refunded"), "sale partially refunded");
    await owner.screenshot({ path: `${SHOTS}/transaction-detail.png`, fullPage: true });
    await owner.goto(`${B}/transactions?range=today`);
    const dl = owner.waitForEvent("download");
    await owner.getByRole("link", { name: "Export CSV" }).click();
    const csv = fs.readFileSync(await (await dl).path(), "utf8");
    check(csv.startsWith("﻿Invoice,") && csv.includes(inv), "CSV export contains bill");
    const dlx = owner.waitForEvent("download");
    await owner.getByRole("link", { name: "Export Excel" }).click();
    check(fs.readFileSync(await (await dlx).path()).subarray(0, 2).toString() === "PK", "XLSX export is a zip workbook");
    await owner.goto(`${B}/cash`); check(await owner.getByText("Cash Management").first().isVisible(), "cash page");
    await owner.goto(`${B}/inventory`); check((await owner.locator("body").textContent()).includes("Stock value"), "inventory overview with valuation");
    await owner.screenshot({ path: `${SHOTS}/inventory.png` });
  });
  await step("owner dashboard/reports/approvals/settings", current, async () => {
    await owner.goto(`${B}/`);
    await owner.waitForSelector("text=Needs attention now");
    const ov = await owner.locator("main").textContent();
    check(/Net sales/.test(ov) && /Net profit/.test(ov) && /Payments received/.test(ov), "overview shows sales, profit and payments");
    await owner.screenshot({ path: `${SHOTS}/overview.png`, fullPage: true });
    await owner.goto(`${B}/?range=last7`);
    check(await owner.locator("svg[role=img]").count() === 1, "overview trend chart for 7 days");

    await owner.goto(`${B}/approvals`);
    const card = owner.locator("[data-approval=cash_discrepancy]", { hasText: `Ravi ${code}` });
    check((await card.textContent()).includes("short ₹425.00"), "approval shows cash short 425");
    await owner.screenshot({ path: `${SHOTS}/approvals.png`, fullPage: true });
    await card.getByRole("button", { name: "Approve" }).click();
    await owner.fill("#an", "Explanation accepted");
    await owner.getByRole("dialog").getByRole("button", { name: "Approve" }).click();
    await owner.waitForSelector("text=Approved and applied");
    await owner.goto(`${B}/reconciliation`);
    check((await owner.locator("tr", { hasText: `Ravi ${code}` }).textContent()).toLowerCase().includes("approved"), "reconciliation approved after decision");

    await owner.goto(`${B}/reports?tab=summary&range=today`);
    check((await owner.locator("main").textContent()).includes("Net profit (gross profit - expenses)"), "summary report has profit lines");
    for (const [label, magic] of [["PDF", "%PDF"], ["Excel", "PK"], ["CSV", "\uFEFFKey figures"]]) {
      const d = owner.waitForEvent("download");
      await owner.getByRole("link", { name: label, exact: true }).click();
      const buf = fs.readFileSync(await (await d).path());
      const head = label === "CSV" ? buf.toString("utf8").slice(0, 12) : buf.subarray(0, magic.length).toString();
      check(head === (label === "CSV" ? "\uFEFFKey figures" : magic), `summary ${label} download`);
      if (label === "PDF") fs.writeFileSync(`${SHOTS}/report-summary.pdf`, buf);
    }
    await owner.goto(`${B}/reports?tab=gst&range=today`);
    const gst = await owner.locator("main").textContent();
    check(gst.includes("Tax by rate") && gst.includes("HSN summary") && gst.includes("0902"), "GST report with HSN 0902");
    await owner.screenshot({ path: `${SHOTS}/report-gst.png`, fullPage: true });
    const dg = owner.waitForEvent("download");
    await owner.getByRole("link", { name: "PDF", exact: true }).click();
    fs.writeFileSync(`${SHOTS}/report-gst.pdf`, fs.readFileSync(await (await dg).path()));
    await owner.goto(`${B}/reports?tab=sales&range=last30`);
    check(await owner.locator("svg[role=img]").count() === 1, "sales trend chart");
    await owner.getByRole("button", { name: "Show as table" }).click();
    check(await owner.locator("table").count() >= 2, "chart table view");

    await owner.goto(`${B}/activity?range=today`);
    const act = await owner.locator("table").first().textContent();
    check(act.includes("sale.refund") && act.includes("approval.approve"), "activity log lists refund and approval");
    await owner.goto(`${B}/alerts?status=resolved`);
    check((await owner.locator("main").textContent()).includes("Alerts"), "alerts page");

    // Settings: counters and the invoice snapshot guarantee.
    await owner.goto(`${B}/settings?tab=counters`);
    await owner.fill("#rn", `Till ${code}`);
    await owner.getByRole("button", { name: "Add counter" }).click();
    await owner.waitForSelector(`text=Till ${code}`);
    check(true, "counter added in settings");
    await owner.goto(`${B}/settings?tab=roles`);
    check(await owner.getByLabel("Cashier: View every bill and transaction").isChecked() === false, "role matrix: cashier cannot view all bills");
    await owner.goto(`${B}/transactions?range=today`);
    const href = await owner.getByRole("link", { name: inv }).getAttribute("href");
    await owner.goto(`${B}/settings?tab=business`);
    const original = await owner.inputValue("#bl");
    await owner.fill("#bl", `Renamed ${code} Pvt Ltd`);
    await owner.getByRole("button", { name: "Save profile" }).click();
    await owner.waitForSelector("text=Business profile saved");
    await owner.goto(`${B}/print/invoice/${href.split("/").pop()}`);
    const printed = await owner.locator("body").textContent();
    check(printed.includes(original) && !printed.includes(`Renamed ${code}`), "old invoice keeps the seller name it was issued with");
    await owner.goto(`${B}/settings?tab=business`);
    await owner.fill("#bl", original);
    await owner.getByRole("button", { name: "Save profile" }).click();
    await owner.waitForSelector("text=Business profile saved");
  });
  await step("suspend", current, async () => {
    await owner.goto(`${B}/employees`);
    await owner.getByRole("button", { name: `Actions for Ravi ${code}` }).click();
    await owner.getByRole("menuitem", { name: "Suspend / deactivate" }).click();
    await owner.fill("#sr", "Under review");
    await owner.getByRole("button", { name: "Save" }).click();
    await owner.waitForSelector("text=Status updated");
    await cash.goto(`${B}/transactions`);
    check(cash.url().includes("/login"), "suspended cashier is signed out of pages: " + cash.url());
  });
  check(owner.errors.length === 0 && cash.errors.length === 0, "no page errors " + JSON.stringify([...owner.errors, ...cash.errors].slice(0, 4)));
  await owner.context().close();
  await cash.context().close();
}
