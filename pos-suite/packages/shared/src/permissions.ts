/** Permission keys — must match public.permissions in the database. */
export const PERMISSIONS = [
  "sales.create", "sales.view_own", "sales.view_all", "sales.export", "sales.discount_override",
  "sales.cancel_request", "refunds.request", "approvals.decide", "dashboard.view_financials",
  "reports.financial", "reports.inventory", "products.view", "products.manage", "products.view_cost",
  "inventory.view", "inventory.view_movements", "inventory.receive", "inventory.adjust_request",
  "inventory.count", "inventory.damage_report", "inventory.valuation", "purchases.manage",
  "suppliers.manage", "shifts.own", "shifts.view_all", "cash.manage", "expenses.create",
  "expenses.manage", "employees.manage", "audit.view", "alerts.view", "settings.manage",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const ROLES = [
  "owner", "admin", "manager", "supervisor", "accountant", "cashier", "inventory_manager", "stock_operator",
] as const;
export type AppRole = (typeof ROLES)[number];

export const ROLE_LABELS: Record<AppRole, string> = {
  owner: "Owner",
  admin: "Administrator",
  manager: "Manager",
  supervisor: "Supervisor",
  accountant: "Accountant",
  cashier: "Cashier",
  inventory_manager: "Inventory manager",
  stock_operator: "Stock operator",
};

export class PermissionSet {
  private readonly set: Set<string>;
  constructor(perms: readonly string[]) {
    this.set = new Set(perms);
  }
  has(p: Permission): boolean {
    return this.set.has(p);
  }
  any(...ps: Permission[]): boolean {
    return ps.some((p) => this.set.has(p));
  }
  all(...ps: Permission[]): boolean {
    return ps.every((p) => this.set.has(p));
  }
  toArray(): string[] {
    return [...this.set];
  }
}
