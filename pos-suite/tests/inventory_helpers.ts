import { randomUUID } from "node:crypto";
import { addEmployee, inventoryRow, uniq, type Client, type Tenant } from "./helpers";

/** Calls an RPC and returns its data, throwing with the code and detail on error. */
export async function call<T = any>(c: Client, fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await c.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}: ${error.details ?? ""}`);
  return data as T;
}

/** Calls an RPC that must fail and returns the error code (message). */
export async function failCode(c: Client, fn: string, args: Record<string, unknown> = {}): Promise<string> {
  const { error } = await c.rpc(fn, args);
  if (!error) throw new Error(`${fn} was expected to fail but succeeded`);
  return error.message;
}

export async function createSupplier(t: Tenant, name = `Supplier ${uniq()}`) {
  const { data, error } = await t.owner.from("suppliers").insert({ tenant_id: t.tenantId, name }).select().single();
  if (error) throw error;
  return data as { id: string; name: string };
}

/** Creates and places a purchase order. */
export async function placeOrder(c: Client, supplierId: string, items: { product_id: string; quantity: number; unit_cost: number; gst_rate?: number }[]) {
  const po = await call(c, "purchase_order_save", { p: { supplier_id: supplierId, items } });
  await call(c, "purchase_order_set_status", { p_id: po.id, p_action: "order" });
  return po as { id: string; po_number: string };
}

export function receipt(extra: Record<string, unknown>) {
  return { client_txn_id: randomUUID(), ...extra };
}

export async function onHand(t: Tenant, productId: string) {
  const r = await inventoryRow(t, productId);
  return {
    on_hand: Number(r.qty_on_hand), available: Number(r.qty_available), damaged: Number(r.qty_damaged),
    pending: Number(r.qty_pending_inspection),
  };
}

export async function avgCost(t: Tenant, productId: string): Promise<number> {
  const { data, error } = await t.owner.from("product_costs").select("average_cost").eq("product_id", productId).single();
  if (error) throw error;
  return Number(data.average_cost);
}

export async function movements(t: Tenant, productId: string) {
  const { data, error } = await t.owner.from("inventory_movements")
    .select("id, movement_type, bucket, quantity, previous_qty, resulting_qty, reference_type, reference_number, sale_id, approval_request_id, group_id, created_at")
    .eq("product_id", productId).order("created_at").order("id");
  if (error) throw error;
  return data!.map((m) => ({ ...m, quantity: Number(m.quantity) }));
}

/** Movement costs, readable only with cost and movement permissions. */
export async function movementCosts(t: Tenant, productId: string): Promise<Map<string, number | null>> {
  const { data, error } = await t.owner.from("inventory_movement_costs").select("id, unit_cost").eq("product_id", productId);
  if (error) throw error;
  return new Map(data!.map((m) => [m.id as string, m.unit_cost == null ? null : Number(m.unit_cost)]));
}

export async function costHistory(t: Tenant, productId: string) {
  const { data, error } = await t.owner.from("product_cost_history").select("source, previous_cost, new_cost, created_at")
    .eq("product_id", productId).order("created_at").order("id");
  if (error) throw error;
  return data!.map((h) => ({ ...h, new_cost: Number(h.new_cost) }));
}

/** An employee with a role and permission overrides (granted true / revoked false). */
export async function employeeWith(t: Tenant, role: string, overrides: Record<string, boolean> = {}) {
  const e = await addEmployee(t, role);
  if (Object.keys(overrides).length) {
    await call(t.owner, "admin_change_permissions", { p_user_id: e.id, p_role: role, p_overrides: overrides, p_reason: "test setup" });
  }
  return e;
}

export async function setSettings(t: Tenant, values: Record<string, unknown>) {
  const { error } = await t.owner.from("tenant_settings").update(values).eq("tenant_id", t.tenantId);
  if (error) throw error;
}

export function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}
