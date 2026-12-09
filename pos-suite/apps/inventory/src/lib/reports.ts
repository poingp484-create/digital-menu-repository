import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@pos-suite/shared";
import type { Session } from "./session";
import type { ResolvedRange } from "./range";
import { section, type Report } from "./report-types";
import { MOVEMENT_LABEL, DAMAGE_LABEL, REASON_LABEL } from "./labels";

type Client = SupabaseClient<Database>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

export class ReportError extends Error {
  constructor(public code: "PERMISSION_DENIED" | "BAD_REQUEST" | "FAILED", message: string) { super(message); }
}

const MAX_ROWS = 50_000;
const PAGE = 1000;

/** Reads every page of a query (the API returns at most 1,000 rows per request). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchAll(make: (from: number, to: number) => PromiseLike<{ data: any[] | null; error: unknown }>): Promise<{ rows: Row[]; truncated: boolean }> {
  const rows: Row[] = [];
  for (let from = 0; from < MAX_ROWS; from += PAGE) {
    const { data, error } = await make(from, from + PAGE - 1);
    if (error) throw new ReportError("FAILED", "Could not load the data for this report.");
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) return { rows, truncated: false };
  }
  return { rows, truncated: true };
}

async function rpc<T>(p: PromiseLike<{ data: unknown; error: { message?: string; details?: string | null } | null }>): Promise<T> {
  const { data, error } = await p;
  if (error) {
    if (error.message === "PERMISSION_DENIED") throw new ReportError("PERMISSION_DENIED", "You do not have permission to see this report.");
    if (error.message === "INVALID_RANGE") throw new ReportError("BAD_REQUEST", "Choose a period of at most one year.");
    throw new ReportError("FAILED", "Could not load the data for this report.");
  }
  return data as T;
}

function need(s: Session, ...anyOf: Parameters<Session["perms"]["any"]>) {
  if (!s.perms.any(...anyOf)) throw new ReportError("PERMISSION_DENIED", "You do not have permission to see this report.");
}

const truncNote = (t: boolean) => (t ? [`Only the first ${MAX_ROWS.toLocaleString("en-IN")} rows are included. Narrow the period or filters for the rest.`] : []);

export const REPORTS = {
  stock: "Stock levels",
  low_stock: "Low stock and reorder",
  movements: "Stock movements",
  valuation: "Inventory valuation",
  analytics: "Product analytics",
  purchases: "Purchase orders",
  receipts: "Goods received",
  suppliers: "Supplier summary",
  damaged: "Damaged, expired and lost goods",
  adjustments: "Stock adjustments",
  counts: "Stock count differences",
  products: "Product catalogue",
} as const;
export type ReportKind = keyof typeof REPORTS;
export const isReportKind = (v: unknown): v is ReportKind => typeof v === "string" && v in REPORTS;

/** Which reports a user may run (the builders check again). */
export function reportAllowed(s: Session, k: ReportKind): boolean {
  const p = s.perms;
  switch (k) {
    case "stock": case "low_stock": return p.has("inventory.view");
    case "movements": return p.has("inventory.view_movements");
    case "valuation": return p.has("inventory.valuation");
    case "analytics": return p.has("reports.inventory");
    case "purchases": case "receipts": case "suppliers": return p.has("purchases.manage");
    case "damaged": case "adjustments": return p.any("inventory.view_movements", "approvals.decide");
    case "counts": return p.any("inventory.view_movements", "approvals.decide", "inventory.count");
    case "products": return p.any("products.view", "products.manage");
  }
}

/** Which reports use the period filter. */
export const PERIOD_REPORTS: ReportKind[] = ["movements", "analytics", "purchases", "receipts", "suppliers", "damaged", "adjustments", "counts", "low_stock"];

export interface ReportParams { range: ResolvedRange; asOf?: string | null; category?: string; q?: string; status?: string; type?: string; product?: string }

async function categoriesMap(c: Client): Promise<Map<string, string>> {
  const { data } = await c.from("product_categories").select("id, name");
  return new Map((data ?? []).map((x) => [x.id, x.name]));
}
async function staffMap(c: Client): Promise<Map<string, string>> {
  const { data } = await c.from("staff_directory").select("id, full_name");
  return new Map((data ?? []).map((x) => [x.id as string, x.full_name as string]));
}

