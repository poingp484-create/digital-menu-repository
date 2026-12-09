#!/usr/bin/env node
// Browser end-to-end suite for the POS app.
//
//   npm run e2e --workspace tests          (from pos-suite/)
//
// Needs: the app running at BASE_URL (default http://localhost:3000) as a production build
// (`npm run build && npm start` in apps/pos), and the Supabase it uses. Keys come from
// SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY or from `supabase status`.
// The service-role key is used only here, to create the test business; never in the app.
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { ARTIFACTS, BASE, createBusiness, results } from "./lib.mjs";
import { billing } from "./billing.mjs";
import { operations } from "./operations.mjs";
import { offline } from "./offline.mjs";

const only = process.argv.slice(2);
const suites = { billing, operations, offline };
const started = Date.now();

const res = await fetch(`${BASE}/login`).catch(() => null);
if (!res?.ok) {
  console.error(`The app is not reachable at ${BASE}. Start it first (see README).`);
  process.exit(2);
}

const biz = await createBusiness();
console.log(`Test business: ${biz.name} (${biz.email})`);
const browser = await chromium.launch();
for (const [name, fn] of Object.entries(suites)) {
  if (only.length && !only.includes(name)) continue;
  try {
    await fn(browser, biz);
  } catch {
    /* already recorded as a failure with a screenshot; continue with the next suite */
  }
}
await browser.close();

const failed = results.filter((r) => !r.ok);
const summary = {
  base_url: BASE, business: biz.name, finished_at: new Date().toISOString(),
  seconds: Math.round((Date.now() - started) / 1000),
  passed: results.length - failed.length, failed: failed.length, results,
};
fs.writeFileSync(path.join(ARTIFACTS, "results.json"), JSON.stringify(summary, null, 2));
console.log(`\n${summary.passed} passed, ${summary.failed} failed in ${summary.seconds}s. Screenshots and files: ${ARTIFACTS}`);
for (const f of failed) console.log(`  FAIL [${f.suite}] ${f.message}`);
process.exit(failed.length ? 1 : 0);
