"use client";
import Link from "next/link";
import { useState } from "react";
import { formatQty } from "@pos-suite/shared";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { EmptyRow, Table, TD, TH, THead, TR } from "@/components/ui/table";

export interface ReorderRow {
  product_id: string; sku: string; name: string; unit: string; available: number; min_stock: number; on_order: number | null;
  avg_daily_sales: number | null; days_of_stock: number | null; suggested: number;
}

export function ReorderTable({ rows, showSales, canOrder }: { rows: ReorderRow[]; showSales: boolean; canOrder: boolean }) {
  const [sel, setSel] = useState<Set<string>>(new Set());
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const chosen = rows.filter((r) => sel.has(r.product_id) && r.suggested > 0).slice(0, 200);
  const href = `/purchases/new?items=${chosen.map((r) => `${r.product_id}:${r.suggested}`).join(",")}`;
  return (
    <>
      {canOrder ? (
        <div className="mb-2 flex items-center justify-end gap-2 text-sm">
          <span className="text-muted">{sel.size} selected</span>
          <Button asChild size="sm" disabled={!chosen.length}>{chosen.length ? <Link href={href}>Create purchase order</Link> : <span aria-disabled>Create purchase order</span>}</Button>
        </div>
      ) : null}
      <Card>
        <Table>
          <THead><tr>
            {canOrder ? <TH className="w-8"><input type="checkbox" aria-label="Select all" checked={rows.length > 0 && sel.size === rows.length} onChange={(e) => setSel(e.target.checked ? new Set(rows.map((r) => r.product_id)) : new Set())} /></TH> : null}
            <TH>Product</TH><TH className="text-right">Sellable</TH><TH className="text-right">Minimum</TH>
            {showSales ? <><TH className="text-right">On order</TH><TH className="text-right">Avg. daily sales</TH><TH className="text-right">Days left</TH></> : null}
            <TH className="text-right">Suggested order</TH>
          </tr></THead>
          <tbody>
            {rows.length === 0 ? <EmptyRow colSpan={8}>Nothing needs reordering.</EmptyRow> : null}
            {rows.map((r) => (
              <TR key={r.product_id}>
                {canOrder ? <TD><input type="checkbox" aria-label={`Select ${r.name}`} checked={sel.has(r.product_id)} onChange={() => toggle(r.product_id)} /></TD> : null}
                <TD><Link href={`/inventory/${r.product_id}`} className="font-medium hover:underline">{r.name}</Link><div className="text-[12px] text-muted">{r.sku}</div></TD>
                <TD className={`num text-right font-medium ${r.available <= 0 ? "text-danger" : r.available <= r.min_stock ? "text-warning" : ""}`}>
                  {formatQty(r.available)} {r.unit}{r.available <= 0 ? <Badge tone="danger" className="ml-1">out</Badge> : null}
                </TD>
                <TD className="num text-right">{formatQty(r.min_stock)}</TD>
                {showSales ? <>
                  <TD className="num text-right">{r.on_order ? formatQty(r.on_order) : "—"}</TD>
                  <TD className="num text-right">{r.avg_daily_sales == null ? <span className="text-muted" title="Not enough sales history">—</span> : formatQty(r.avg_daily_sales)}</TD>
                  <TD className="num text-right">{r.days_of_stock == null ? "—" : r.days_of_stock}</TD>
                </> : null}
                <TD className="num text-right font-medium">{r.suggested > 0 ? formatQty(r.suggested) : <span className="text-muted">set a reorder quantity</span>}</TD>
              </TR>
            ))}
          </tbody>
        </Table>
      </Card>
    </>
  );
}