export async function buildReport(c: Client, s: Session, kind: ReportKind, p: ReportParams): Promise<Report> {
  if (!reportAllowed(s, kind)) throw new ReportError("PERMISSION_DENIED", "You do not have permission to see this report.");
  const viewCost = s.perms.has("products.view_cost");
  const period = PERIOD_REPORTS.includes(kind) ? p.range.label : undefined;
  const fromIso = p.range.from.toISOString();
  const toIso = p.range.to.toISOString();

  switch (kind) {
    case "products": {
      const cats = await categoriesMap(c);
      const { rows, truncated } = await fetchAll((a, b) => {
        let q = c.from("products").select("id, sku, barcode, name, category_id, brand, unit, selling_price, price_includes_tax, gst_rate, hsn_sac, track_inventory, min_stock_level, reorder_quantity, status").order("name").range(a, b);
        if (p.status === "active" || p.status === "archived") q = q.eq("status", p.status);
        if (p.category) q = q.eq("category_id", p.category);
        if (p.q) { const safe = p.q.replace(/[%_,()*"\\:]/g, ""); q = q.or(`name.ilike.%${safe}%,sku.ilike.%${safe}%,barcode.ilike.%${safe}%`); }
        return q;
      });
      let costs = new Map<string, number>();
      if (viewCost) {
        const { rows: cr } = await fetchAll((a, b) => c.from("product_costs").select("product_id, average_cost").range(a, b));
        costs = new Map(cr.map((x) => [x.product_id, Number(x.average_cost)]));
      }
      return {
        title: REPORTS.products, notes: truncNote(truncated),
        sections: [section<Row>({
          title: "Products",
          cols: [
            { header: "SKU", value: (r) => r.sku, width: 12 },
            { header: "Barcode", value: (r) => r.barcode, width: 13 },
            { header: "Name", value: (r) => r.name, width: 26 },
            { header: "Category", value: (r) => cats.get(r.category_id) ?? "", width: 14 },
            { header: "Brand", value: (r) => r.brand, width: 10 },
            { header: "Unit", value: (r) => r.unit, width: 6 },
            { header: "Selling price", value: (r) => r.selling_price, kind: "money", width: 11 },
            { header: "Price incl. GST", value: (r) => (r.price_includes_tax ? "yes" : "no"), width: 8 },
            { header: "GST %", value: (r) => r.gst_rate, kind: "pct", width: 7 },
            { header: "HSN/SAC", value: (r) => r.hsn_sac, width: 9 },
            { header: "Track stock", value: (r) => (r.track_inventory ? "yes" : "no"), width: 7 },
            { header: "Min stock", value: (r) => r.min_stock_level, kind: "qty", width: 8 },
            { header: "Reorder qty", value: (r) => r.reorder_quantity, kind: "qty", width: 8 },
            ...(viewCost ? [{ header: "Average cost", value: (r: Row) => costs.get(r.id) ?? null, kind: "money" as const, width: 10 }] : []),
            { header: "Status", value: (r) => r.status, width: 8 },
          ],
          rows,
        })],
      };
    }

    case "stock": {
      const cats = await categoriesMap(c);
      const { rows, truncated } = await fetchAll((a, b) => {
        let q = c.from("inventory").select("qty_on_hand, qty_reserved, qty_available, qty_damaged, qty_pending_inspection, products!inner(id, sku, name, unit, category_id, min_stock_level, status)").order("product_id").range(a, b);
        if (p.category) q = q.eq("products.category_id", p.category);
        return q;
      });
      const list = rows.map((r): Row => ({ ...r, p: r.products as Row })).filter((r) => r.p.status === "active" || Number(r.qty_on_hand) !== 0)
        .sort((x, y) => String(x.p.name).localeCompare(String(y.p.name)));
      const state = (r: Row) => (Number(r.qty_available) <= 0 ? "Out of stock" : Number(r.qty_available) <= Number(r.p.min_stock_level) ? "Low" : "OK");
      return {
        title: REPORTS.stock, period: "As of now", notes: truncNote(truncated),
        sections: [section<Row>({
          title: "Stock by product",
          note: "Sellable = on hand − reserved. Damaged and returned-for-inspection units are not sellable.",
          cols: [
            { header: "SKU", value: (r) => r.p.sku, width: 12 },
            { header: "Product", value: (r) => r.p.name, width: 28 },
            { header: "Category", value: (r) => cats.get(r.p.category_id) ?? "", width: 14 },
            { header: "Unit", value: (r) => r.p.unit, width: 6 },
            { header: "On hand", value: (r) => r.qty_on_hand, kind: "qty", width: 9 },
            { header: "Reserved", value: (r) => r.qty_reserved, kind: "qty", width: 9 },
            { header: "Sellable", value: (r) => r.qty_available, kind: "qty", width: 9 },
            { header: "Damaged", value: (r) => r.qty_damaged, kind: "qty", width: 9 },
            { header: "Inspection", value: (r) => r.qty_pending_inspection, kind: "qty", width: 9 },
            { header: "Min stock", value: (r) => r.p.min_stock_level, kind: "qty", width: 9 },
            { header: "Status", value: (r) => state(r), width: 10 },
          ],
          rows: list,
        })],
      };
    }

    case "low_stock": {
      const canAnalytics = s.perms.has("reports.inventory");
      if (canAnalytics) {
        const a = await rpc<Row>(c.rpc("inventory_product_analytics", { p_from: p.range.fromYmd, p_to: p.range.toYmd, ...(p.category ? { p_category_id: p.category } : {}) }));
        const rows = (a.products as Row[]).filter((r) => r.needs_reorder);
        return {
          title: REPORTS.low_stock, period,
          notes: [String(a.assumptions.reorder), String(a.assumptions.average_daily_sales)],
          sections: [section<Row>({
            title: "Products to reorder",
            cols: [
              { header: "SKU", value: (r) => r.sku, width: 12 },
              { header: "Product", value: (r) => r.name, width: 26 },
              { header: "Sellable", value: (r) => r.available, kind: "qty", width: 9 },
              { header: "Min stock", value: (r) => r.min_stock, kind: "qty", width: 9 },
              { header: "On order", value: (r) => r.on_order, kind: "qty", width: 9 },
              { header: "Avg daily sales", value: (r) => r.avg_daily_sales, kind: "qty", width: 10 },
              { header: "Days of stock", value: (r) => r.days_of_stock, kind: "qty", width: 9 },
              { header: "Suggested order", value: (r) => r.suggested_order_qty, kind: "qty", width: 10 },
            ],
            rows,
          })],
        };
      }
      const { rows } = await fetchAll((a, b) => c.from("inventory").select("qty_available, products!inner(sku, name, unit, min_stock_level, reorder_quantity, status, track_inventory)").range(a, b));
      const low = rows.filter((r) => r.products.status === "active" && Number(r.qty_available) <= Number(r.products.min_stock_level));
      return {
        title: REPORTS.low_stock, period: "As of now",
        sections: [section<Row>({
          title: "At or below minimum",
          cols: [
            { header: "SKU", value: (r) => r.products.sku, width: 12 },
            { header: "Product", value: (r) => r.products.name, width: 28 },
            { header: "Sellable", value: (r) => r.qty_available, kind: "qty", width: 10 },
            { header: "Min stock", value: (r) => r.products.min_stock_level, kind: "qty", width: 10 },
            { header: "Reorder qty", value: (r) => r.products.reorder_quantity, kind: "qty", width: 10 },
          ],
          rows: low,
        })],
      };
    }

    case "movements": {
      const [staff, { rows, truncated }] = await Promise.all([
        staffMap(c),
        fetchAll((a, b) => {
          let q = c.from("inventory_movements").select("id, created_at, movement_type, bucket, quantity, previous_qty, resulting_qty, reference_number, reason, created_by, products(sku, name, unit)")
            .gte("created_at", fromIso).lt("created_at", toIso).order("created_at", { ascending: false }).order("id").range(a, b);
          if (p.type) q = q.eq("movement_type", p.type as never);
          if (p.product) q = q.eq("product_id", p.product);
          return q;
        }),
      ]);
      let costs = new Map<string, number | null>();
      if (viewCost && rows.length) {
        const { rows: cr } = await fetchAll((a, b) => {
          let q = c.from("inventory_movement_costs").select("id, unit_cost").gte("created_at", fromIso).lt("created_at", toIso).order("id").range(a, b);
          if (p.product) q = q.eq("product_id", p.product);
          return q;
        });
        costs = new Map(cr.map((x) => [x.id, x.unit_cost == null ? null : Number(x.unit_cost)]));
      }
      return {
        title: REPORTS.movements, period, notes: truncNote(truncated),
        sections: [section<Row>({
          title: "Ledger",
          cols: [
            { header: "Time", value: (r) => r.created_at, kind: "datetime", width: 12 },
            { header: "SKU", value: (r) => r.products?.sku, width: 10 },
            { header: "Product", value: (r) => r.products?.name, width: 20 },
            { header: "Type", value: (r) => MOVEMENT_LABEL[r.movement_type] ?? r.movement_type, width: 14 },
            { header: "Stock", value: (r) => r.bucket.replace("_", " "), width: 8 },
            { header: "Change", value: (r) => r.quantity, kind: "qty", width: 7 },
            { header: "Before", value: (r) => r.previous_qty, kind: "qty", width: 7 },
            { header: "After", value: (r) => r.resulting_qty, kind: "qty", width: 7 },
            ...(viewCost ? [{ header: "Unit cost", value: (r: Row) => costs.get(r.id) ?? null, kind: "money" as const, width: 8 }] : []),
            { header: "Reference", value: (r) => r.reference_number, width: 11 },
            { header: "By", value: (r) => staff.get(r.created_by) ?? "", width: 11 },
            { header: "Reason", value: (r) => r.reason, width: 16 },
          ],
          rows,
        })],
      };
    }

    case "valuation": {
      const v = await rpc<Row>(c.rpc("inventory_valuation", p.asOf ? { p_as_of: p.asOf } : {}));
      const hist = !!v.historical;
      return {
        title: REPORTS.valuation, period: hist ? `As at ${p.asOf}` : "As of now",
        notes: ["Weighted average cost: each receipt updates the average as (units held × average + units received × cost) ÷ total units. Stock value = units on hand × average cost; damaged stock is shown separately."
          + (hist ? " Historical values rebuild quantities from the movement ledger and use the average cost in force at that time." : "")],
        sections: [
          section<Row>({
            title: "Totals",
            cols: [{ header: "Measure", value: (r) => r.k, width: 30 }, { header: "Value", value: (r) => r.v, kind: "money", width: 16 }],
            rows: [
              { k: "Stock value at cost (sellable stock)", v: v.totals.stock_value },
              { k: "Damaged stock at cost", v: v.totals.damaged_value },
              ...(hist ? [] : [{ k: "Potential selling value (excl. GST)", v: v.totals.potential_selling_value }]),
            ],
          }),
          section<Row>({
            title: "By category",
            cols: [
              { header: "Category", value: (r) => r.category, width: 24 },
              { header: "Units on hand", value: (r) => r.units, kind: "qty", width: 12 },
              { header: "Stock value", value: (r) => r.stock_value, kind: "money", width: 14 },
              { header: "Damaged value", value: (r) => r.damaged_value, kind: "money", width: 14 },
            ],
            rows: v.by_category,
          }),
          section<Row>({
            title: "By product",
            cols: [
              { header: "SKU", value: (r) => r.sku, width: 11 },
              { header: "Product", value: (r) => r.name, width: 24 },
              { header: "Category", value: (r) => r.category, width: 13 },
              { header: "On hand", value: (r) => r.on_hand, kind: "qty", width: 8 },
              { header: "Damaged", value: (r) => r.damaged, kind: "qty", width: 8 },
              { header: "Average cost", value: (r) => r.average_cost, kind: "money", width: 10 },
              { header: "Stock value", value: (r) => r.stock_value, kind: "money", width: 11 },
              { header: "Damaged value", value: (r) => r.damaged_value, kind: "money", width: 10 },
              ...(hist ? [] : [
                { header: "Net selling price", value: (r: Row) => r.net_selling_price, kind: "money" as const, width: 10 },
                { header: "Potential selling value", value: (r: Row) => r.potential_selling_value, kind: "money" as const, width: 11 },
              ]),
            ],
            rows: v.products,
          }),
        ],
      };
    }

    case "analytics": {
      const a = await rpc<Row>(c.rpc("inventory_product_analytics", { p_from: p.range.fromYmd, p_to: p.range.toYmd, ...(p.category ? { p_category_id: p.category } : {}) }));
      const rev = !!a.can_see_revenue;
      return {
        title: REPORTS.analytics, period,
        notes: Object.entries(a.assumptions as Record<string, unknown>).filter(([k]) => k !== "cover_days").map(([, v]) => String(v)),
        sections: [section<Row>({
          title: "Products",
          cols: [
            { header: "SKU", value: (r) => r.sku, width: 10 },
            { header: "Product", value: (r) => r.name, width: 20 },
            { header: "Category", value: (r) => r.category, width: 11 },
            { header: "Sold", value: (r) => r.sold, kind: "qty", width: 7 },
            { header: "Returned", value: (r) => r.returned, kind: "qty", width: 7 },
            ...(rev ? [{ header: "Revenue", value: (r: Row) => r.revenue, kind: "money" as const, width: 10 }] : []),
            { header: "Sellable", value: (r) => r.available, kind: "qty", width: 7 },
            { header: "On order", value: (r) => r.on_order, kind: "qty", width: 7 },
            { header: "Avg/day", value: (r) => r.avg_daily_sales, kind: "qty", width: 7 },
            { header: "Days of stock", value: (r) => r.days_of_stock, kind: "qty", width: 7 },
            { header: "Turnover", value: (r) => r.turnover, kind: "qty", width: 7 },
            { header: "Last sold", value: (r) => r.last_sold_at, kind: "date", width: 9 },
            { header: "Reorder", value: (r) => (r.needs_reorder ? `yes (${r.suggested_order_qty})` : ""), width: 8 },
          ],
          rows: a.products,
        })],
      };
    }

    case "purchases": {
      const { rows, truncated } = await fetchAll((a, b) => {
        let q = c.from("purchase_orders").select("po_number, status, order_date, expected_date, ordered_at, suppliers(name), purchase_order_items(ordered_qty, received_qty, rejected_qty, unit_cost, gst_rate)")
          .gte("created_at", fromIso).lt("created_at", toIso).order("created_at", { ascending: false }).range(a, b);
        if (p.status) q = q.eq("status", p.status);
        return q;
      });
      const total = (r: Row) => (r.purchase_order_items as Row[]).reduce((t, i) => t + Number(i.ordered_qty) * Number(i.unit_cost) * (1 + Number(i.gst_rate) / 100), 0);
      return {
        title: REPORTS.purchases, period, notes: truncNote(truncated),
        sections: [section<Row>({
          title: "Orders created in the period",
          cols: [
            { header: "PO", value: (r) => r.po_number, width: 12 },
            { header: "Supplier", value: (r) => r.suppliers?.name, width: 20 },
            { header: "Status", value: (r) => String(r.status).replace("_", " "), width: 12 },
            { header: "Order date", value: (r) => r.order_date, kind: "date", width: 10 },
            { header: "Expected", value: (r) => r.expected_date, kind: "date", width: 10 },
            { header: "Lines", value: (r) => r.purchase_order_items.length, kind: "int", width: 6 },
            { header: "Units ordered", value: (r) => (r.purchase_order_items as Row[]).reduce((t, i) => t + Number(i.ordered_qty), 0), kind: "qty", width: 9 },
            { header: "Units received", value: (r) => (r.purchase_order_items as Row[]).reduce((t, i) => t + Number(i.received_qty), 0), kind: "qty", width: 9 },
            { header: "Units rejected", value: (r) => (r.purchase_order_items as Row[]).reduce((t, i) => t + Number(i.rejected_qty), 0), kind: "qty", width: 9 },
            { header: "Order value incl. GST", value: (r) => Math.round(total(r) * 100) / 100, kind: "money", width: 12 },
          ],
          rows,
        })],
      };
    }

    case "receipts": {
      const [staff, { rows, truncated }] = await Promise.all([staffMap(c), fetchAll((a, b) =>
        c.from("goods_receipts").select("grn_number, received_at, supplier_invoice_number, supplier_invoice_date, subtotal, tax_total, grand_total, amount_paid, payment_status, received_by, suppliers(name), purchase_orders(po_number), goods_receipt_items(received_qty, accepted_qty, rejected_qty)")
          .gte("received_at", fromIso).lt("received_at", toIso).order("received_at", { ascending: false }).range(a, b))]);
      return {
        title: REPORTS.receipts, period, notes: truncNote(truncated),
        sections: [section<Row>({
          title: "Goods receipts",
          cols: [
            { header: "GRN", value: (r) => r.grn_number, width: 12 },
            { header: "Received", value: (r) => r.received_at, kind: "datetime", width: 11 },
            { header: "Supplier", value: (r) => r.suppliers?.name, width: 15 },
            { header: "PO", value: (r) => r.purchase_orders?.po_number ?? "", width: 11 },
            { header: "Invoice", value: (r) => r.supplier_invoice_number, width: 10 },
            { header: "Accepted", value: (r) => (r.goods_receipt_items as Row[]).reduce((t, i) => t + Number(i.accepted_qty), 0), kind: "qty", width: 7 },
            { header: "Rejected", value: (r) => (r.goods_receipt_items as Row[]).reduce((t, i) => t + Number(i.rejected_qty), 0), kind: "qty", width: 7 },
            { header: "Taxable", value: (r) => r.subtotal, kind: "money", width: 9 },
            { header: "GST", value: (r) => r.tax_total, kind: "money", width: 8 },
            { header: "Total", value: (r) => r.grand_total, kind: "money", width: 9 },
            { header: "Paid", value: (r) => r.amount_paid, kind: "money", width: 9 },
            { header: "Payment", value: (r) => r.payment_status, width: 7 },
            { header: "Received by", value: (r) => staff.get(r.received_by) ?? "", width: 10 },
          ],
          rows,
        })],
      };
    }

    case "suppliers": {
      const rows = await rpc<Row[]>(c.rpc("report_supplier_summary", { p_from: p.range.fromYmd, p_to: p.range.toYmd }));
      return {
        title: REPORTS.suppliers, period,
        notes: ["Outstanding = all goods received (incl. GST) − payments recorded − credit for goods returned. Figures in the period columns cover only the chosen period; totals cover all time."],
        sections: [section<Row>({
          title: "Suppliers",
          cols: [
            { header: "Supplier", value: (r) => r.name, width: 20 },
            { header: "GSTIN", value: (r) => r.gstin, width: 13 },
            { header: "Receipts (period)", value: (r) => r.receipts_in_period, kind: "int", width: 8 },
            { header: "Purchases (period)", value: (r) => r.purchases_in_period, kind: "money", width: 11 },
            { header: "Returns (period)", value: (r) => r.returns_in_period, kind: "money", width: 10 },
            { header: "Total purchases", value: (r) => r.total_purchases, kind: "money", width: 11 },
            { header: "Total paid", value: (r) => r.total_paid, kind: "money", width: 11 },
            { header: "Return credit", value: (r) => r.total_return_credit, kind: "money", width: 10 },
            { header: "Outstanding", value: (r) => r.outstanding, kind: "money", width: 11 },
            { header: "Last receipt", value: (r) => r.last_receipt_at, kind: "date", width: 9 },
          ],
          rows,
        })],
      };
    }

    case "damaged": {
      const [staff, { rows, truncated }] = await Promise.all([staffMap(c), fetchAll((a, b) =>
        c.from("damaged_goods").select("id, damage_number, created_at, category, quantity, description, status, reported_by, responsible_user_id, products(sku, name, unit)")
          .gte("created_at", fromIso).lt("created_at", toIso).order("created_at", { ascending: false }).range(a, b))]);
      let values = new Map<string, number>();
      if (viewCost) {
        const { rows: vr } = await fetchAll((a, b) => c.from("damaged_goods_costs").select("id, value_at_cost").range(a, b));
        values = new Map(vr.map((x) => [x.id, Number(x.value_at_cost)]));
      }
      return {
        title: REPORTS.damaged, period, notes: truncNote(truncated),
        sections: [section<Row>({
          title: "Reports",
          cols: [
            { header: "No.", value: (r) => r.damage_number, width: 11 },
            { header: "Date", value: (r) => r.created_at, kind: "datetime", width: 11 },
            { header: "SKU", value: (r) => r.products?.sku, width: 10 },
            { header: "Product", value: (r) => r.products?.name, width: 18 },
            { header: "Kind", value: (r) => DAMAGE_LABEL[r.category] ?? r.category, width: 8 },
            { header: "Quantity", value: (r) => r.quantity, kind: "qty", width: 7 },
            ...(viewCost ? [{ header: "Value at cost", value: (r: Row) => values.get(r.id) ?? null, kind: "money" as const, width: 9 }] : []),
            { header: "Status", value: (r) => String(r.status).replace("_", " "), width: 9 },
            { header: "Reported by", value: (r) => staff.get(r.reported_by) ?? "", width: 11 },
            { header: "Responsible", value: (r) => staff.get(r.responsible_user_id) ?? "", width: 11 },
            { header: "Description", value: (r) => r.description, width: 20 },
          ],
          rows,
        })],
      };
    }

    case "adjustments": {
      const [staff, { rows, truncated }] = await Promise.all([staffMap(c), fetchAll((a, b) =>
        c.from("stock_adjustments").select("adjustment_number, created_at, bucket, quantity, reason_code, reason, previous_qty, proposed_qty, status, requested_by, applied_at, products(sku, name)")
          .gte("created_at", fromIso).lt("created_at", toIso).order("created_at", { ascending: false }).range(a, b))]);
      return {
        title: REPORTS.adjustments, period, notes: truncNote(truncated),
        sections: [section<Row>({
          title: "Adjustments",
          cols: [
            { header: "No.", value: (r) => r.adjustment_number, width: 11 },
            { header: "Requested", value: (r) => r.created_at, kind: "datetime", width: 11 },
            { header: "SKU", value: (r) => r.products?.sku, width: 10 },
            { header: "Product", value: (r) => r.products?.name, width: 18 },
            { header: "Stock", value: (r) => (r.bucket === "damaged" ? "damaged" : "sellable"), width: 7 },
            { header: "Change", value: (r) => r.quantity, kind: "qty", width: 7 },
            { header: "Before", value: (r) => r.previous_qty, kind: "qty", width: 7 },
            { header: "Proposed", value: (r) => r.proposed_qty, kind: "qty", width: 7 },
            { header: "Reason", value: (r) => `${REASON_LABEL[r.reason_code] ?? r.reason_code}: ${r.reason}`, width: 20 },
            { header: "Status", value: (r) => String(r.status).replace("_", " "), width: 9 },
            { header: "Requested by", value: (r) => staff.get(r.requested_by) ?? "", width: 11 },
          ],
          rows,
        })],
      };
    }

    case "counts": {
      const { rows, truncated } = await fetchAll((a, b) =>
        c.from("stock_count_items").select("system_qty, counted_qty, variance, status, explanation, counted_at, products(sku, name, unit), stock_counts!inner(count_number, started_at, status)")
          .gte("stock_counts.started_at", fromIso).lt("stock_counts.started_at", toIso).not("counted_qty", "is", null).order("id").range(a, b));
      const list = rows.sort((x, y) => String(y.stock_counts.count_number).localeCompare(String(x.stock_counts.count_number)));
      return {
        title: REPORTS.counts, period, notes: [...truncNote(truncated), "System quantity is the stock at the moment each product was counted, so sales during the count are not shown as differences."],
        sections: [section<Row>({
          title: "Counted products",
          cols: [
            { header: "Count", value: (r) => r.stock_counts.count_number, width: 11 },
            { header: "Counted at", value: (r) => r.counted_at, kind: "datetime", width: 11 },
            { header: "SKU", value: (r) => r.products?.sku, width: 10 },
            { header: "Product", value: (r) => r.products?.name, width: 20 },
            { header: "System", value: (r) => r.system_qty, kind: "qty", width: 8 },
            { header: "Counted", value: (r) => r.counted_qty, kind: "qty", width: 8 },
            { header: "Difference", value: (r) => r.variance, kind: "qty", width: 8 },
            { header: "Line status", value: (r) => String(r.status).replaceAll("_", " "), width: 11 },
            { header: "Explanation", value: (r) => r.explanation, width: 22 },
          ],
          rows: list,
        })],
      };
    }
  }
}
