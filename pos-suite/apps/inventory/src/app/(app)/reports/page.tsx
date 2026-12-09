import { requirePagePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { PERIOD_REPORTS, REPORTS, reportAllowed, type ReportKind } from "@/lib/reports";
import { PageHeader } from "@/components/ui/page";
import { ReportRunner } from "./report-runner";

export const metadata = { title: "Reports" };

const DESCRIPTIONS: Record<ReportKind, string> = {
  stock: "Current on hand, reserved, sellable, damaged and inspection quantities per product.",
  low_stock: "Products at or below minimum, with reorder suggestions where sales history allows.",
  movements: "Every stock change in the period: type, quantities before and after, reference and person.",
  valuation: "Stock value at weighted average cost, now or at the end of a past day.",
  analytics: "Units sold, returns, days of stock, turnover and reorder flags per product.",
  purchases: "Purchase orders created in the period with ordered, received and rejected units.",
  receipts: "Goods receipts with invoice numbers, values, GST and payment status.",
  suppliers: "Purchases, payments, return credit and amount outstanding per supplier.",
  damaged: "Damaged, expired and lost goods reports with status and people involved.",
  adjustments: "Stock adjustment requests with reasons, before/after and status.",
  counts: "Counted products with system quantity at count time and differences.",
  products: "The product catalogue with prices, GST and stock settings.",
};
const USES_CATEGORY: ReportKind[] = ["stock", "low_stock", "analytics", "products"];

export default async function ReportsPage() {
  const s = await requirePagePermission("reports.inventory", "inventory.valuation", "inventory.view_movements");
  const supabase = await supabaseServer();
  const { data: cats } = await supabase.from("product_categories").select("id, name").eq("active", true).order("name");
  const kinds = (Object.keys(REPORTS) as ReportKind[]).filter((k) => reportAllowed(s, k));
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  return (
    <div>
      <PageHeader title="Reports" description="Download any report as PDF, Excel or CSV. Figures come straight from the database; cost columns appear only if your role may see costs." />
      <ReportRunner today={today} categories={cats ?? []}
        reports={kinds.map((k) => ({ kind: k, title: REPORTS[k], description: DESCRIPTIONS[k], period: PERIOD_REPORTS.includes(k), category: USES_CATEGORY.includes(k), asOf: k === "valuation" }))} />
    </div>
  );
}
