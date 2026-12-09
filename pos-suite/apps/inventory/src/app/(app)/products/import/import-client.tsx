"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Download, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/page";
import { EmptyRow, Table, TD, TH, THead, TR } from "@/components/ui/table";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useAction } from "@/lib/use-action";
import type { ImportRow } from "@/lib/import-parse";

interface ImportError { row: number; field: string; message: string }
interface Validation { ok: boolean; rows: number; errors: ImportError[]; new_categories: string[]; committed: boolean; created?: number }

export function ImportClient({ canCost, canStock, canSupplier }: { canCost: boolean; canStock: boolean; canSupplier: boolean }) {
  const router = useRouter();
  const [rows, setRows] = useState<ImportRow[] | null>(null);
  const [unknown, setUnknown] = useState<string[]>([]);
  const [fileName, setFileName] = useState("");
  const [result, setResult] = useState<Validation | null>(null);
  const [busy, setBusy] = useState(false);
  const { run, pending } = useAction();

  async function upload(file: File) {
    setBusy(true);
    setRows(null);
    setResult(null);
    try {
      const fd = new FormData();
      fd.set("file", file);
      const res = await fetch("/api/products/import", { method: "POST", body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { toast.error(data.error?.message ?? "The file could not be read."); return; }
      setRows(data.rows);
      setUnknown(data.unknown_columns ?? []);
      setFileName(file.name);
      const v = await run(() => supabaseBrowser().rpc("product_import", { p_rows: data.rows, p_commit: false }), { refresh: false });
      if (v.ok) setResult(v.data as unknown as Validation);
    } catch {
      toast.error("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  async function commit() {
    if (!rows) return;
    const v = await run(() => supabaseBrowser().rpc("product_import", { p_rows: rows as never, p_commit: true }), { refresh: false });
    if (!v.ok) return;
    const r = v.data as unknown as Validation;
    setResult(r);
    if (r.committed) {
      toast.success(`${r.created} product${r.created === 1 ? "" : "s"} imported`);
      router.push("/products");
      router.refresh();
    } else toast.error("Some rows are not valid. Nothing was imported.");
  }

  const errorsByRow = new Map<number, ImportError[]>();
  for (const e of result?.errors ?? []) errorsByRow.set(e.row, [...(errorsByRow.get(e.row) ?? []), e]);
  const preview = rows?.slice(0, 200) ?? [];

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader><CardTitle>1. Choose a file</CardTitle></CardHeader>
        <CardBody className="space-y-3 text-sm">
          <p className="text-ink-2">
            Required columns: <b>sku</b>, <b>name</b>, <b>selling_price</b>. Optional: category (created if new), brand, barcode, unit, price_includes_tax (yes/no),
            gst_rate, hsn_sac, min_stock_level, reorder_quantity, description, allow_fractional_qty, track_inventory
            {canCost ? ", cost" : ""}{canStock ? ", opening_stock" : ""}{canSupplier ? ", supplier (existing name)" : ""}. Up to 2,000 rows and 2 MB.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild variant="secondary"><a href="/api/products/import" download><Download /> Download template</a></Button>
            <label className="inline-flex">
              <span className="sr-only">Product file</span>
              <Input type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="h-auto w-80 py-1.5"
                disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ""; }} />
            </label>
            {busy ? <span className="text-muted">Reading and checking…</span> : null}
          </div>
        </CardBody>
      </Card>

      {rows && result ? (
        <Card>
          <CardHeader>
            <CardTitle>2. Check {fileName}: {rows.length} row{rows.length === 1 ? "" : "s"}</CardTitle>
            <Button onClick={commit} disabled={!result.ok || pending}><Upload /> Import {rows.length} product{rows.length === 1 ? "" : "s"}</Button>
          </CardHeader>
          <CardBody className="space-y-3">
            {result.ok ? (
              <Notice tone="success">Every row is valid.{result.new_categories.length ? ` New categories will be created: ${result.new_categories.join(", ")}.` : ""}</Notice>
            ) : (
              <Notice tone="danger">{result.errors.length} problem{result.errors.length === 1 ? "" : "s"} in {errorsByRow.size} row{errorsByRow.size === 1 ? "" : "s"}. Fix the file and upload it again; nothing has been imported.</Notice>
            )}
            {unknown.length ? <Notice tone="warning">These columns are not recognised and will be ignored: {unknown.join(", ")}.</Notice> : null}
            {!result.ok ? (
              <div>
                <h3 className="mb-2 text-sm font-semibold">Error report</h3>
                <Table>
                  <THead><tr><TH>Row</TH><TH>Column</TH><TH>Problem</TH></tr></THead>
                  <tbody>
                    {result.errors.slice(0, 500).map((e, i) => (
                      <TR key={i}><TD className="num">{e.row + 1}</TD><TD>{e.field}</TD><TD>{e.message}</TD></TR>
                    ))}
                  </tbody>
                </Table>
                <p className="mt-1 text-xs text-muted">Row numbers match the spreadsheet (row 1 is the header).</p>
              </div>
            ) : null}
          </CardBody>
          <Table>
            <THead><tr><TH>Row</TH><TH>SKU</TH><TH>Name</TH><TH className="text-right">Price</TH><TH>Category</TH><TH className="text-right">GST</TH><TH className="text-right">Opening stock</TH>{canCost ? <TH className="text-right">Cost</TH> : null}<TH>Check</TH></tr></THead>
            <tbody>
              {preview.length === 0 ? <EmptyRow colSpan={9}>No rows.</EmptyRow> : null}
              {preview.map((r, i) => {
                const errs = errorsByRow.get(i + 1);
                return (
                  <TR key={i} className={errs ? "bg-danger-soft/40" : ""}>
                    <TD className="num text-muted">{i + 2}</TD>
                    <TD>{r.sku}</TD><TD>{r.name}</TD><TD className="num text-right">{r.selling_price}</TD><TD>{r.category}</TD>
                    <TD className="num text-right">{r.gst_rate ?? "0"}</TD><TD className="num text-right">{r.opening_stock}</TD>
                    {canCost ? <TD className="num text-right">{r.cost}</TD> : null}
                    <TD className={errs ? "text-danger" : "text-success"}>{errs ? errs.map((e) => e.message).join(" ") : "OK"}</TD>
                  </TR>
                );
              })}
            </tbody>
          </Table>
          {rows.length > preview.length ? <p className="px-4 py-2 text-xs text-muted">Showing the first {preview.length} rows; all {rows.length} were checked.</p> : null}
        </Card>
      ) : null}
    </div>
  );
}
