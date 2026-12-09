import {
  LayoutDashboard, ScanLine, ReceiptText, Package, Boxes, Users, Clock, Wallet, Banknote, Scale, BarChart3,
  CheckSquare, History, Bell, Settings, UserCircle, Timer,
} from "lucide-react";
import type { NavIcon } from "@/lib/nav";

export const NAV_ICONS: Record<NavIcon, React.ComponentType<{ className?: string }>> = {
  overview: LayoutDashboard, billing: ScanLine, transactions: ReceiptText, products: Package, inventory: Boxes,
  employees: Users, shifts: Clock, expenses: Wallet, cash: Banknote, reconciliation: Scale, reports: BarChart3,
  approvals: CheckSquare, activity: History, alerts: Bell, settings: Settings, profile: UserCircle, myshift: Timer,
};
