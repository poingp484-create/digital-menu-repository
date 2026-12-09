import type { PermissionSet } from "@pos-suite/shared";

export type NavIcon =
  | "overview" | "billing" | "transactions" | "products" | "inventory" | "employees" | "shifts" | "expenses"
  | "cash" | "reconciliation" | "reports" | "approvals" | "activity" | "alerts" | "settings" | "profile" | "myshift";

export interface NavItem {
  href: string;
  label: string;
  icon: NavIcon;
  visible: (p: PermissionSet) => boolean;
}

/**
 * Navigation follows the specification:
 *  Administrator: Overview, Billing, Transactions, Products, Inventory Overview, Employees, Shifts,
 *    Expenses, Cash Management, Reconciliation, Reports, Approvals, Activity Logs, Alerts, Settings.
 *  Employee: Billing, My Transactions, My Shift, Permitted Expenses, My Profile.
 * Items are shown only when the user holds the permission; pages and the database check again.
 */
export function navItems(p: PermissionSet): NavItem[] {
  const all: NavItem[] = [
    { href: "/", label: "Overview", icon: "overview", visible: (x) => x.has("dashboard.view_financials") },
    { href: "/billing", label: "Billing", icon: "billing", visible: (x) => x.has("sales.create") },
    { href: "/transactions", label: p.has("sales.view_all") ? "Transactions" : "My Transactions", icon: "transactions", visible: (x) => x.any("sales.view_all", "sales.view_own") },
    { href: "/my-shift", label: "My Shift", icon: "myshift", visible: (x) => x.has("shifts.own") },
    { href: "/products", label: "Products", icon: "products", visible: (x) => x.has("products.manage") },
    { href: "/inventory", label: "Inventory Overview", icon: "inventory", visible: (x) => x.has("inventory.view") && x.any("products.manage", "reports.inventory", "inventory.view_movements") },
    { href: "/employees", label: "Employees", icon: "employees", visible: (x) => x.has("employees.manage") },
    { href: "/shifts", label: "Shifts", icon: "shifts", visible: (x) => x.has("shifts.view_all") },
    { href: "/expenses", label: p.has("expenses.manage") ? "Expenses" : "My Expenses", icon: "expenses", visible: (x) => x.any("expenses.manage", "expenses.create") },
    { href: "/cash", label: "Cash Management", icon: "cash", visible: (x) => x.has("cash.manage") },
    { href: "/reconciliation", label: "Reconciliation", icon: "reconciliation", visible: (x) => x.has("shifts.view_all") },
    { href: "/reports", label: "Reports", icon: "reports", visible: (x) => x.has("reports.financial") },
    { href: "/approvals", label: "Approvals", icon: "approvals", visible: (x) => x.has("approvals.decide") },
    { href: "/activity", label: "Activity Logs", icon: "activity", visible: (x) => x.has("audit.view") },
    { href: "/alerts", label: "Alerts", icon: "alerts", visible: (x) => x.has("alerts.view") },
    { href: "/settings", label: "Settings", icon: "settings", visible: (x) => x.any("settings.manage", "employees.manage") },
    { href: "/profile", label: "My Profile", icon: "profile", visible: () => true },
  ];
  return all.filter((i) => i.visible(p));
}

/** Where a user lands after signing in. */
export function homePath(p: PermissionSet): string {
  if (p.has("dashboard.view_financials")) return "/";
  if (p.has("sales.create")) return "/billing";
  if (p.any("sales.view_all", "sales.view_own")) return "/transactions";
  return "/profile";
}
