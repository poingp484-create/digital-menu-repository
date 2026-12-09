import { beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  addEmployee, anonClient, createAuthUser, createProduct, createTenant, mustSell, salePayload, sell, service, signIn, startShift, uniq, type Tenant,
} from "./helpers";

let a: Tenant;
let b: Tenant;
let cashierA: Awaited<ReturnType<typeof addEmployee>>;
let cashierA2: Awaited<ReturnType<typeof addEmployee>>;
let productA: { id: string };
let saleA: { id: string; invoice_number: string };
let saleA2: { id: string };

beforeAll(async () => {
  [a, b] = await Promise.all([createTenant(), createTenant()]);
  cashierA = await addEmployee(a, "cashier");
  cashierA2 = await addEmployee(a, "cashier");
  await startShift(cashierA.client, 0);
  await startShift(cashierA2.client, 0);
  productA = await createProduct(a, { price: "100.00", stock: 50, cost: 60 });
  saleA = (await mustSell(cashierA.client, salePayload([{ product_id: productA.id, quantity: 1 }], [{ method: "cash", amount: "100.00" }]))).document.sale as never;
  saleA2 = (await mustSell(cashierA2.client, salePayload([{ product_id: productA.id, quantity: 1 }], [{ method: "cash", amount: "100.00" }]))).document.sale as never;
});

describe("tenant isolation", () => {
  it("another business sees none of this business's rows", async () => {
    for (const table of ["products", "inventory", "sales", "sale_items", "payments", "users", "business_profiles",
      "audit_logs", "shifts", "expenses", "approval_requests", "alerts", "payment_methods", "product_categories"]) {
      const { data, error } = await b.owner.from(table).select("tenant_id").eq("tenant_id", a.tenantId);
      expect(error, table).toBeNull();
      expect(data, table).toEqual([]);
    }
  });

  it("another business cannot sell this business's product", async () => {
    await startShift(b.owner, 0);
    const { error } = await sell(b.owner, salePayload([{ product_id: productA.id, quantity: 1 }], [{ method: "cash", amount: "100.00" }]));
    expect(error?.message).toBe("UNKNOWN_PRODUCT");
  });

  it("another business cannot read this business's invoice document", async () => {
    const { error } = await b.owner.rpc("sale_document", { p_sale_id: saleA.id });
    expect(error?.message).toBe("NOT_FOUND");
  });

  it("cannot insert a product into another tenant", async () => {
    const { error } = await b.owner.from("products").insert({ tenant_id: a.tenantId, sku: "HACK1", name: "x", selling_price: 1 });
    expect(error).not.toBeNull();
  });

  it("anonymous users get nothing", async () => {
    const anon = anonClient();
    const { data } = await anon.from("products").select("id");
    expect(data ?? []).toEqual([]);
    const { error } = await anon.rpc("pos_create_sale", { p_payload: {} });
    expect(error).not.toBeNull();
  });
});

