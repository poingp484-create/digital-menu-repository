// Offline with a real reload: the service worker serves the billing page, a sale made
// offline survives until the connection returns (exactly once on the server), the
// provisional receipt and the offline page open without a connection, and sign-out
// removes cached pages. Needs a production build (the worker registers only there).
import { BASE, ARTIFACTS, check, openPage, signIn, step, suite } from "./lib.mjs";

const B = BASE;

export async function offline(browser, biz) {
  suite("offline");
  const page = await openPage(browser, { offlineNoise: true });
  const ctx = page.context();
  const errors = page.errors;
  await step("offline", page, async () => {
    await signIn(page, biz.email, biz.password);
    await page.goto(`${B}/billing`);
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    // The first load registers the worker; a second load is controlled by it and caches the page.
    await page.reload();
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15000 });
    await page.waitForSelector("text=Basmati Rice 5 kg");
    await page.waitForFunction(async () => {
      const c = await caches.open("pos-pages-v1");
      return !!(await c.match("/billing")) && !!(await c.match("/print/provisional/__shell"));
    }, null, { timeout: 15000 });
    check(true, "service worker controls the page and cached billing + receipt shell");
    const cacheNames = await page.evaluate(() => caches.keys());
    check(cacheNames.includes("pos-static-v1"), "static cache present: " + cacheNames.join(","));

    const { count: before } = await biz.sb.from("sales").select("id", { count: "exact", head: true });

    // ---- Go offline and reload the billing page.
    await ctx.setOffline(true);
    await page.reload();
    await page.waitForSelector("text=Basmati Rice 5 kg", { timeout: 15000 });
    check(true, "billing page opens offline after reload");
    check(await page.getByText(/Offline/).first().isVisible(), "offline status shown");
    await page.getByLabel("Search products").fill("PEN-B");
    await page.keyboard.press("Enter");
    await page.getByLabel("Search products").fill("PEN-B");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => [...document.querySelectorAll("button")].some((b) => /Charge/.test(b.textContent) && b.textContent.includes("20.00") && !b.disabled));
    await page.keyboard.press("F9");
    await page.getByLabel("Cash received").fill("20");
    await page.getByRole("button", { name: /Complete sale/ }).click();
    await page.waitForSelector("text=Saved offline");
    check(true, "sale saved offline");
    const txn = await page.evaluate(async () => {
      const req = indexedDB.open("pos-offline");
      const db = await new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
      const names = [...db.objectStoreNames];
      const store = names.find((n) => /queue/i.test(n));
      const all = await new Promise((res) => { const r = db.transaction(store).objectStore(store).getAll(); r.onsuccess = () => res(r.result); });
      return all.map((x) => x.client_txn_id);
    });
    check(txn.length >= 1, "queued in IndexedDB: " + txn.length);

    // Provisional receipt opens offline (served from the cached shell) and shows this sale.
    const [receipt] = await Promise.all([ctx.waitForEvent("page"), page.getByRole("button", { name: /Provisional receipt/ }).click()]);
    await receipt.waitForSelector("text=Provisional receipt", { timeout: 15000 });
    const rtext = await receipt.locator("body").textContent();
    check(rtext.includes("NOT A TAX INVOICE") && rtext.includes(txn[txn.length - 1].slice(0, 8).toUpperCase()), "provisional receipt for this sale opens offline");
    await receipt.screenshot({ path: `${ARTIFACTS}/provisional-offline.png`, fullPage: true });
    await receipt.close();

    // Any other page falls back to the offline page with the pending count.
    await page.getByRole("button", { name: "New bill" }).click();
    const other = await ctx.newPage();
    await other.goto(`${B}/transactions`).catch(() => {});
    await other.waitForSelector("text=You are offline", { timeout: 15000 }).catch(async (e) => {
      console.error("DEBUG offline tab:", other.url(), (await other.locator("body").textContent().catch(() => "")).slice(0, 400));
      await other.screenshot({ path: `${ARTIFACTS}/offline-fail.png` });
      throw e;
    });
    check((await other.locator("body").textContent()).includes("waiting on this device"), "offline page shows bills waiting");
    await other.screenshot({ path: `${ARTIFACTS}/offline-page.png` });
    await other.close();

    // ---- Back online: the queue drains and the sale exists exactly once.
    await ctx.setOffline(false);
    await page.waitForFunction(() => !/Pending \(\d+\)/.test(document.body.innerText), null, { timeout: 30000 }).catch(() => {});
    check(!/Pending \(\d+\)/.test(await page.locator("body").textContent()), "queue drained after reconnect");
    const { count: after } = await biz.sb.from("sales").select("id", { count: "exact", head: true });
    check(after === before + 1, `exactly one new sale on the server (${before} -> ${after})`);
    const { data: s } = await biz.sb.from("sales").select("source, grand_total, client_txn_id").eq("client_txn_id", txn[txn.length - 1]).single();
    check(s && s.source === "offline" && Number(s.grand_total) === 20, "offline sale confirmed: " + JSON.stringify(s));

    // ---- Sign-out removes cached pages.
    await page.goto(`${B}/profile`);
    await page.getByRole("button", { name: /E2E Owner/ }).click();
    await page.getByRole("menuitem", { name: /Sign out/ }).click();
    await page.waitForURL("**/login**");
    await page.waitForFunction(async () => !(await (await caches.open("pos-pages-v1")).match("/billing")), null, { timeout: 10000 }).catch(() => {});
    check(!(await page.evaluate(async () => !!(await (await caches.open("pos-pages-v1")).match("/billing")))), "cached billing page removed on sign-out");

  });
  check(errors.length === 0, "no page errors " + JSON.stringify(errors.slice(0, 5)));
  await ctx.close();
}
