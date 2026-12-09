import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { execSync } from "node:child_process";
import { randomUUID } from "node:crypto";

/**
 * Integration helpers. Everything goes through the real Supabase API (GoTrue +
 * PostgREST) with real signed-in users, so RLS, grants and functions are tested
 * exactly as the applications use them.
 */
function localEnv(): { url: string; anon: string; service: string } {
  if (process.env.SUPABASE_URL && process.env.SUPABASE_ANON_KEY && process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return { url: process.env.SUPABASE_URL, anon: process.env.SUPABASE_ANON_KEY, service: process.env.SUPABASE_SERVICE_ROLE_KEY };
  }
  const out = execSync("npx supabase status -o json", { cwd: new URL("..", import.meta.url).pathname, stdio: ["ignore", "pipe", "ignore"] });
  const j = JSON.parse(out.toString());
  return { url: j.API_URL, anon: j.ANON_KEY, service: j.SERVICE_ROLE_KEY };
}

export const env = localEnv();

export type Client = SupabaseClient;

export const service: Client = createClient(env.url, env.service, {
  auth: { persistSession: false, autoRefreshToken: false },
});

export function anonClient(): Client {
  return createClient(env.url, env.anon, { auth: { persistSession: false, autoRefreshToken: false } });
}

const PASSWORD = "Test-password-123!";

export async function createAuthUser(email: string): Promise<string> {
  const { data, error } = await service.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
  if (error) throw error;
  return data.user.id;
}

export async function signIn(email: string): Promise<Client> {
  const c = anonClient();
  const { error } = await c.auth.signInWithPassword({ email, password: PASSWORD });
  if (error) throw error;
  return c;
}

export function uniq(prefix = "t"): string {
  return `${prefix}${randomUUID().slice(0, 8)}`;
}

export interface Tenant {
  tenantId: string;
  ownerId: string;
  owner: Client;
  locationId: string;
  registerId: string;
}

export async function createTenant(opts: { gst?: boolean; stateCode?: string; roundToRupee?: boolean } = {}): Promise<Tenant> {
  const email = `${uniq("owner")}@example.test`;
  const ownerId = await createAuthUser(email);
  const { data: tenantId, error } = await service.rpc("bootstrap_tenant", {
    p_owner_id: ownerId,
    p_owner_name: "Test Owner",
    p_owner_email: email,
    p_business: {
      display_name: `Shop ${uniq()}`,
      state_code: opts.stateCode ?? "27",
      gst_registered: opts.gst ?? true,
      gstin: opts.gst === false ? null : "27ABCDE1234F1Z5",
    },
  });
  if (error) throw error;
  const owner = await signIn(email);
  if (opts.roundToRupee === false) {
    const { error: e2 } = await owner.from("business_profiles").update({ round_to_rupee: false }).eq("tenant_id", tenantId);
    if (e2) throw e2;
  }
  const { data: loc } = await owner.from("locations").select("id").eq("is_default", true).single();
  const { data: reg } = await owner.from("registers").select("id").limit(1).single();
  return { tenantId: tenantId as string, ownerId, owner, locationId: loc!.id, registerId: reg!.id };
}

export async function addEmployee(t: Tenant, role: string, code = uniq("E").toUpperCase()): Promise<{ id: string; client: Client; email: string }> {
  const email = `${uniq(role)}@example.test`;
  const id = await createAuthUser(email);
  const { error } = await t.owner.rpc("admin_register_employee", {
    p_user_id: id, p_full_name: `${role} ${code}`, p_email: email, p_employee_code: code, p_role: role,
  });
  if (error) throw error;
  return { id, client: await signIn(email), email };
}

export interface ProductOpts {
  price?: string;
  gst?: number;
  inclusive?: boolean;
  stock?: number;
  cost?: number;
  track?: boolean;
  minStock?: number;
  fractional?: boolean;
}

export async function createProduct(t: Tenant, o: ProductOpts = {}) {
  const { data, error } = await t.owner
    .from("products")
    .insert({
      tenant_id: t.tenantId,
      sku: uniq("SKU"),
      name: `Product ${uniq()}`,
      selling_price: o.price ?? "100.00",
      gst_rate: o.gst ?? 18,
      price_includes_tax: o.inclusive ?? true,
      track_inventory: o.track ?? true,
      min_stock_level: o.minStock ?? 0,
      allow_fractional_qty: o.fractional ?? false,
    })
    .select()
    .single();
  if (error) throw error;
  if (o.stock && o.stock > 0) {
    const { error: e2 } = await t.owner.rpc("inventory_set_opening_stock", {
      p_product_id: data.id, p_quantity: o.stock, p_unit_cost: o.cost ?? null,
    });
    if (e2) throw e2;
  }
  return data as { id: string; sku: string; name: string; selling_price: string };
}

export async function stockOf(t: Tenant, productId: string): Promise<number> {
  const { data, error } = await t.owner.from("inventory").select("qty_on_hand, qty_available, qty_damaged, qty_pending_inspection")
    .eq("product_id", productId).eq("location_id", t.locationId).single();
  if (error) throw error;
  return Number(data.qty_available);
}

export async function inventoryRow(t: Tenant, productId: string) {
  const { data, error } = await t.owner.from("inventory").select("*").eq("product_id", productId).eq("location_id", t.locationId).single();
  if (error) throw error;
  return data;
}

export async function startShift(c: Client, opening = 0, registerId: string | null = null) {
  const { data, error } = await c.rpc("shift_start", { p_opening_cash: opening, p_register_id: registerId });
  if (error) throw error;
  return data as { id: string };
}

export interface SaleItem { product_id: string; quantity: number | string; discount_amount?: string; discount_percent?: number; unit_price?: string }

export function salePayload(items: SaleItem[], payments: { method: string; amount: string; tendered?: string; reference?: string }[], extra: Record<string, unknown> = {}) {
  return { client_txn_id: randomUUID(), items, payments, ...extra };
}

export async function sell(c: Client, payload: Record<string, unknown>) {
  return c.rpc("pos_create_sale", { p_payload: payload });
}

export async function mustSell(c: Client, payload: Record<string, unknown>) {
  const { data, error } = await sell(c, payload);
  if (error) throw new Error(`${error.message}: ${error.details}`);
  return data as { replayed: boolean; document: { sale: Record<string, string>; items: Record<string, string>[]; payments: Record<string, string>[] }; stock: unknown[] };
}