describe("employee permissions", () => {
  it("cashier sees only their own sales", async () => {
    const { data } = await cashierA.client.from("sales").select("id");
    const ids = data!.map((r) => r.id);
    expect(ids).toContain(saleA.id);
    expect(ids).not.toContain(saleA2.id);
    const { error } = await cashierA.client.rpc("sale_document", { p_sale_id: saleA2.id });
    expect(error?.message).toBe("NOT_FOUND");
  });

  it("cashier cannot see purchase costs", async () => {
    const { data } = await cashierA.client.from("product_costs").select("*");
    expect(data).toEqual([]);
    const { data: owner } = await a.owner.from("product_costs").select("average_cost").eq("product_id", productA.id).single();
    expect(Number(owner!.average_cost)).toBe(60);
    const { error } = await cashierA.client.from("inventory_movements").select("unit_cost");
    expect(error).not.toBeNull(); // column not granted at all
  });

  it("cashier cannot read business financials or reports", async () => {
    const now = new Date();
    const { error } = await cashierA.client.rpc("report_summary", { p_from: new Date(now.getTime() - 86400000).toISOString(), p_to: now.toISOString() });
    expect(error?.message).toBe("PERMISSION_DENIED");
  });

  it("cashier cannot see other employees' records, audit log or settings changes", async () => {
    const { data: users } = await cashierA.client.from("users").select("id");
    expect(users!.map((u) => u.id)).toEqual([cashierA.id]);
    const { data: audit } = await cashierA.client.from("audit_logs").select("id");
    expect(audit).toEqual([]);
    const { data: upd } = await cashierA.client.from("business_profiles").update({ display_name: "hacked" }).eq("tenant_id", a.tenantId).select();
    expect(upd ?? []).toEqual([]);
    const { data: bp } = await a.owner.from("business_profiles").select("display_name").single();
    expect(bp!.display_name).not.toBe("hacked");
  });

  it("nobody can write stock, sales or ledgers directly — not even the owner", async () => {
    const attempts = [
      a.owner.from("inventory").update({ qty_on_hand: 9999 }).eq("product_id", productA.id),
      a.owner.from("inventory_movements").insert({ tenant_id: a.tenantId, location_id: a.locationId, product_id: productA.id, movement_type: "adjustment_increase", quantity: 5, previous_qty: 0, resulting_qty: 5 }),
      a.owner.from("sales").update({ grand_total: 1 }).eq("id", saleA.id),
      a.owner.from("sales").delete().eq("id", saleA.id),
      a.owner.from("payments").delete().eq("sale_id", saleA.id),
      a.owner.from("audit_logs").delete().eq("tenant_id", a.tenantId),
      a.owner.from("audit_logs").insert({ tenant_id: a.tenantId, action: "fake", entity_type: "x" }),
    ];
    for (const res of await Promise.all(attempts)) {
      expect(res.error).not.toBeNull();
    }
    const { data } = await a.owner.from("inventory").select("qty_on_hand").eq("product_id", productA.id).single();
    expect(Number(data!.qty_on_hand)).toBe(48);
  });

  it("internal stock primitive is not callable by clients", async () => {
    const { error } = await a.owner.rpc("apply_stock_movement", {
      p_tenant_id: a.tenantId, p_location_id: a.locationId, p_product_id: productA.id,
      p_type: "adjustment_increase", p_bucket: "on_hand", p_quantity: 100,
    });
    expect(error).not.toBeNull();
  });

  it("even the service role cannot rewrite completed sales or the ledger", async () => {
    const { error: e1 } = await service.from("sales").update({ grand_total: 1 }).eq("id", saleA.id);
    expect(e1?.message).toBe("IMMUTABLE_FINANCIAL_RECORD");
    const { error: e2 } = await service.from("inventory_movements").delete().eq("sale_id", saleA.id);
    expect(e2?.message).toBe("APPEND_ONLY");
    const { error: e3 } = await service.from("audit_logs").update({ action: "x" }).eq("tenant_id", a.tenantId);
    expect(e3?.message).toBe("APPEND_ONLY");
  });

  it("password reset authorisation: only managers, never self/owner, admins only by the owner, and audited", async () => {
    const { error: byCashier } = await cashierA.client.rpc("admin_authorize_password_reset", { p_user_id: cashierA2.id });
    expect(byCashier?.message).toBe("PERMISSION_DENIED");
    const { error: self } = await a.owner.rpc("admin_authorize_password_reset", { p_user_id: a.ownerId });
    expect(self?.message).toBe("SELF_CHANGE_FORBIDDEN");
    const admin = await addEmployee(a, "admin");
    const { error: owner } = await admin.client.rpc("admin_authorize_password_reset", { p_user_id: a.ownerId });
    expect(owner?.message).toBe("OWNER_PROTECTED");
    const admin2 = await addEmployee(a, "admin");
    const { error: peer } = await admin.client.rpc("admin_authorize_password_reset", { p_user_id: admin2.id });
    expect(peer?.message).toBe("OWNER_ONLY");
    const { error: other } = await b.owner.rpc("admin_authorize_password_reset", { p_user_id: cashierA.id });
    expect(other?.message).toBe("NOT_FOUND");
    const { data: email, error } = await admin.client.rpc("admin_authorize_password_reset", { p_user_id: cashierA.id });
    expect(error).toBeNull();
    expect(email).toBe(cashierA.email);
    const { data: log } = await a.owner.from("audit_logs").select("actor_id").eq("action", "employee.password_reset").eq("entity_id", cashierA.id);
    expect(log!.map((l) => l.actor_id)).toContain(admin.id);
  });

  it("temporary passwords: employees must change them; only the user's own change clears the flag", async () => {
    const flag = async (id: string) => (await a.owner.from("users").select("must_change_password").eq("id", id).single()).data!.must_change_password;
    const emp = await addEmployee(a, "cashier");
    expect(await flag(emp.id)).toBe(true);
    expect(await flag(a.ownerId)).toBe(false);
    // Nobody can clear it by writing the row directly.
    const { error: direct } = await emp.client.from("users").update({ must_change_password: false } as never).eq("id", emp.id);
    expect(direct).not.toBeNull();
    expect(await flag(emp.id)).toBe(true);
    const { error } = await emp.client.rpc("record_own_password_change");
    expect(error).toBeNull();
    expect(await flag(emp.id)).toBe(false);
    const { data: log } = await a.owner.from("audit_logs").select("actor_id").eq("action", "auth.password_change").eq("entity_id", emp.id);
    expect(log).toHaveLength(1);
    // An administrator's reset sets it again.
    await a.owner.rpc("admin_authorize_password_reset", { p_user_id: emp.id });
    expect(await flag(emp.id)).toBe(true);
  });

  it("cashier cannot manage products, employees or approvals", async () => {
    const { error: e1 } = await cashierA.client.from("products").insert({ tenant_id: a.tenantId, sku: "X1", name: "x", selling_price: 1 });
    expect(e1).not.toBeNull();
    const { error: e2 } = await cashierA.client.rpc("admin_register_employee", {
      p_user_id: randomUUID(), p_full_name: "x", p_email: "x@x.test", p_employee_code: "X", p_role: "cashier",
    });
    expect(e2?.message).toBe("PERMISSION_DENIED");
    const { error: e3 } = await cashierA.client.rpc("approval_decide", { p_request_id: randomUUID(), p_approve: true });
    expect(e3?.message).toBe("PERMISSION_DENIED");
  });

  it("my_permissions reflects the role and per-user overrides", async () => {
    const { data: before } = await cashierA.client.rpc("my_permissions");
    expect(before).toContain("sales.create");
    expect(before).not.toContain("sales.view_all");
    const { data, error } = await a.owner.rpc("admin_change_permissions", {
      p_user_id: cashierA.id, p_role: null, p_overrides: { "sales.view_all": true, "expenses.create": false }, p_reason: "test",
    });
    expect(error).toBeNull();
    expect((data as { status: string }).status).toBe("executed");
    const { data: after } = await cashierA.client.rpc("my_permissions");
    expect(after).toContain("sales.view_all");
    expect(after).not.toContain("expenses.create");
    await a.owner.rpc("admin_change_permissions", {
      p_user_id: cashierA.id, p_role: null, p_overrides: { "sales.view_all": null, "expenses.create": null }, p_reason: "revert",
    });
  });

  it("an admin's permission change waits for the owner's approval", async () => {
    const admin = await addEmployee(a, "admin");
    const { data } = await admin.client.rpc("admin_change_permissions", {
      p_user_id: cashierA2.id, p_role: "supervisor", p_overrides: {}, p_reason: "promotion",
    });
    const res = data as { status: string; approval_request: { id: string } };
    expect(res.status).toBe("pending_approval");
    const { error: selfApprove } = await admin.client.rpc("approval_decide", { p_request_id: res.approval_request.id, p_approve: true });
    expect(selfApprove?.message).toBe("SELF_APPROVAL_FORBIDDEN");
    const { error } = await a.owner.rpc("approval_decide", { p_request_id: res.approval_request.id, p_approve: true });
    expect(error).toBeNull();
    const { data: u } = await a.owner.from("users").select("role").eq("id", cashierA2.id).single();
    expect(u!.role).toBe("supervisor");
  });

  it("suspended users lose all access immediately", async () => {
    const temp = await addEmployee(a, "cashier");
    const { error } = await a.owner.rpc("admin_set_employee_status", { p_user_id: temp.id, p_status: "suspended", p_reason: "test" });
    expect(error).toBeNull();
    const { data } = await temp.client.from("products").select("id");
    expect(data).toEqual([]);
    const { error: e2 } = await temp.client.rpc("shift_start", { p_opening_cash: 0 });
    expect(e2?.message).toBe("NOT_AUTHENTICATED");
    const { error: e3 } = await a.owner.rpc("admin_set_employee_status", { p_user_id: a.ownerId, p_status: "suspended", p_reason: "test" });
    expect(e3?.message).toBe("SELF_CHANGE_FORBIDDEN");
  });

  it("only one open shift per employee", async () => {
    const { error } = await cashierA.client.rpc("shift_start", { p_opening_cash: 0 });
    expect(error?.message).toBe("SHIFT_ALREADY_OPEN");
  });

  it("every sale is in the audit log", async () => {
    const { data } = await a.owner.from("audit_logs").select("action, entity_id").eq("entity_id", saleA.id);
    expect(data!.map((r) => r.action)).toContain("sale.create");
  });
});

describe("auth password policy (supabase/config.toml)", () => {
  it("Auth itself rejects passwords shorter than 10 characters or without a digit", async () => {
    const email = `${uniq("pw")}@example.test`;
    await createAuthUser(email);
    const c = await signIn(email);
    for (const weak of ["Short1", "onlyletterslong"]) {
      const { error } = await c.auth.updateUser({ password: weak });
      expect(error?.code).toBe("weak_password");
    }
    const { error } = await c.auth.updateUser({ password: "Stronger-pass-2026" });
    expect(error).toBeNull();
  });
});
