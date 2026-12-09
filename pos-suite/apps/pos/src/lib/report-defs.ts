import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { formatDateTime, toFixed2, ymdString, type Database } from "@pos-suite/shared";
import { bucketFor, PAYMENT_KIND_LABEL, reports } from "./reports";

/**
 * Every report is a list of titled tables. The Reports page, CSV, Excel and PDF all render
 * the same sections, so the figures in each format always agree.
 */
export type CellKind = "text" | "money" | "qty" | "int" | "pct";
export interface RCol<T> {
  header: string; value: (row: T) => string | number | null | undefined; kind?: CellKind; width?: number;
  /** The row says how to format this cell (key-figure tables mix money, counts and text). */
  rowKind?: boolean;
}
export interface Section<T = unknown> { key: string; title: string; note?: string; cols: RCol<T>[]; rows: T[] }
export interface Report { tab: ReportTab; title: string; sections: Section[] }

export const REPORT_TABS = {
  summary: "Summary",
  sales: "Sales trend",
  products: "Products",
  employees: "Employees",
  expenses: "Expenses",
  gst: "GST",
} as const;
export type ReportTab = keyof typeof REPORT_TABS;
export const isReportTab = (v: unknown): v is ReportTab => typeof v === "string" && v in REPORT_TABS;

const section = <T,>(s: Section<T>) => s as unknown as Section;
const n = (v: unknown) => Number(v ?? 0);

/** Text shown on screen and in PDF for one cell. CSV/XLSX use the raw value. */
export function displayCell(kind: CellKind | undefined, v: string | number | null | undefined): string {
  if (v === null || v === undefined || v === "") return "";
  switch (kind) {
    case "money": return Number(v).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    case "qty": return Number(v).toLocaleString("en-IN", { maximumFractionDigits: 3 });
    case "int": return Number(v).toLocaleString("en-IN");
    case "pct": return `${Number(v).toFixed(1)}%`;
    default: return String(v);
  }
}

type KV = { label: string; value: number | string; kind?: CellKind };
const kvCols: RCol<KV>[] = [
  { header: "Measure", value: (r) => r.label, width: 34 },
  { header: "Value", value: (r) => r.value, width: 18, rowKind: true },
];

