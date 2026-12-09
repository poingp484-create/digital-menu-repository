import Link from "next/link";
import { formatDate, formatINR } from "@pos-suite/shared";
import { requirePagePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { parseRange, rangeQs } from "@/lib/range";
import { Card } from "@/components/ui/card";
import { Notice, PageHeader } from "@/components/ui/page";
import { StatusBadge } from "@/components/ui/badge";
import { EmptyRow, Table, TD, TH, THead, TR } from "@/components/ui/table";
import { ParamSelect, RangeFilter, SearchBox } from "@/components/filters/range-filter";
import { ExportMenu } from "@/components/export-menu";
import { NewSupplierButton } from "./supplier-client";

export const metadata = { title: "Suppliers" };

interface Summary { supplier_id: string; receipts_in_period: number; purchases_in_period: number; returns_in_period: number; total_purchases: number; total_paid: number; total_return_credit: number; outstanding: number; last_receipt_at: string | null }

export default async function SuppliersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePagePermission("suppliers.manage", "purchases.manage");
  const sp = await searchParams;
  const range = parseRange(sp, "last30");
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 60) : "";
  const status = sp.status === "archived" || sp.status === "all" ? sp.status : "active";
  const money = s.perms.has("purchases.manage");
  const supabase = await supabaseServer();

  let query = supabase.from("suppliers").select("id, name, contact_person, phone, email, gstin, state_code, active").order("name").limit(1000);
  if (status !== "all") query = query.eq("active", status === "active");
  if (q) { const safe = q.replace(/[%_,()*"\\:]/g, ""); query = query.or(`name.ilike.%${safe}%,contact_person.ilike.%${safe}%,phone.ilike.%${safe}%,gstin.ilike.%${safe}%`); }
  const [{ data: rows, error }, summary, { data: links }] = await Promise.all([
    query,
    money && !range.error ? supabase.rpc("report_supplier_summary", { p_from: range.fromYmd, p_to: range.toYmd }) : Promise.resolve({ data: null, error: null }),
    supabase.from("product_suppliers").select("supplier_id").limit(10000),
  ]);
  const sum = new Map(((summary.data ?? []) as unknown as Summary[]).map((r) => [r.supplier_id, r]));
  const productCount = new Map<string, number>();
  for (const l of links ?? []) productCount.set(l.supplier_id, (productCount.get(l.supplier_id) ?? 0) + 1);
  const totalOutstanding = [...sum.values()].reduce((t, r) => t + Number(r.outstanding), 0);

  return (
    <div>
      <PageHeader title="Suppliers" description="Who you buy from, what you have received from them and what is still owed."
        actions={<>
          {money ? <ExportMenu href={`/api/exports/suppliers?${rangeQs(range)}`} label="Export" /> : null}
          {s.perms.has("suppliers.manage") ? <NewSupplierButton /> : null}
        </>} />
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <SearchBox value={q} placeholder="Name, contact, phone or GSTIN" />
        <ParamSelect name="status" label="Status" className="w-36" value={status} options={[{ value: "active", label: "Active" }, { value: "archived", label: "Archived" }, { value: "all", label: "All" }]} />
        {money ? <RangeFilter preset={range.preset} fromYmd={range.fromYmd} toYmd={range.toYmd} /> : null}
      </div>
      {error || summary.error ? <Notice tone="danger" className="mb-3">Could not load suppliers.</Notice> : null}
      {range.error ? <Notice tone="warning" className="mb-3">{range.error}</Notice> : null}
      {money ? <p className="mb-2 text-sm text-ink-2">Outstanding to all suppliers: <b className="num">{formatINR(totalOutstanding)}</b> <span className="text-muted">(goods received incl. GST − payments − return credit, all time)</span></p> : null}
      <Card>
        <Table>
          <THead><tr>
            <TH>Supplier</TH><TH>Contact</TH><TH>GSTIN</TH><TH className="text-right">Products</TH>
            {money ? <><TH className="text-right">Receipts ({range.label})</TH><TH className="text-right">Purchases ({range.label})</TH><TH className="text-right">Outstanding</TH><TH>Last receipt</TH></> : null}
            <TH>Status</TH>
          </tr></THead>
          <tbody>
            {(rows ?? []).length === 0 ? <EmptyRow colSpan={9}>No suppliers found.</EmptyRow> : null}
            {(rows ?? []).map((r) => {
              const m = sum.get(r.id);
              return (
                <TR key={r.id}>
                  <TD><Link href={`/suppliers/${r.id}`} className="font-medium hover:text-accent hover:underline">{r.name}</Link></TD>
                  <TD className="text-ink-2">{r.contact_person}{r.phone ? <div className="text-[12px] text-muted">{r.phone}</div> : null}</TD>
                  <TD className="text-ink-2">{r.gstin ?? "—"}</TD>
                  <TD className="num text-right">{productCount.get(r.id) ?? 0}</TD>
                  {money ? <>
                    <TD className="num text-right">{m?.receipts_in_period ?? 0}</TD>
                    <TD className="num text-right">{formatINR(m?.purchases_in_period ?? 0)}</TD>
                    <TD className={`num text-right ${Number(m?.outstanding ?? 0) > 0 ? "font-medium" : ""}`}>{formatINR(m?.outstanding ?? 0)}</TD>
                    <TD className="text-ink-2">{m?.last_receipt_at ? formatDate(m.last_receipt_at) : "—"}</TD>
                  </> : null}
                  <TD><StatusBadge status={r.active ? "active" : "archived"} /></TD>
                </TR>
              );
            })}
          </tbody>
        </Table>
      </Card>
    </div>
  );
}
