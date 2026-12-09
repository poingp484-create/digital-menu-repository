// Billing: shift gate, barcode scan, cart, cash payment with change, invoice (screen,
// print view, PDF), stock deduction, and a sale while the connection drops.
import fs from "node:fs";
import path from "node:path";
import { ARTIFACTS, BASE, check, openPage, shot, signIn, step, suite, waitForTotal } from "./lib.mjs";

export async function billing(browser, biz) {
  suite("billing");
  const h = (await fetch(`${BASE}/login`)).headers;
  check(/frame-ancestors 'none'/.test(h.get("content-security-policy") ?? "") && h.get("x-frame-options") === "DENY"
    && h.get("x-content-type-options") === "nosniff" && !h.get("x-powered-by"), "security headers sent (CSP, frame, nosniff)");
  const page = await openPage(browser);
  await step("sale", page, async () => {
    await signIn(page, biz.email, biz.password);
    await page.goto(`${BASE}/billing`);
    await page.waitForSelector("text=Start a shift before billing");
    check(true, "billing is blocked until a shift is open");
    const { error } = await biz.sb.rpc("shift_start", { p_opening_cash: 1000 });
    check(!error, "shift started" + (error ? `: ${error.message}` : ""));
    await page.reload();
    await page.waitForSelector("text=Basmati Rice 5 kg");

    await page.getByLabel("Search products").fill("8901234500011"); // barcode scan
    await page.keyboard.press("Enter");
    for (let i = 0; i < 3; i++) await page.getByRole("button", { name: /^Ball Pen Blue PEN-B/ }).click();
    await waitForTotal(page, "680.00");
    check(true, "barcode + taps: total 680.00");
    await shot(page, "billing-cart");
    await page.keyboard.press("F9");
    await page.getByLabel("Cash received").fill("700");
    check(await page.getByText("Change to return").isVisible(), "change shown while paying");
    await page.getByRole("button", { name: /Complete sale/ }).click();
    await page.waitForSelector("text=Sale completed");
    const inv = (await page.locator("text=/INV\\d{4}-\\d{6}/").first().textContent()).trim();
    check(/^INV\d{4}-000001$/.test(inv), `first invoice number ${inv}`);
    check((await page.locator("[role=dialog]").textContent()).includes("20.00"), "change 20.00 on the result");
    await shot(page, "billing-done");

    const { data: sale } = await biz.sb.from("sales").select("id, grand_total, change_given").eq("invoice_number", inv).single();
    check(Number(sale.grand_total) === 680 && Number(sale.change_given) === 20, "saved sale: 680.00, change 20.00");
    const pdf = await page.request.get(`${BASE}/api/invoices/${sale.id}/pdf`);
    const body = await pdf.body();
    check(pdf.headers()["content-type"] === "application/pdf" && body.subarray(0, 4).toString() === "%PDF", `invoice PDF (${body.length} bytes)`);
    fs.writeFileSync(path.join(ARTIFACTS, "invoice.pdf"), body);
    const print = await page.context().newPage();
    await print.goto(`${BASE}/print/invoice/${sale.id}`);
    check(await print.getByText("Tax Invoice").first().isVisible(), "A4 print view");
    check(await print.getByText("Rupees Six Hundred Eighty Only").isVisible(), "amount in words");
    await shot(print, "invoice-a4");
    await print.goto(`${BASE}/print/invoice/${sale.id}?size=thermal`);
    await shot(print, "invoice-thermal");
    await print.close();
    await page.getByRole("button", { name: "New bill" }).click();
    const { data: inv0 } = await biz.sb.from("inventory").select("qty_on_hand, products!inner(sku)").eq("products.sku", "RICE-5").single();
    check(Number(inv0.qty_on_hand) === 39, "rice stock 40 → 39");
  });

  await step("connection drops", page, async () => {
    await page.context().setOffline(true);
    await page.waitForTimeout(300);
    await page.getByLabel("Search products").fill("sugar");
    await page.keyboard.press("Enter");
    await page.getByLabel("Quantity of Sugar (loose)").fill("1.5");
    await waitForTotal(page, "72.00");
    await page.keyboard.press("F9");
    await page.getByRole("button", { name: /Complete sale/ }).click();
    await page.waitForSelector("text=Saved offline");
    check(true, "sale saved on the device while offline");
    await page.getByRole("button", { name: "New bill" }).click();
    check((await page.getByRole("button", { name: /Pending/ }).textContent()).includes("(1)"), "1 bill pending");
    await page.context().setOffline(false);
    await page.waitForFunction(() => !document.body.innerText.includes("Pending (1)"), null, { timeout: 30000 }).catch(() => {});
    check(!(await page.getByRole("button", { name: /Pending/ }).textContent()).includes("(1)"), "queue sent after reconnect");
    const { data: off } = await biz.sb.from("sales").select("invoice_number, grand_total").eq("source", "offline");
    check(off.length === 1 && Number(off[0].grand_total) === 72, `offline sale confirmed once: ${JSON.stringify(off)}`);
  });
  check(page.errors.length === 0, `no page errors ${JSON.stringify(page.errors.slice(0, 4))}`);
  await page.context().close();

  const guess = await openPage(browser);
  await step("sign-in lockout", guess, async () => {
    const messages = [];
    await guess.goto(`${BASE}/login`);
    for (let i = 1; i <= 9; i++) {
      await guess.fill("#email", `nobody.${biz.code.toLowerCase()}@example.test`);
      await guess.fill("#password", `Wrong-guess-${i}`);
      await guess.click("button[type=submit]");
      const alert = guess.getByText(/Email or password is incorrect|Too many attempts/);
      await alert.waitFor();
      messages.push(await alert.textContent());
      await guess.reload();
    }
    check(messages.slice(0, 8).every((m) => m.includes("incorrect")) && messages[8].includes("Too many attempts"),
      `9th wrong sign-in is locked out: ${messages[8]}`);
  });
  await guess.context().close();
}
