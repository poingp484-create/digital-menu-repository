#!/usr/bin/env node
/**
 * Creates the first business and its owner account. Run once per business, from a
 * trusted machine (it needs the service-role key, which must never reach a browser).
 *
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/bootstrap.mjs \
 *     --email owner@shop.in --name "Asha Rao" --business "Asha Stores" --state-code 27 \
 *     [--gstin 27ABCDE1234F1Z5] [--legal-name "Asha Stores Pvt Ltd"] [--password "..."]
 *
 * If --password is omitted a strong random password is generated and printed once.
 * Signup is disabled in this system: all other users are created by the owner/admin
 * from the Employees screen.
 */
import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

function args(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    const key = a.slice(2);
    const val = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : "true";
    out[key] = val;
  }
  return out;
}

function fail(msg) {
  console.error(`Error: ${msg}`);
  process.exit(1);
}

const a = args(process.argv.slice(2));
const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) fail("set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the environment.");
for (const req of ["email", "name", "business", "state-code"]) if (!a[req]) fail(`--${req} is required.`);
if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(a.email)) fail("--email is not a valid email address.");
if (!/^\d{2}$/.test(a["state-code"])) fail("--state-code must be the two-digit GST state code, e.g. 27 for Maharashtra.");
const gstin = a.gstin ? a.gstin.toUpperCase() : null;
if (gstin && !/^[0-9]{2}[A-Z0-9]{13}$/.test(gstin)) fail("--gstin must be 15 characters (2 digits + 13 letters/digits).");
if (gstin && gstin.slice(0, 2) !== a["state-code"]) fail("--gstin must start with the --state-code.");
const generated = !a.password;
let password = a.password;
// Redraw until it has a letter and a digit (the Auth project requires both).
while (!password) {
  const p = randomBytes(12).toString("base64url");
  if (/[A-Za-z]/.test(p) && /\d/.test(p)) password = p;
}
if (password.length < 12 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) fail("--password must be at least 12 characters with letters and a number.");

const sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

const { data: created, error: authErr } = await sb.auth.admin.createUser({
  email: a.email.toLowerCase(),
  password,
  email_confirm: true,
  user_metadata: { full_name: a.name },
});
if (authErr) fail(`could not create the sign-in account: ${authErr.message}`);

const { data: tenantId, error } = await sb.rpc("bootstrap_tenant", {
  p_owner_id: created.user.id,
  p_owner_name: a.name,
  p_owner_email: a.email,
  p_business: {
    display_name: a.business,
    legal_name: a["legal-name"] ?? a.business,
    state_code: a["state-code"],
    gst_registered: !!gstin,
    gstin,
  },
});
if (error) {
  // Do not leave an orphan sign-in account behind.
  await sb.auth.admin.deleteUser(created.user.id);
  fail(`could not create the business: ${error.message}${error.details ? ` (${error.details})` : ""}`);
}

console.log("Business created.");
console.log(`  Business id : ${tenantId}`);
console.log(`  Owner       : ${a.name} <${a.email.toLowerCase()}>`);
if (generated) {
  console.log(`  Password    : ${password}`);
  console.log("  Store this password now; it is not shown again. Change it after the first sign-in.");
}
console.log("Next: sign in, open Settings to complete the business profile, then add products and employees.");
