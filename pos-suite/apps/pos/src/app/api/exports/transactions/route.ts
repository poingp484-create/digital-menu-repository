import { NextResponse } from "next/server";
import { formatDateTime } from "@pos-suite/shared";
import { getSession } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { parseRange } from "@/lib/range";
import { fileResponse, toCsv, toXlsx, type Column } from "@/lib/export";

const MAX_ROWS = 50_000;

/** Transactions export (CSV / Excel). Requires sales.export; rows are limited by RLS as well. */
export async function GET(req: Request) {
  const s = await getSession();
  if (!s) return NextResponse.json({ error: { code: "NOT_AUTHENTICATED", message: "Sign in again." } }, { status: 401 });
  if (!s.perms.has("sales.export")) return NextResponse.json({ error: { code: "PERMISSION_DENIED", message: "Not allowed." } }, { status: 403 });
  const sp = Object.fromEntries(new URL(req.url).searchParams);
  const range = parseRange(sp, "today");
  const format = sp.format === "xlsx" ? "xlsx" : "csv";
  const supabase = await supabaseServer();

  type Row = { invoice_number: string; sold_at: string; cashier_id: string; customer_name: string; customer_phone: string; customer_gstin: string | null;
    gross_total: number; discount_total: number; taxable_total: number; cgst_total: number; sgst_total: number; igst_total: number; round_off: number;
    grand_total: number; refunded_total: number; status: string; source: string; payments: { method_code: string; amount: number }[] };
  const rows: Row[] = [];
  for (let from = 0; from < MAX_ROWS; from += 1000) {
    let q = supabase.from("sales")
      .select("invoice_number, sold_at, cashier_id, customer_name, customer_phone, customer_gstin, gross_total, discount_total, taxable_total, cgst_total, sgst_total, igst_total, round_off, grand_total, refunded_total, status, source, payments(method_code, amount)")
      .gte("sold_at", range.from.toISOString()).lt("sold_at", range.to.toISOString())
      .order("sold_at").order("id").range(from, from + 999);
    if (sp.status) q = q.eq("status", sp.status);
    if (sp.cashier) q = q.eq("cashier_id", sp.cashier);
    if (sp.source === "online" || sp.source === "offline") q = q.eq("source", sp.source);
    if (sp.q) {
      const safe = sp.q.slice(0, 60).replace(/[%_,()*"\\:]/g, "");
      q = q.or(`invoice_number.ilike.%${safe}%,customer_phone.ilike.%${safe}%,customer_name.ilike.%${safe}%`);
    }
    const { data, error } = await q;
    if (error) return NextResponse.json({ error: { code: "UNKNOWN", message: "Export failed." } }, { status: 500 });
    rows.push(...(data as unknown as Row[]));
    if (!data || data.length < 1000) break;
  }
  const { data: staff } = await supabase.from("staff_directory").select("id, full_name, employee_code");
  const who = (id: string) => { const u = staff?.find((x) => x.id === id); return u ? `${u.full_name} (${u.employee_code})` : ""; };
  const pay = (r: Row, m: string) => r.payments.filter((p) => p.method_code === m).reduce((a, p) => a + Number(p.amount), 0);
  const methods = [...new Set(rows.flatMap((r) => r.payments.map((p) => p.method_code)))].sort();

  const cols: Column<Row>[] = [
    { header: "Invoice", value: (r) => r.invoice_number, width: 18 },
    { header: "Date & time", value: (r) => formatDateTime(r.sold_at), width: 20 },
    { header: "Cashier", value: (r) => who(r.cashier_id), width: 22 },
    { header: "Customer", value: (r) => r.customer_name },
    { header: "Phone", value: (r) => r.customer_phone },
    { header: "Customer GSTIN", value: (r) => r.customer_gstin ?? "", width: 18 },
    { header: "Gross", value: (r) => r.gross_total, numeric: true },
    { header: "Discount", value: (r) => r.discount_total, numeric: true },
    { header: "Taxable value", value: (r) => r.taxable_total, numeric: true },
    { header: "CGST", value: (r) => r.cgst_total, numeric: true },
    { header: "SGST", value: (r) => r.sgst_total, numeric: true },
    { header: "IGST", value: (r) => r.igst_total, numeric: true },
    { header: "Round off", value: (r) => r.round_off, numeric: true },
    { header: "Total", value: (r) => r.grand_total, numeric: true },
    { header: "Refunded", value: (r) => r.refunded_total, numeric: true },
    ...methods.map((m): Column<Row> => ({ header: `Paid ${m.toUpperCase()}`, value: (r) => pay(r, m), numeric: true })),
    { header: "Status", value: (r) => r.status },
    { header: "Source", value: (r) => r.source },
  ];
  const name = `transactions_${range.fromYmd}_to_${range.toYmd}.${format}`;
  if (format === "csv") return fileResponse(toCsv(rows, cols), name, "csv");
  return fileResponse(await toXlsx([{ name: "Transactions", rows, cols, title: `Transactions ${range.fromYmd} to ${range.toYmd}` }]), name, "xlsx");
}
