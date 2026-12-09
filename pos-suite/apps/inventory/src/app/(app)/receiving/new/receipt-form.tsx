"use client";
import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Paperclip, Trash2 } from "lucide-react";
import { formatINR, formatQty, isValidQuantity } from "@pos-suite/shared";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Notice } from "@/components/ui/page";
import { Table, TD, TH, THead, TR } from "@/components/ui/table";
import { ProductPicker, type PickedProduct } from "@/components/inventory/product-picker";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useAction } from "@/lib/use-action";

export interface ReceiptLine {
  product_id: string; po_item_id: string | null; sku: string; barcode: string | null; name: string; unit: string; allow_fractional_qty: boolean;
  ordered: number; already: number; remaining: number; received: string; rejected: string; reject_reason: string; unit_cost: string; gst_rate: string;
}
const ATTACH_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
const GST = ["0", "0.25", "3", "5", "12", "18", "28", "40"];
const num = (v: string) => (v.trim() === "" ? 0 : Number(v));

export function ReceiptForm({ mode, poId, suppliers = [], lines: initial, canCost, today, tenantId, canSeeReceipt }: {
  mode: "po" | "direct"; poId?: string; suppliers?: { id: string; name: string }[]; lines: ReceiptLine[]; canCost: boolean; today: string; tenantId: string; canSeeReceipt: boolean;
}) {
  const router = useRouter();
  const [txn] = useState(() => crypto.randomUUID());
  const [lines, setLines] = useState(initial);
  const [supplier, setSupplier] = useState("");
  const [invNo, setInvNo] = useState("");
  const [invDate, setInvDate] = useState("");
  const [notes, setNotes] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [uploadedPath, setUploadedPath] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState(false);
  const { run } = useAction();
  const onOrder = useMemo(() => (mode === "po" ? new Set(initial.map((l) => l.product_id)) : undefined), [mode, initial]);

  const upd = (i: number, patch: Partial<ReceiptLine>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  // Scanners fire faster than React re-renders, so every scan works on the latest lines (never a stale copy).
  const linesRef = useRef(lines);
  linesRef.current = lines;
  function onScan(p: PickedProduct) {
    const cur = linesRef.current;
    const i = cur.findIndex((l) => l.product_id === p.id);
    if (i < 0 && mode === "po") { toast.error(`${p.name} is not on this order.`); return; }
    const next = i >= 0
      ? cur.map((l, j) => (j === i ? { ...l, received: String(Math.round((num(l.received) + 1) * 1000) / 1000) } : l))
      : [...cur, { product_id: p.id, po_item_id: null, sku: p.sku, barcode: p.barcode, name: p.name, unit: p.unit, allow_fractional_qty: p.allow_fractional_qty,
          ordered: 0, already: 0, remaining: Infinity, received: "1", rejected: "", reject_reason: "", unit_cost: "", gst_rate: String(Number(p.gst_rate)) }];
    linesRef.current = next;
    setLines(next);
    const n = next.find((l) => l.product_id === p.id)!.received;
    toast.success(`${p.name}: ${n} received`, { id: `scan-${p.id}`, duration: 1200 });
  }

  const lineErr = (l: ReceiptLine): string | null => {
    if (l.received.trim() === "" && l.rejected.trim() === "") return null;   // not delivered: skipped
    if (!isValidQuantity(l.received || "0", l.allow_fractional_qty) || !isValidQuantity(l.rejected || "0", l.allow_fractional_qty)) return l.allow_fractional_qty ? "Enter numbers up to 3 decimals" : "Whole units only";
    const rec = num(l.received), rej = num(l.rejected);
    if (rec <= 0) return "Delivered quantity must be more than 0";
    if (rej > rec) return "Rejected cannot exceed delivered";
    if (rec - rej > l.remaining + 1e-9) return `Only ${formatQty(l.remaining)} still due on the order`;
    if (rej > 0 && l.reject_reason.trim().length < 3) return "Give a reason for the rejected units";
    if ((mode === "direct" || canCost) && !/^\d{1,9}(\.\d{1,4})?$/.test(l.unit_cost)) return "Enter the unit cost";
    return null;
  };
  const used = lines.filter((l) => l.received.trim() !== "" || l.rejected.trim() !== "");
  const errors = lines.map(lineErr);
  const valid = used.length > 0 && errors.every((e) => !e) && (mode === "po" || !!supplier) && (!invDate || invDate <= today);
  const totals = used.reduce((t, l) => {
    const acc = num(l.received) - num(l.rejected);
    const v = acc * num(l.unit_cost);
    return { acc: t.acc + acc, rej: t.rej + num(l.rejected), value: t.value + v, tax: t.tax + v * num(l.gst_rate) / 100 };
  }, { acc: 0, rej: 0, value: 0, tax: 0 });

  async function submit() {
    setTouched(true);
    if (!valid) return;
    setBusy(true);
    try {
      const sb = supabaseBrowser();
      let path = uploadedPath;
      if (file && !path) {
        const ext = file.type === "application/pdf" ? "pdf" : file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
        path = `${tenantId}/${txn}.${ext}`;
        const { error } = await sb.storage.from("purchase-invoices").upload(path, file, { contentType: file.type, upsert: false });
        if (error && !/exists/i.test(error.message)) { toast.error("Could not upload the invoice. Nothing was recorded."); return; }
        setUploadedPath(path);
      }
      const r = await run(() => sb.rpc("goods_receipt_create", { p: {
        client_txn_id: txn, ...(mode === "po" ? { purchase_order_id: poId } : { supplier_id: supplier }),
        supplier_invoice_number: invNo.trim(), supplier_invoice_date: invDate || null, notes: notes.trim(), attachment_path: path,
        items: used.map((l) => ({
          product_id: l.product_id, received_qty: num(l.received), rejected_qty: num(l.rejected),
          ...(num(l.rejected) > 0 ? { reject_reason: l.reject_reason.trim() } : {}),
          ...(mode === "direct" || canCost ? { unit_cost: num(l.unit_cost), gst_rate: num(l.gst_rate) } : {}),
        })),
      } }), { refresh: false });
      if (!r.ok) return;
      const d = r.data as unknown as { goods_receipt_id: string; grn_number: string; replayed: boolean };
      toast.success(d.replayed ? `${d.grn_number} was already recorded; nothing was added twice.` : `${d.grn_number} recorded. ${formatQty(totals.acc)} units added to stock.`);
      router.push(canSeeReceipt ? `/receiving/${d.goods_receipt_id}` : "/receiving");
      router.refresh();
    } finally { setBusy(false); }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardBody className="grid gap-3 sm:grid-cols-4">
          {mode === "direct" ? (
            <Field label="Supplier" htmlFor="gr-supplier" error={touched && !supplier ? "Choose a supplier" : undefined}>
              <Select id="gr-supplier" value={supplier} onChange={(e) => setSupplier(e.target.value)}>
                <option value="">Choose…</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            </Field>
          ) : null}
          <Field label="Supplier invoice no." htmlFor="gr-inv"><Input id="gr-inv" maxLength={60} value={invNo} onChange={(e) => setInvNo(e.target.value)} /></Field>
          <Field label="Invoice date" htmlFor="gr-date" error={invDate > today ? "Cannot be in the future" : undefined}><Input id="gr-date" type="date" max={today} value={invDate} onChange={(e) => setInvDate(e.target.value)} /></Field>
          <Field label="Invoice copy" htmlFor="gr-file" hint="Optional: PDF or photo, up to 10 MB">
            <label className="inline-flex w-fit cursor-pointer items-center gap-2 rounded-md border border-line px-3 py-1.5 text-sm hover:bg-canvas">
              <Paperclip className="size-4" /> {file ? file.name : "Attach"}
              <input id="gr-file" type="file" className="sr-only" accept={ATTACH_TYPES.join(",")} onChange={(e) => {
                const f = e.target.files?.[0]; e.target.value = "";
                if (!f) return;
                if (!ATTACH_TYPES.includes(f.type)) return void toast.error("Use a PDF, JPEG, PNG or WebP file.");
                if (f.size > 10 * 1024 * 1024) return void toast.error("The file is larger than 10 MB.");
                setFile(f); setUploadedPath(null);
              }} />
            </label>
          </Field>
          <Field label="Notes" htmlFor="gr-notes" className={mode === "direct" ? "sm:col-span-4" : ""}><Textarea id="gr-notes" rows={1} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        </CardBody>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>What arrived</CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <ProductPicker onPick={onScan} restrictTo={onOrder} placeholder={mode === "po" ? "Scan to count +1" : "Scan or search to add"} autoFocus />
            {mode === "po" ? <Button type="button" variant="secondary" size="sm" onClick={() => setLines((ls) => ls.map((l) => (l.remaining > 0 ? { ...l, received: String(l.remaining) } : l)))}>Everything due arrived</Button> : null}
          </div>
        </CardHeader>
        <Table>
          <THead><tr>
            <TH>Product</TH>{mode === "po" ? <TH className="text-right">Still due</TH> : null}<TH className="text-right">Delivered</TH><TH className="text-right">Rejected</TH>
            <TH>Reject reason</TH><TH className="text-right">Accepted</TH>{mode === "direct" || canCost ? <><TH className="text-right">Unit cost</TH><TH className="text-right">GST</TH></> : null}{mode === "direct" ? <TH /> : null}
          </tr></THead>
          <tbody>
            {lines.length === 0 ? <tr><td colSpan={9} className="px-3 py-6 text-center text-sm text-muted">Scan or search to add what arrived.</td></tr> : null}
            {lines.map((l, i) => {
              const err = touched || l.received || l.rejected ? errors[i] : null;
              const acc = Math.max(0, num(l.received) - num(l.rejected));
              return (
                <TR key={l.product_id} className={err ? "bg-danger-soft/30" : ""}>
                  <TD>{l.name}<div className="text-[12px] text-muted">{l.sku}{l.barcode ? ` · ${l.barcode}` : ""}{mode === "po" ? ` · ordered ${formatQty(l.ordered)}, received ${formatQty(l.already)}` : ""}</div>{err ? <div className="text-xs text-danger">{err}</div> : null}</TD>
                  {mode === "po" ? <TD className="num text-right">{formatQty(l.remaining)} {l.unit}</TD> : null}
                  <TD className="text-right"><Input aria-label={`Delivered quantity of ${l.name}`} inputMode="decimal" className="ml-auto h-8 w-20 text-right" value={l.received} onChange={(e) => upd(i, { received: e.target.value.trim() })} /></TD>
                  <TD className="text-right"><Input aria-label={`Rejected quantity of ${l.name}`} inputMode="decimal" className="ml-auto h-8 w-20 text-right" value={l.rejected} onChange={(e) => upd(i, { rejected: e.target.value.trim() })} /></TD>
                  <TD><Input aria-label={`Reason for rejecting ${l.name}`} className="h-8 w-44" maxLength={200} disabled={num(l.rejected) <= 0} value={l.reject_reason} onChange={(e) => upd(i, { reject_reason: e.target.value })} placeholder={num(l.rejected) > 0 ? "e.g. broken, expired" : ""} /></TD>
                  <TD className="num text-right font-medium">{l.received || l.rejected ? formatQty(acc) : "—"}</TD>
                  {mode === "direct" || canCost ? <>
                    <TD className="text-right"><Input aria-label={`Unit cost of ${l.name}`} inputMode="decimal" className="ml-auto h-8 w-24 text-right" value={l.unit_cost} onChange={(e) => upd(i, { unit_cost: e.target.value.trim() })} /></TD>
                    <TD className="text-right"><Select aria-label={`GST rate of ${l.name}`} className="ml-auto h-8 w-20" value={l.gst_rate} onChange={(e) => upd(i, { gst_rate: e.target.value })}>
                      {[...new Set([...GST, l.gst_rate || "0"])].map((g) => <option key={g} value={g}>{g}%</option>)}</Select></TD>
                  </> : null}
                  {mode === "direct" ? <TD><Button type="button" size="sm" variant="ghost" aria-label={`Remove ${l.name}`} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}><Trash2 /></Button></TD> : null}
                </TR>
              );
            })}
          </tbody>
        </Table>
      </Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-ink-2">
          Adding <b className="num">{formatQty(totals.acc)}</b> units to stock{totals.rej ? <>, refusing <b className="num">{formatQty(totals.rej)}</b></> : null}
          {mode === "direct" || canCost ? <> · value <b className="num">{formatINR(totals.value)}</b> + GST <span className="num">{formatINR(totals.tax)}</span></> : null}
        </p>
        <Button onClick={submit} disabled={busy}>{busy ? "Recording…" : "Record receipt"}</Button>
      </div>
      {mode === "po" && !canCost ? <Notice tone="info">Costs come from the purchase order. Leave a line empty if nothing arrived for it.</Notice> : null}
      {touched && !valid && used.length === 0 ? <Notice tone="danger">Enter at least one delivered quantity.</Notice> : null}
    </div>
  );
}
