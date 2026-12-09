#!/usr/bin/env node
// Browser end-to-end suite for the inventory app, together with the POS app.
//
//   npm run e2e:inventory --workspace tests          (from pos-suite/)
//
// Needs both apps running as production builds: the POS at BASE_URL (default
// http://localhost:3000) and the inventory app at INV_BASE_URL (default http://localhost:3001),
// on the same Supabase. Keys come from SUPABASE_URL / SUPABASE_ANON_KEY /
// SUPABASE_SERVICE_ROLE_KEY or from `supabase status`. The service-role key is used only by
// this script, to create the test business and check the database; never in either app.
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { ARTIFACTS, BASE, createBusiness, results } from "./lib.mjs";
import { INV, inventory } from "./inventory.mjs";

const started = Date.now();
for (const url of [BASE, INV]) {
  const res = await fetch(`${url}/login`).catch(() => null);
  if (!res?.ok) { console.error(`No app is reachable at ${url}. Start both apps first (see README).`); process.exit(2); }
}
const biz = await createBusiness();
console.log(`Test business: ${biz.name} (${biz.email})`);
const browser = await chromium.launch();
try { await inventory(browser, biz); } catch { /* recorded as a failure with a screenshot */ }
await browser.close();

const failed = results.filter((r) => !r.ok);
const summary = {
  pos_url: BASE, inventory_url: INV, business: biz.name, finished_at: new Date().toISOString(),
  seconds: Math.round((Date.now() - started) / 1000), passed: results.length - failed.length, failed: failed.length, results,
};
fs.writeFileSync(path.join(ARTIFACTS, "inventory-results.json"), JSON.stringify(summary, null, 2));
console.log(`\n${summary.passed} passed, ${summary.failed} failed in ${summary.seconds}s. Screenshots and files: ${ARTIFACTS}`);
for (const f of failed) console.log(`  FAIL [${f.suite}] ${f.message}`);
process.exit(failed.length ? 1 : 0);
