import Link from "next/link";
import { formatDate, formatINR, formatQty } from "@pos-suite/shared";
import { requirePagePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { parseRange, rangeQs } from "@/lib/range";
import { one } from "@/lib/utils";
import { PO_STATUS_LABEL } from "@/lib/labels";
import { Card } from "@/components/ui/card";
import { Notice, PageHeader } from "@/components/ui/page";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyRow, Table, TD, TH, THead, TR } from "@/components/ui/table";
import { Pager, ParamSelect, RangeFilter, SearchBox } from "@/components/filters/range-filter";
import { ExportMenu } from "@/components/export-menu";

export const metadata = { title: "Purchases" };
const PAGE = 50;

export default async function PurchasesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePagePermission("purchases.manage");
  const sp = await searchParams;
  const range = parseRange(sp, "last30");
  const status = typeof sp.status === "string" && (sp.status in PO_STATUS_LABEL || sp.status === "open") ? sp.status : "";
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 40) : "";
  const page = Math.max(1, Number(sp.page) || 1);
  const supabase = await supabaseServer();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

  let query = supabase.from("purchase_orders")
    .select("id, po_number, status, order_date, expected_date, created_at, suppliers(name), purchase_order_items(ordered_qty, received_qty, rejected_qty, unit_cost, gst_rate)", { count: "exact" })
    .order("created_at", { ascending: false }).range((page - 1) * PAGE, page * PAGE - 1);
  // Open orders are shown whatever their age; other filters use the period.
  if (status === "open") query = query.in("status", ["ordered", "partially_received"]);
  else {
    query = query.gte("created_at", range.from.toISOString()).lt("created_at", range.to.toISOString());
    if (status) query = query.eq("status", status);
  }
  if (q) query = query.ilike("po_number", `%${q.replace(/[%_,()*"\\:]/g, "")}%`);
  const { data: rows, count, error } = range.error && status !== "open" ? { data: [], count: 0, error: null } : await query;
  const qs = new URLSearchParams(rangeQs(range));
  if (status && status !== "open") qs.set("status", status);

  return (
    <div>
      <PageHeader title="Purchase orders" description="What you have ordered and what has arrived. Orders never change stock; receiving does."
        actions={<><ExportMenu href={`/api/exports/purchases?${qs}`} label="Export" /><Button asChild><Link href="/purchases/new">New purchase order</Link></Button></>} />
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <SearchBox value={q} placeholder="PO number" />
        <ParamSelect name="status" label="Status" className="w-48" value={status} options={[{ value: "", label: "All statuses" }, { value: "open", label: "Open (any date)" }, ...Object.entries(PO_STATUS_LABEL).map(([value, label]) => ({ value, label }))]} />
        {status !== "open" ? <RangeFilter preset={range.preset} fromYmd={range.fromYmd} toYmd={range.toYmd} /> : null}
      </div>
      {range.error && status !== "open" ? <Notice tone="warning" className="mb-3">{range.error}</Notice> : null}
      {error ? <Notice tone="danger" className="mb-3">Could not load purchase orders.</Notice> : null}
      <Card>
        <Table>
          <THead><tr><TH>PO</TH><TH>Supplier</TH><TH>Order date</TH><TH>Expected</TH><TH className="text-right">Received</TH><TH className="text-right">Value incl. GST</TH><TH>Status</TH></tr></THead>
          <tbody>
            {(rows ?? []).length === 0 ? <EmptyRow colSpan={7}>No purchase orders found.</EmptyRow> : null}
            {(rows ?? []).map((r) => {
              const items = r.purchase_order_items;
              const ordered = items.reduce((t, i) => t + Number(i.ordered_qty), 0);
              const received = items.reduce((t, i) => t + Number(i.received_qty), 0);
              const value = items.reduce((t, i) => t + Number(i.ordered_qty) * Number(i.unit_cost) * (1 + Number(i.gst_rate) / 100), 0);
              const overdue = (r.status === "ordered" || r.status === "partially_received") && r.expected_date && r.expected_date < today;
              return (
                <TR key={r.id}>
                  <TD><Link href={`/purchases/${r.id}`} className="font-medium hover:text-accent hover:underline">{r.po_number}</Link></TD>
                  <TD>{one(r.suppliers)?.name}</TD>
                  <TD className="text-ink-2">{formatDate(r.order_date)}</TD>
                  <TD className={overdue ? "text-danger" : "text-ink-2"}>{r.expected_date ? formatDate(r.expected_date) : "—"}{overdue ? <Badge tone="danger" className="ml-1">overdue</Badge> : null}</TD>
                  <TD className="num text-right">{formatQty(received)} / {formatQty(ordered)}</TD>
                  <TD className="num text-right">{formatINR(Math.round(value * 100) / 100)}</TD>
                  <TD><StatusBadge status={r.status} /></TD>
                </TR>
              );
            })}
          </tbody>
        </Table>
      </Card>
      <Pager page={page} hasNext={(count ?? 0) > page * PAGE} total={count} />
    </div>
  );
}
