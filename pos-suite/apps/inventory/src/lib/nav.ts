import type { PermissionSet } from "@pos-suite/shared";

export type NavIcon =
  | "overview" | "products" | "categories" | "inventory" | "movements" | "purchases" | "suppliers" | "receiving"
  | "counting" | "damaged" | "lowstock" | "alerts" | "analytics" | "valuation" | "reports" | "approvals" | "employees"
  | "activity" | "settings" | "profile";

export interface NavItem {
  href: string;
  label: string;
  icon: NavIcon;
  visible: (p: PermissionSet) => boolean;
}

/**
 * Navigation follows the specification (Overview … Settings). Each item is shown only
 * when the user holds a permission that the page needs; pages and the database check again.
 */
export function navItems(p: PermissionSet): NavItem[] {
  void p;
  const all: NavItem[] = [
    { href: "/", label: "Overview", icon: "overview", visible: (x) => x.has("inventory.view") },
    { href: "/products", label: "Products", icon: "products", visible: (x) => x.any("products.manage", "products.view") },
    { href: "/categories", label: "Categories", icon: "categories", visible: (x) => x.has("products.manage") },
    { href: "/inventory", label: "Inventory", icon: "inventory", visible: (x) => x.has("inventory.view") },
    { href: "/movements", label: "Stock Movements", icon: "movements", visible: (x) => x.has("inventory.view_movements") },
    { href: "/purchases", label: "Purchases", icon: "purchases", visible: (x) => x.has("purchases.manage") },
    { href: "/suppliers", label: "Suppliers", icon: "suppliers", visible: (x) => x.any("suppliers.manage", "purchases.manage") },
    { href: "/receiving", label: "Goods Receiving", icon: "receiving", visible: (x) => x.has("inventory.receive") },
    { href: "/counts", label: "Stock Counting", icon: "counting", visible: (x) => x.has("inventory.count") },
    { href: "/damaged", label: "Damaged Goods", icon: "damaged", visible: (x) => x.any("inventory.damage_report", "inventory.view_movements") },
    { href: "/low-stock", label: "Low Stock", icon: "lowstock", visible: (x) => x.has("inventory.view") },
    { href: "/alerts", label: "Alerts", icon: "alerts", visible: (x) => x.has("alerts.view") },
    { href: "/analytics", label: "Product Analytics", icon: "analytics", visible: (x) => x.has("reports.inventory") },
    { href: "/valuation", label: "Inventory Valuation", icon: "valuation", visible: (x) => x.has("inventory.valuation") },
    { href: "/reports", label: "Reports", icon: "reports", visible: (x) => x.any("reports.inventory", "inventory.valuation", "inventory.view_movements") },
    { href: "/approvals", label: "Approvals", icon: "approvals", visible: (x) => x.has("approvals.decide") },
    { href: "/employees", label: "Employees & Permissions", icon: "employees", visible: (x) => x.has("employees.manage") },
    { href: "/activity", label: "Activity Logs", icon: "activity", visible: (x) => x.has("audit.view") },
    { href: "/settings", label: "Settings", icon: "settings", visible: (x) => x.has("settings.manage") },
    { href: "/profile", label: "My Profile", icon: "profile", visible: () => true },
  ];
  return all.filter((i) => i.visible(p));
}

/** Where a user lands after signing in. */
export function homePath(p: PermissionSet): string {
  return navItems(p)[0]?.href ?? "/profile";
}
