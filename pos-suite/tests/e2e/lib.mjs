// Shared helpers for the browser end-to-end suite.
// Each run creates its own business (owner, products, stock) so it works on any database
// that has the migrations applied, and never depends on or changes other businesses.
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const here = path.dirname(fileURLToPath(import.meta.url));
export const ARTIFACTS = process.env.E2E_ARTIFACTS ?? path.join(here, "artifacts");
fs.mkdirSync(ARTIFACTS, { recursive: true });
export const BASE = (process.env.BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");

/** Supabase URL and keys from the environment, or from the local Supabase CLI. */
export function supabaseEnv() {
  let url = process.env.SUPABASE_URL, anon = process.env.SUPABASE_ANON_KEY, service = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !anon || !service) {
    const out = execSync("npx supabase status -o env", { cwd: path.join(here, "..", ".."), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    const get = (k) => out.match(new RegExp(`^${k}="?([^"\\n]+)"?$`, "m"))?.[1];
    url ??= get("API_URL"); anon ??= get("ANON_KEY"); service ??= get("SERVICE_ROLE_KEY");
  }
  if (!url || !anon || !service) throw new Error("Set SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY, or start local Supabase.");
  return { url, anon, service };
}

// ---------- reporting ----------
export const results = [];
let suiteName = "";
export function suite(name) { suiteName = name; console.log(`\n## ${name}`); }
export function check(cond, message) {
  results.push({ suite: suiteName, ok: !!cond, message });
  console.log(`${cond ? "ok  " : "FAIL"} ${message}`);
}
/** Runs a block; an exception is recorded as a failure (with a screenshot) and stops the suite. */
export async function step(name, page, fn) {
  try {
    await fn();
  } catch (e) {
    check(false, `${name}: ${String(e).split("\n")[0]}`);
    if (page) await page.screenshot({ path: path.join(ARTIFACTS, `fail-${suiteName}-${name}.png`.replace(/\s+/g, "_")), fullPage: true }).catch(() => {});
    throw e;
  }
}
export const shot = (page, name) => page.screenshot({ path: path.join(ARTIFACTS, `${name}.png`), fullPage: true });

// ---------- test business ----------
export const uid = () => randomBytes(3).toString("hex").toUpperCase();

const PRODUCTS = [
  // sku, name, barcode, category, price, gst, hsn, price incl. tax, opening qty, unit cost
  ["RICE-5", "Basmati Rice 5 kg", "8901234500011", "Grocery", "650.00", 5, "1006", true, 40, "520"],
  ["OIL-1", "Sunflower Oil 1 L", "8901234500028", "Grocery", "180.00", 5, "1512", true, 3, "150"],
  ["PEN-B", "Ball Pen Blue", "8901234500035", "Stationery", "10.00", 18, "9608", true, 200, "6"],
  ["NB-200", "Notebook 200 pages", "8901234500042", "Stationery", "85.00", 12, "4820", false, 50, "55"],
  ["SUGAR", "Sugar (loose)", null, "Grocery", "48.00", 5, "1701", true, 25, "40"],
];

/** A new GST-registered business (Maharashtra) with an owner, five products and opening stock. */
export async function createBusiness() {
  const env = supabaseEnv();
  const admin = createClient(env.url, env.service, { auth: { persistSession: false } });
  const code = uid();
  const email = `e2e.owner.${code.toLowerCase()}@example.test`;
  const password = `E2eOwner${code}9`;
  const { data: created, error: e1 } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (e1) throw e1;
  const { error: e2 } = await admin.rpc("bootstrap_tenant", {
    p_owner_id: created.user.id, p_owner_name: "E2E Owner", p_owner_email: email,
    p_business: { display_name: `E2E Stores ${code}`, legal_name: `E2E Stores ${code} Pvt Ltd`, state_code: "27", gst_registered: true, gstin: "27ABCDE1234F1Z5" },
  });
  if (e2) throw e2;
  const sb = createClient(env.url, env.anon, { auth: { persistSession: false } });
  const { error: e3 } = await sb.auth.signInWithPassword({ email, password });
  if (e3) throw e3;
  const { data: me } = await sb.from("users").select("tenant_id").single();
  const cats = {};
  for (const name of ["Grocery", "Stationery"]) {
    const { data, error } = await sb.from("product_categories").insert({ tenant_id: me.tenant_id, name }).select("id").single();
    if (error) throw error;
    cats[name] = data.id;
  }
  for (const [sku, name, barcode, cat, price, gst, hsn, incl, qty, cost] of PRODUCTS) {
    const { data: p, error } = await sb.from("products").insert({
      tenant_id: me.tenant_id, sku, name, barcode, category_id: cats[cat], selling_price: price, gst_rate: gst, hsn_sac: hsn,
      price_includes_tax: incl, unit: sku === "SUGAR" ? "kg" : "pcs", allow_fractional_qty: sku === "SUGAR", min_stock_level: 5,
    }).select("id").single();
    if (error) throw error;
    const { error: es } = await sb.rpc("inventory_set_opening_stock", { p_product_id: p.id, p_quantity: qty, p_unit_cost: cost });
    if (es) throw es;
  }
  return { code, tenantId: me.tenant_id, email, password, name: `E2E Stores ${code} Pvt Ltd`, sb, admin };
}

// ---------- browser ----------
/**
 * A page that records errors. The browser logs every 4xx response as a console error, so
 * responses are judged by `allowed(url, body)`: designed outcomes (for example a shift close
 * that asks for an explanation) are allowed; anything else is an error.
 */
export async function openPage(browser, { allowed = () => false, offlineNoise = false, ...ctxOptions } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 860 }, acceptDownloads: true, ...ctxOptions });
  const page = await ctx.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(String(e)));
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const t = m.text();
    if (/status of (400|404)/.test(t)) return;                  // judged below by the response itself
    if (offlineNoise && /ERR_INTERNET_DISCONNECTED|Failed to fetch|net::ERR/.test(t)) return;
    page.errors.push(t);
  });
  page.on("response", async (r) => {
    if (r.status() < 400 || r.status() === 404) return;
    const body = await r.text().catch(() => "");
    if (allowed(r.url(), body)) return;
    page.errors.push(`HTTP ${r.status()} ${r.url()} ${body.slice(0, 200)}`);
  });
  return page;
}

export async function signIn(page, email, password) {
  await page.goto(`${BASE}/login`);
  await page.fill("#email", email);
  await page.fill("#password", password);
  await page.click("button[type=submit]");
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20000 });
}

/** Waits until the Charge button shows this total and can be pressed. */
export async function waitForTotal(page, total) {
  await page.waitForFunction((t) => [...document.querySelectorAll("button")].some((b) => /Charge/.test(b.textContent) && b.textContent.includes(t) && !b.disabled), total);
}
