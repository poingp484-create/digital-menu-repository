"use client";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Trash2 } from "lucide-react";
import { formatINR, formatQty, isValidQuantity } from "@pos-suite/shared";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Notice } from "@/components/ui/page";
import { Table, TD, TH, THead, TR } from "@/components/ui/table";
import { ProductPicker, type PickedProduct } from "@/components/inventory/product-picker";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useAction } from "@/lib/use-action";

export interface PoLine { product_id: string; sku: string; name: string; unit: string; allow_fractional_qty: boolean; quantity: string; unit_cost: string; gst_rate: string; available?: number; suggested?: boolean }
export interface PoInitial { id?: string; supplier_id: string; expected_date: string; notes: string; lines: PoLine[] }

const GST = ["0", "0.25", "3", "5", "12", "18", "28", "40"];

export function PurchaseOrderForm({ suppliers, initial, today }: { suppliers: { id: string; name: string }[]; initial: PoInitial; today: string }) {
  const router = useRouter();
  const [supplier, setSupplier] = useState(initial.supplier_id);
  const [expected, setExpected] = useState(initial.expected_date);
  const [notes, setNotes] = useState(initial.notes);
  const [lines, setLines] = useState<PoLine[]>(initial.lines);
  const [touched, setTouched] = useState(false);
  const { run, pending } = useAction();

  async function add(p: PickedProduct) {
    if (lines.some((l) => l.product_id === p.id)) { toast.info(`${p.name} is already on the order.`); return; }
    const sb = supabaseBrowser();
    const [{ data: cost }, { data: inv }] = await Promise.all([
      sb.from("product_costs").select("average_cost, last_purchase_cost").eq("product_id", p.id).maybeSingle(),
      sb.from("inventory").select("qty_available").eq("product_id", p.id),
    ]);
    const c = cost?.last_purchase_cost ?? cost?.average_cost ?? null;
    setLines((ls) => (ls.some((l) => l.product_id === p.id) ? ls : [...ls, {
      product_id: p.id, sku: p.sku, name: p.name, unit: p.unit, allow_fractional_qty: p.allow_fractional_qty, quantity: "",
      unit_cost: c == null || Number(c) === 0 ? "" : String(Number(c)), gst_rate: String(Number(p.gst_rate)),
      available: (inv ?? []).reduce((t, r) => t + Number(r.qty_available), 0),
    }]));
  }
  const upd = (i: number, patch: Partial<PoLine>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const lineErr = (l: PoLine) => {
    if (!isValidQuantity(l.quantity, l.allow_fractional_qty) || Number(l.quantity) <= 0) return "quantity";
    if (!/^\d{1,10}(\.\d{1,4})?$/.test(l.unit_cost)) return "cost";
    return null;
  };
  const totals = useMemo(() => lines.reduce((t, l) => {
    if (lineErr(l)) return t;
    const v = Number(l.quantity) * Number(l.unit_cost);
    return { value: t.value + v, tax: t.tax + v * Number(l.gst_rate) / 100 };
  }, { value: 0, tax: 0 }), [lines]);
  const dateErr = expected && expected < today ? "Cannot be in the past" : null;
  const valid = !!supplier && lines.length > 0 && lines.every((l) => !lineErr(l)) && !dateErr;

  async function save(placeOrder: boolean) {
    setTouched(true);
    if (!valid) return;
    const sb = supabaseBrowser();
    const r = await run(() => sb.rpc("purchase_order_save", { p: {
      ...(initial.id ? { id: initial.id } : {}), supplier_id: supplier, expected_date: expected || null, notes: notes.trim(),
      items: lines.map((l) => ({ product_id: l.product_id, quantity: Number(l.quantity), unit_cost: Number(l.unit_cost), gst_rate: Number(l.gst_rate) })),
    } }), { refresh: false });
    if (!r.ok) return;
    const po = r.data as unknown as { id: string; po_number: string };
    if (placeOrder) {
      const o = await run(() => sb.rpc("purchase_order_set_status", { p_id: po.id, p_action: "order" }), { refresh: false });
      toast[o.ok ? "success" : "info"](o.ok ? `${po.po_number} placed with the supplier. Stock will increase when goods are received.` : `${po.po_number} saved as a draft.`);
    } else toast.success(`${po.po_number} saved as a draft.`);
    router.push(`/purchases/${po.id}`);
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardBody className="grid gap-3 sm:grid-cols-3">
          <Field label="Supplier" htmlFor="po-supplier" error={touched && !supplier ? "Choose a supplier" : undefined}>
            <Select id="po-supplier" value={supplier} onChange={(e) => setSupplier(e.target.value)}>
              <option value="">Choose…</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          </Field>
          <Field label="Expected delivery" htmlFor="po-expected" error={dateErr ?? undefined} hint="Optional. Used for overdue-delivery alerts.">
            <Input id="po-expected" type="date" min={today} value={expected} onChange={(e) => setExpected(e.target.value)} />
          </Field>
          <Field label="Notes" htmlFor="po-notes"><Textarea id="po-notes" rows={1} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        </CardBody>
      </Card>
      <Card>
        <CardHeader><CardTitle>Products</CardTitle><ProductPicker onPick={add} /></CardHeader>
        <Table>
          <THead><tr><TH>Product</TH><TH className="text-right">Quantity</TH><TH className="text-right">Unit cost (excl. GST)</TH><TH className="text-right">GST</TH><TH className="text-right">Line value</TH><TH /></tr></THead>
          <tbody>
            {lines.length === 0 ? <tr><td colSpan={6} className="px-3 py-6 text-center text-sm text-muted">Scan or search to add products.</td></tr> : null}
            {lines.map((l, i) => {
              const err = touched || l.quantity || l.unit_cost ? lineErr(l) : null;
              return (
                <TR key={l.product_id}>
                  <TD>{l.name}<div className="text-[12px] text-muted">{l.sku}{l.available !== undefined ? ` · ${formatQty(l.available)} ${l.unit} sellable now` : ""}{l.suggested ? " · suggested quantity" : ""}</div></TD>
                  <TD className="text-right">
                    <Input aria-label={`Quantity of ${l.name}`} inputMode="decimal" className={`ml-auto h-8 w-24 text-right ${err === "quantity" ? "border-danger" : ""}`} value={l.quantity} onChange={(e) => upd(i, { quantity: e.target.value.trim(), suggested: false })} />
                  </TD>
                  <TD className="text-right">
                    <Input aria-label={`Unit cost of ${l.name}`} inputMode="decimal" className={`ml-auto h-8 w-28 text-right ${err === "cost" ? "border-danger" : ""}`} value={l.unit_cost} onChange={(e) => upd(i, { unit_cost: e.target.value.trim() })} placeholder="0.00" />
                  </TD>
                  <TD className="text-right">
                    <Select aria-label={`GST rate of ${l.name}`} className="ml-auto h-8 w-20" value={l.gst_rate} onChange={(e) => upd(i, { gst_rate: e.target.value })}>
                      {[...new Set([...GST, l.gst_rate])].map((g) => <option key={g} value={g}>{g}%</option>)}
                    </Select>
                  </TD>
                  <TD className="num text-right">{lineErr(l) ? "—" : formatINR(Number(l.quantity) * Number(l.unit_cost))}</TD>
                  <TD><Button type="button" size="sm" variant="ghost" aria-label={`Remove ${l.name}`} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}><Trash2 /></Button></TD>
                </TR>
              );
            })}
          </tbody>
          {lines.length ? (
            <tfoot className="text-sm">
              <tr><td colSpan={4} className="px-3 py-1.5 text-right text-muted">Value excl. GST</td><td className="num px-3 text-right">{formatINR(totals.value)}</td><td /></tr>
              <tr><td colSpan={4} className="px-3 py-1.5 text-right text-muted">GST (estimate)</td><td className="num px-3 text-right">{formatINR(totals.tax)}</td><td /></tr>
              <tr><td colSpan={4} className="px-3 py-1.5 text-right font-medium">Order total</td><td className="num px-3 text-right font-semibold">{formatINR(totals.value + totals.tax)}</td><td /></tr>
            </tfoot>
          ) : null}
        </Table>
      </Card>
      {touched && !valid ? <Notice tone="danger">Check the highlighted fields: every line needs a quantity{lines.some((l) => !l.allow_fractional_qty) ? " (whole units where the product is sold in units)" : ""} and a cost of 0 or more with at most 4 decimals.</Notice> : null}
      <Notice tone="info">A purchase order does not change stock. Stock increases only when goods are received against it.</Notice>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" disabled={pending} onClick={() => save(false)}>Save draft</Button>
        <Button disabled={pending} onClick={() => save(true)}>Save and place order</Button>
      </div>
    </div>
  );
}