export async function buildReport(c: SupabaseClient<Database>, tab: ReportTab, from: Date, to: Date): Promise<Report> {
  const title = REPORT_TABS[tab];
  switch (tab) {
    case "summary": {
      const [m, names] = await Promise.all([reports.summary(c, from, to), reports.methodNames(c)]);
      const rows: KV[] = [
        { label: "Gross sales", value: m.gross_sales },
        { label: "Bills", value: m.transaction_count, kind: "int" },
        { label: "Average bill", value: m.average_bill },
        { label: "Discounts given", value: m.discounts },
        { label: "Taxable sales", value: m.taxable_sales },
        { label: "GST collected", value: m.tax_collected },
        { label: `Refunds (${m.refund_count})`, value: m.refunds },
        { label: `Cancellations (${m.cancellation_count})`, value: m.cancellations },
        { label: "Net sales", value: m.net_sales },
        { label: "Net taxable sales", value: m.net_taxable },
        { label: "Expenses", value: m.expenses },
      ];
      if (m.net_profit !== undefined) {
        rows.push(
          { label: "Cost of goods sold", value: m.cogs ?? 0 },
          { label: "Gross profit (net taxable - cost)", value: m.gross_profit ?? 0 },
          { label: "Net profit (gross profit - expenses)", value: m.net_profit },
        );
      }
      const missing = m.cost_coverage.sale_lines - m.cost_coverage.lines_with_cost;
      const total = m.payments.reduce((a, p) => a + n(p.amount), 0);
      type Pay = (typeof m.payments)[number];
      type Back = (typeof m.refunds_by_method)[number];
      return {
        tab, title, sections: [
          section<KV>({
            key: "figures", title: "Key figures", rows,
            cols: kvCols,
            note: m.net_profit !== undefined && missing > 0 ? `${missing} of ${m.cost_coverage.sale_lines} items sold had no cost price; profit is overstated by their cost.` : undefined,
          }),
          section<Pay>({
            key: "payments", title: "Payments received", rows: m.payments,
            cols: [
              { header: "Method", value: (r) => names[r.method] ?? r.method },
              { header: "Type", value: (r) => PAYMENT_KIND_LABEL[r.kind] ?? r.kind },
              { header: "Payments", value: (r) => r.count, kind: "int" },
              { header: "Amount", value: (r) => r.amount, kind: "money" },
              { header: "Share", value: (r) => (total ? (n(r.amount) / total) * 100 : 0), kind: "pct" },
            ],
          }),
          section<Back>({
            key: "paid_back", title: "Refunds paid back", rows: m.refunds_by_method,
            cols: [
              { header: "Type", value: (r) => PAYMENT_KIND_LABEL[r.kind] ?? r.kind },
              { header: "Amount", value: (r) => r.amount, kind: "money" },
            ],
          }),
        ],
      };
    }
    case "sales": {
      const bucket = bucketFor(from, to);
      const rows = await reports.timeseries(c, from, to, bucket);
      return {
        tab, title, sections: [section({
          key: "trend", title: `Sales by ${bucket}`, rows,
          note: bucket === "week" ? "Weeks start on Monday." : undefined,
          cols: [
            { header: bucket === "day" ? "Date" : bucket === "week" ? "Week starting" : "Month", value: (r) => r.bucket, width: 14 },
            { header: "Bills", value: (r) => r.bills, kind: "int" },
            { header: "Gross sales", value: (r) => r.gross_sales, kind: "money" },
            { header: "Refunds & cancellations", value: (r) => r.reversals, kind: "money", width: 22 },
            { header: "Net sales", value: (r) => r.net_sales, kind: "money" },
            { header: "Expenses", value: (r) => r.expenses, kind: "money" },
          ],
        })],
      };
    }
    case "products": {
      const rows = await reports.products(c, from, to, 500);
      return {
        tab, title, sections: [section({
          key: "products", title: "Product sales", rows,
          note: "Cancelled bills are excluded; refunded quantities are shown separately. Up to 500 products by revenue.",
          cols: [
            { header: "SKU", value: (r) => r.sku, width: 14 },
            { header: "Product", value: (r) => r.name, width: 30 },
            { header: "Category", value: (r) => r.category ?? "" },
            { header: "Qty sold", value: (r) => r.quantity_sold, kind: "qty" },
            { header: "Qty refunded", value: (r) => r.quantity_refunded, kind: "qty" },
            { header: "Net qty", value: (r) => r.net_quantity, kind: "qty" },
            { header: "Taxable value", value: (r) => r.taxable, kind: "money" },
            { header: "Revenue (incl. GST)", value: (r) => r.revenue, kind: "money", width: 18 },
          ],
        })],
      };
    }
    case "employees": {
      const rows = await reports.employees(c, from, to);
      return {
        tab, title, sections: [section({
          key: "employees", title: "Sales by employee", rows,
          note: "Counts every bill the employee rang up, including bills cancelled later.",
          cols: [
            { header: "Employee", value: (r) => r.full_name, width: 24 },
            { header: "Code", value: (r) => r.employee_code ?? "" },
            { header: "Bills", value: (r) => r.bills, kind: "int" },
            { header: "Sales", value: (r) => r.gross_sales, kind: "money" },
            { header: "Average bill", value: (r) => r.average_bill, kind: "money" },
            { header: "Discounts", value: (r) => r.discounts, kind: "money" },
            { header: "Cancelled bills", value: (r) => r.cancelled_bills, kind: "int" },
          ],
        })],
      };
    }
    case "expenses": {
      const [byCat, list] = await Promise.all([
        reports.expenses(c, from, to),
        c.from("expenses").select("expense_date, title, description, amount, payment_method, paid_from_drawer, expense_categories(name)")
          .eq("status", "active")
          .gte("expense_date", ymdString(from)).lte("expense_date", ymdString(new Date(to.getTime() - 1)))
          .order("expense_date").limit(5000),
      ]);
      if (list.error) throw new Error(list.error.message);
      type Ex = { expense_date: string; title: string; amount: number; payment_method: string; paid_from_drawer: boolean; description: string; expense_categories: { name: string } | { name: string }[] | null };
      const cat = (r: Ex) => (Array.isArray(r.expense_categories) ? r.expense_categories[0]?.name : r.expense_categories?.name) ?? "";
      return {
        tab, title, sections: [
          section({
            key: "by_category", title: "Expenses by category", rows: byCat,
            cols: [
              { header: "Category", value: (r) => r.category, width: 24 },
              { header: "Entries", value: (r) => r.count, kind: "int" },
              { header: "Amount", value: (r) => r.amount, kind: "money" },
            ],
          }),
          section<Ex>({
            key: "entries", title: "Expense entries", rows: (list.data ?? []) as unknown as Ex[],
            cols: [
              { header: "Date", value: (r) => r.expense_date, width: 12 },
              { header: "Title", value: (r) => r.title, width: 28 },
              { header: "Category", value: cat },
              { header: "Notes", value: (r) => r.description, width: 24 },
              { header: "Method", value: (r) => r.payment_method },
              { header: "From drawer", value: (r) => (r.paid_from_drawer ? "Yes" : "No") },
              { header: "Amount", value: (r) => r.amount, kind: "money" },
            ],
          }),
        ],
      };
    }
    case "gst": {
      const g = await reports.gst(c, from, to);
      const docs: KV[] = [
        { label: "Tax invoices issued", value: g.documents.invoices, kind: "int" },
        { label: "Bills of supply issued", value: g.documents.bills_of_supply, kind: "int" },
        { label: "First document number", value: g.documents.first_invoice ?? "—", kind: "text" },
        { label: "Last document number", value: g.documents.last_invoice ?? "—", kind: "text" },
        { label: "Credit notes issued", value: g.documents.credit_notes, kind: "int" },
        { label: "Outward taxable value", value: g.totals.outward_taxable },
        { label: "Outward tax", value: g.totals.outward_tax },
        { label: "Credit notes taxable value", value: g.totals.credit_taxable },
        { label: "Credit notes tax", value: g.totals.credit_tax },
        { label: "Net taxable value", value: g.totals.net_taxable },
        { label: "Net CGST", value: g.totals.net_cgst },
        { label: "Net SGST", value: g.totals.net_sgst },
        { label: "Net IGST", value: g.totals.net_igst },
      ];
      type Rate = (typeof g.by_rate)[number];
      type Hsn = (typeof g.hsn)[number];
      type B2b = (typeof g.b2b)[number];
      return {
        tab, title, sections: [
          section<KV>({
            key: "gst_totals", title: "Summary", rows: docs, cols: kvCols,
            note: "A preparation aid for your GST returns. Invoices cancelled later still count as issued; their reversal appears as a credit note in the period it was issued. Have your accountant verify before filing.",
          }),
          section<Rate>({
            key: "by_rate", title: "Tax by rate", rows: g.by_rate,
            cols: [
              { header: "GST rate", value: (r) => `${toFixed2(r.rate)}%` },
              { header: "Outward taxable", value: (r) => r.outward_taxable, kind: "money" },
              { header: "Credit taxable", value: (r) => r.credit_taxable, kind: "money" },
              { header: "Net taxable", value: (r) => r.net_taxable, kind: "money" },
              { header: "Net CGST", value: (r) => r.net_cgst, kind: "money" },
              { header: "Net SGST", value: (r) => r.net_sgst, kind: "money" },
              { header: "Net IGST", value: (r) => r.net_igst, kind: "money" },
            ],
          }),
          section<Hsn>({
            key: "hsn", title: "HSN summary (net of credit notes)", rows: g.hsn,
            cols: [
              { header: "HSN/SAC", value: (r) => r.hsn },
              { header: "Description", value: (r) => r.description, width: 26 },
              { header: "UQC", value: (r) => r.unit },
              { header: "Quantity", value: (r) => r.quantity, kind: "qty" },
              { header: "Taxable value", value: (r) => r.taxable, kind: "money" },
              { header: "CGST", value: (r) => r.cgst, kind: "money" },
              { header: "SGST", value: (r) => r.sgst, kind: "money" },
              { header: "IGST", value: (r) => r.igst, kind: "money" },
            ],
          }),
          section<B2b>({
            key: "b2b", title: "B2B invoices (customer GSTIN)", rows: g.b2b,
            cols: [
              { header: "Invoice", value: (r) => r.invoice_number, width: 16 },
              { header: "Date", value: (r) => formatDateTime(r.sold_at), width: 18 },
              { header: "Customer", value: (r) => r.customer_name },
              { header: "GSTIN", value: (r) => r.customer_gstin, width: 17 },
              { header: "Place of supply", value: (r) => r.place_of_supply },
              { header: "Taxable value", value: (r) => r.taxable, kind: "money" },
              { header: "CGST", value: (r) => r.cgst, kind: "money" },
              { header: "SGST", value: (r) => r.sgst, kind: "money" },
              { header: "IGST", value: (r) => r.igst, kind: "money" },
              { header: "Invoice value", value: (r) => r.invoice_value, kind: "money" },
              { header: "Status", value: (r) => r.status },
            ],
          }),
        ],
      };
    }
  }
}

/** Right-align numbers; a rowKind column is right-aligned throughout so its header lines up. */
export function alignRight(col: RCol<unknown>, kind: CellKind | undefined): boolean {
  return !!col.rowKind || (!!kind && kind !== "text");
}

/** How a cell is formatted: the column's kind, or for rowKind columns the row's (money by default). */
export function cellKind(col: RCol<unknown>, row: unknown): CellKind | undefined {
  return col.rowKind ? ((row as KV).kind ?? "money") : col.kind;
}
