import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@pos-suite/shared";

/** Shapes returned by the report_* database functions (numbers arrive as JSON numbers). */
export interface ReportSummary {
  from: string; to: string;
  gross_sales: number; transaction_count: number; average_bill: number;
  discounts: number; tax_collected: number; taxable_sales: number;
  cancellations: number; cancellation_count: number; refunds: number; refund_count: number;
  net_sales: number; net_taxable: number; expenses: number;
  payments: { method: string; kind: string; amount: number; count: number }[];
  refunds_by_method: { kind: string; amount: number }[];
  cost_coverage: { sale_lines: number; lines_with_cost: number };
  // Present only with products.view_cost or dashboard.view_financials:
  cogs?: number; gross_profit?: number; net_profit?: number;
}
export interface TimePoint { bucket: string; gross_sales: number; bills: number; reversals: number; net_sales: number; expenses: number }
export interface EmployeeRow { user_id: string; full_name: string; employee_code: string | null; bills: number; gross_sales: number; average_bill: number; discounts: number; cancelled_bills: number }
export interface ProductRow { product_id: string; sku: string; name: string; category: string | null; net_quantity: number; quantity_sold: number; quantity_refunded: number; revenue: number; taxable: number }
export interface ExpenseRow { category: string; amount: number; count: number }
export interface OperationalStatus {
  low_stock: number; out_of_stock: number; open_alerts: number; pending_approvals: number; open_shifts: number;
  open_sync_rejections: number; inventory_retail_value: number; inventory_cost_value?: number; products_without_cost?: number;
}
export interface GstRateRow {
  rate: number;
  outward_taxable: number; outward_cgst: number; outward_sgst: number; outward_igst: number;
  credit_taxable: number; credit_cgst: number; credit_sgst: number; credit_igst: number;
  net_taxable: number; net_cgst: number; net_sgst: number; net_igst: number;
}
export interface GstReport {
  by_rate: GstRateRow[];
  hsn: { hsn: string; description: string; unit: string; quantity: number; taxable: number; cgst: number; sgst: number; igst: number; total_tax: number }[];
  b2b: { invoice_number: string; sold_at: string; customer_name: string; customer_gstin: string; place_of_supply: string; is_inter_state: boolean; taxable: number; cgst: number; sgst: number; igst: number; invoice_value: number; status: string }[];
  documents: { invoices: number; bills_of_supply: number; first_invoice: string | null; last_invoice: string | null; credit_notes: number };
  totals: { outward_taxable: number; outward_tax: number; credit_taxable: number; credit_tax: number; net_taxable: number; net_cgst: number; net_sgst: number; net_igst: number };
}

export type Bucket = "day" | "week" | "month";

/** Day buckets up to two months, weeks up to a year, months beyond. */
export function bucketFor(from: Date, to: Date): Bucket {
  const days = (to.getTime() - from.getTime()) / 86_400_000;
  if (days <= 62) return "day";
  if (days <= 366) return "week";
  return "month";
}

type Client = SupabaseClient<Database>;
const range = (from: Date, to: Date) => ({ p_from: from.toISOString(), p_to: to.toISOString() });

async function call<T>(p: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(error.message);
  return data as T;
}

export const reports = {
  summary: (c: Client, from: Date, to: Date) => call<ReportSummary>(c.rpc("report_summary", range(from, to))),
  timeseries: (c: Client, from: Date, to: Date, bucket: Bucket) =>
    call<TimePoint[]>(c.rpc("report_timeseries", { ...range(from, to), p_bucket: bucket })),
  employees: (c: Client, from: Date, to: Date) => call<EmployeeRow[]>(c.rpc("report_employee_performance", range(from, to))),
  products: (c: Client, from: Date, to: Date, limit = 50) =>
    call<ProductRow[]>(c.rpc("report_product_performance", { ...range(from, to), p_limit: limit })),
  expenses: (c: Client, from: Date, to: Date) => call<ExpenseRow[]>(c.rpc("report_expense_breakdown", range(from, to))),
  operational: (c: Client) => call<OperationalStatus>(c.rpc("report_operational_status")),
  gst: (c: Client, from: Date, to: Date) => call<GstReport>(c.rpc("report_gst", range(from, to))),
  /** Payment method code → display name (reports return codes). */
  methodNames: async (c: Client) => {
    const { data, error } = await c.from("payment_methods").select("code, name");
    if (error) throw new Error(error.message);
    return Object.fromEntries((data ?? []).map((m) => [m.code, m.name])) as Record<string, string>;
  },
};

/** Percentage change, or null when there is no base to compare with. */
export function change(current: number, previous: number): number | null {
  if (!previous) return null;
  return ((current - previous) / Math.abs(previous)) * 100;
}

export const PAYMENT_KIND_LABEL: Record<string, string> = { cash: "Cash", upi: "UPI", card: "Card", other: "Other" };
