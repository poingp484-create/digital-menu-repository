import Link from "next/link";
import { formatINR, formatQty } from "@pos-suite/shared";
import { requirePagePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Notice, PageHeader, Stat } from "@/components/ui/page";
import { EmptyRow, Table, TD, TH, THead, TR } from "@/components/ui/table";
import { Pager, SearchBox } from "@/components/filters/range-filter";
import { ExportMenu } from "@/components/export-menu";
import { AsOfPicker } from "./as-of";

export const metadata = { title: "Inventory valuation" };
const PAGE = 50;

/* eslint-disable @typescript-eslint/no-explicit-any */
export default async function ValuationPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePagePermission("inventory.valuation");
  const sp = await searchParams;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  const date = typeof sp.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) && sp.date < today ? sp.date : "";
  // End of the chosen day in India time; today (or no date) means "now".
  const asOf = date ? new Date(`${date}T23:59:59.999+05:30`).toISOString() : null;
  const q = typeof sp.q === "string" ? sp.q.trim().toLowerCase().slice(0, 60) : "";
  const page = Math.max(1, Number(sp.page) || 1);
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc("inventory_valuation", asOf ? { p_as_of: asOf } : {});
  const v = data as any;
  const hist = !!v?.historical;
  const products: any[] = (v?.products ?? []).filter((p: any) => Number(p.on_hand) !== 0 || Number(p.damaged) !== 0 || Number(p.stock_value) !== 0);
  const list = products.filter((p) => !q || `${p.name} ${p.sku}`.toLowerCase().includes(q)).sort((a, b) => Number(b.stock_value) - Number(a.stock_value));
  const pageRows = list.slice((page - 1) * PAGE, page * PAGE);

  return (
    <div>
      <PageHeader title="Inventory valuation" description={hist ? `Stock value at the end of ${date}, rebuilt from the movement ledger.` : "Stock value now, at weighted average purchase cost."}
        actions={<ExportMenu href={`/api/exports/valuation${asOf ? `?as_of=${encodeURIComponent(asOf)}` : ""}`} label="Export" />} />
      <div className="mb-3 flex flex-wrap items-end gap-2"><AsOfPicker value={date} max={today} /></div>
      {error ? <Notice tone="danger" className="mb-3">Could not load the valuation.</Notice> : null}
      {v ? (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Stat label="Stock value at purchase cost" value={formatINR(v.totals.stock_value)} sub="units on hand × weighted average cost" />
            <Stat label="Damaged stock at cost" value={formatINR(v.totals.damaged_value)} sub="held separately, not sellable" />
            {hist ? <Stat label="Potential selling value" value="—" sub="not available for past dates (selling prices change)" />
              : <Stat label="Potential selling value" value={formatINR(v.totals.potential_selling_value)} sub="sellable units × selling price excl. GST. Not profit." />}
          </div>
          <div className="mt-4 grid gap-4 xl:grid-cols-3">
            <Card>
              <CardHeader><CardTitle>By category</CardTitle></CardHeader>
              <Table>
                <THead><tr><TH>Category</TH><TH className="text-right">Units</TH><TH className="text-right">Value</TH></tr></THead>
                <tbody>
                  {(v.by_category as any[]).length === 0 ? <EmptyRow colSpan={3}>No stock.</EmptyRow> : null}
                  {(v.by_category as any[]).map((c) => <TR key={c.category}><TD>{c.category}</TD><TD className="num text-right">{formatQty(c.units)}</TD><TD className="num text-right">{formatINR(c.stock_value)}</TD></TR>)}
                </tbody>
              </Table>
            </Card>
            <div className="xl:col-span-2">
              <div className="mb-2"><SearchBox value={q} placeholder="Name or SKU" /></div>
              <Card>
                <Table>
                  <THead><tr><TH>Product</TH><TH className="text-right">On hand</TH><TH className="text-right">Damaged</TH><TH className="text-right">Avg. cost</TH><TH className="text-right">Stock value</TH><TH className="text-right">Damaged value</TH>{hist ? null : <TH className="text-right">Potential selling value</TH>}</tr></THead>
                  <tbody>
                    {pageRows.length === 0 ? <EmptyRow colSpan={7}>No products with stock.</EmptyRow> : null}
                    {pageRows.map((p) => (
                      <TR key={p.product_id}>
                        <TD><Link className="hover:underline" href={`/inventory/${p.product_id}`}>{p.name}</Link><div className="text-[12px] text-muted">{p.sku} · {p.category}</div></TD>
                        <TD className="num text-right">{formatQty(p.on_hand)}</TD><TD className="num text-right text-ink-2">{Number(p.damaged) ? formatQty(p.damaged) : "—"}</TD>
                        <TD className="num text-right">{formatINR(p.average_cost)}</TD><TD className="num text-right font-medium">{formatINR(p.stock_value)}</TD>
                        <TD className="num text-right text-ink-2">{Number(p.damaged_value) ? formatINR(p.damaged_value) : "—"}</TD>
                        {hist ? null : <TD className="num text-right">{formatINR(p.potential_selling_value)}</TD>}
                      </TR>
                    ))}
                  </tbody>
                </Table>
              </Card>
              <Pager page={page} hasNext={list.length > page * PAGE} total={list.length} />
            </div>
          </div>
          <Card className="mt-4">
            <CardHeader><CardTitle>Method</CardTitle></CardHeader>
            <CardBody>
              <ul className="list-disc space-y-1 pl-5 text-sm text-ink-2">
                <li>Weighted average cost: each goods receipt sets the average to (units held × current average + units received × receipt cost) ÷ total units. Only goods receipts, opening stock, product imports with a cost and approved cost changes change the average; sales, damage and counts do not.</li>
                <li>Stock value uses units on hand (including reserved). Damaged units are valued at the same average but shown separately.</li>
                <li>Potential selling value uses sellable units and today&apos;s selling price without GST. It is not profit and is not earned until sold.</li>
                {hist ? <li>For a past date, quantities are rebuilt from the movement ledger up to that moment and the average cost in force then is used.</li> : null}
              </ul>
            </CardBody>
          </Card>
        </>
      ) : null}
    </div>
  );
}
