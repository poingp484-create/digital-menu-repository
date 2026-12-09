import {
  AlertTriangle, BarChart3, Bell, Boxes, CheckSquare, ClipboardList, FileText, FolderTree, History, LayoutDashboard, Package,
  PackageCheck, PackageX, Settings, ShoppingCart, Truck, UserCircle, Users, Wallet, ArrowLeftRight,
} from "lucide-react";
import type { NavIcon } from "@/lib/nav";

export const NAV_ICONS: Record<NavIcon, typeof Package> = {
  overview: LayoutDashboard, products: Package, categories: FolderTree, inventory: Boxes, movements: ArrowLeftRight,
  purchases: ShoppingCart, suppliers: Truck, receiving: PackageCheck, counting: ClipboardList, damaged: PackageX,
  lowstock: AlertTriangle, alerts: Bell, analytics: BarChart3, valuation: Wallet, reports: FileText, approvals: CheckSquare,
  employees: Users, activity: History, settings: Settings, profile: UserCircle,
};
