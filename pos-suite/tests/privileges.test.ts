import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

/**
 * Guards the database's public surface. If a migration accidentally exposes a
 * function or table to clients, this test fails and names it.
 */
const db = new pg.Client({
  connectionString: process.env.SUPABASE_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres",
});
beforeAll(() => db.connect());
afterAll(() => db.end());

export const CLIENT_RPC_ALLOWLIST = [
  "admin_authorize_password_reset", "admin_change_permissions", "admin_register_employee", "admin_set_employee_status", "admin_update_employee",
  "alert_resolve", "approval_cancel", "approval_decide", "calc_bill", "can_view_sale", "cash_record_movement",
  "current_app_role", "current_tenant_id", "discount_request", "expense_create", "expense_update", "expense_void",
  "fiscal_year_code", "has_permission", "inventory_set_opening_stock", "log_login_success", "my_permissions", "my_recent_logins",
  "owner_set_role_permission", "pos_create_sale", "pos_record_offline_rejection", "pos_resolve_offline_rejection",
  "product_set_cost", "record_own_password_change", "refund_preview", "refund_request", "report_employee_performance", "report_expense_breakdown",
  "report_gst", "report_operational_status", "report_product_performance", "report_summary", "report_timeseries",
  "require_permission", "sale_cancel", "sale_document", "shift_close", "shift_start", "shift_summary", "update_my_profile",
];

const PROTECTED_TABLES = [
  "inventory", "inventory_movements", "sales", "sale_items", "payments", "refunds", "refund_items", "cancellations",
  "audit_logs", "shifts", "cash_movements", "cash_reconciliations", "expenses", "expense_revisions",
  "approval_requests", "approval_actions", "document_sequences", "product_costs", "users", "role_permissions",
  "user_permission_overrides", "alerts", "offline_sync_rejections", "tenants",
];

async function names(sql: string, params: unknown[] = []): Promise<string[]> {
  const r = await db.query(sql, params);
  return r.rows.map((x) => x.name as string);
}

describe("database privilege surface", () => {
  it("authenticated users can execute only the documented RPC functions", async () => {
    const fns = await names(
      `select distinct p.proname as name from pg_proc p
       where p.pronamespace = 'public'::regnamespace and has_function_privilege('authenticated', p.oid, 'execute')
       order by 1`,
    );
    expect(fns.filter((f) => !CLIENT_RPC_ALLOWLIST.includes(f))).toEqual([]);
  });

  it("anonymous users can execute no function and touch no table", async () => {
    expect(
      await names(`select p.proname as name from pg_proc p
        where p.pronamespace = 'public'::regnamespace and has_function_privilege('anon', p.oid, 'execute')`),
    ).toEqual([]);
    expect(
      await names(`select c.relname as name from pg_class c
        where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm')
          and (has_table_privilege('anon', c.oid, 'select') or has_table_privilege('anon', c.oid, 'insert')
            or has_table_privilege('anon', c.oid, 'update') or has_table_privilege('anon', c.oid, 'delete'))`),
    ).toEqual([]);
  });

  it("every public table has row level security enabled", async () => {
    expect(
      await names(`select c.relname as name from pg_class c
        where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and not c.relrowsecurity`),
    ).toEqual([]);
  });

  it("protected tables accept no direct writes from clients", async () => {
    const writable = await names(
      `select c.relname as name from pg_class c
       where c.relnamespace = 'public'::regnamespace and c.relname = any($1::text[])
         and (has_table_privilege('authenticated', c.oid, 'insert') or has_table_privilege('authenticated', c.oid, 'delete')
           or has_any_column_privilege('authenticated', c.oid, 'update'))`,
      [PROTECTED_TABLES],
    );
    expect(writable).toEqual([]);
  });

  it("no client can delete rows from any table", async () => {
    expect(
      await names(`select c.relname as name from pg_class c
        where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and has_table_privilege('authenticated', c.oid, 'delete')`),
    ).toEqual([]);
  });

  it("every SECURITY DEFINER function pins its search_path", async () => {
    expect(
      await names(`select p.proname as name from pg_proc p
        where p.pronamespace = 'public'::regnamespace and p.prosecdef
          and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')`),
    ).toEqual([]);
  });
});
