"use client";
import { useState } from "react";
import { toast } from "sonner";
import { Trash2, Undo2 } from "lucide-react";
import { formatQty, isValidQuantity } from "@pos-suite/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Table, TD, TH, THead, TR } from "@/components/ui/table";
import { ProductPicker, type PickedProduct } from "@/components/inventory/product-picker";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useAction } from "@/lib/use-action";

interface Line { product: PickedProduct; quantity: string; bucket: "on_hand" | "damaged"; available: number; damaged: number }

export function SupplierReturnButton({ supplierId, receipts }: { supplierId: string; receipts: { id: string; label: string }[] }) {
  const [open, setOpen] = useState(false);
  const [txn, setTxn] = useState(() => crypto.randomUUID());
  const [lines, setLines] = useState<Line[]>([]);
  const [reason, setReason] = useState("");
  const [grn, setGrn] = useState("");
  const { run, pending } = useAction();

  async function add(p: PickedProduct) {
    if (lines.some((l) => l.product.id === p.id)) { toast.info(`${p.name} is already listed.`); return; }
    const { data } = await supabaseBrowser().from("inventory").select("qty_available, qty_damaged").eq("product_id", p.id);
    const available = (data ?? []).reduce((t, r) => t + Number(r.qty_available), 0);
    const damaged = (data ?? []).reduce((t, r) => t + Number(r.qty_damaged), 0);
    setLines((ls) => [...ls, { product: p, quantity: "", bucket: available <= 0 && damaged > 0 ? "damaged" : "on_hand", available, damaged }]);
  }
  const lineError = (l: Line) => {
    if (!isValidQuantity(l.quantity, l.product.allow_fractional_qty) || Number(l.quantity) <= 0) return l.product.allow_fractional_qty ? "Enter a quantity" : "Whole units";
    const max = l.bucket === "damaged" ? l.damaged : l.available;
    if (Number(l.quantity) > max) return `Only ${formatQty(max)} in ${l.bucket === "damaged" ? "damaged" : "sellable"} stock`;
    return null;
  };
  const valid = lines.length > 0 && lines.every((l) => !lineError(l)) && reason.trim().length >= 3;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!valid) return;
    const r = await run(() => supabaseBrowser().rpc("supplier_return_create", { p: {
      client_txn_id: txn, supplier_id: supplierId, goods_receipt_id: grn || null, reason: reason.trim(),
      items: lines.map((l) => ({ product_id: l.product.id, quantity: Number(l.quantity), bucket: l.bucket })),
    } }));
    if (!r.ok) return;
    const res = r.data as unknown as { applied?: boolean; return_number: string };
    toast.success(res.applied ? `Return ${res.return_number} completed. Stock reduced.` : `Return ${res.return_number} sent for approval. Stock changes only when it is approved.`);
    setOpen(false); setLines([]); setReason(""); setGrn(""); setTxn(crypto.randomUUID());
  }

  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}><Undo2 /> Return goods</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title="Return goods to supplier" description="Stock leaves only when the return is completed (immediately, or after approval if your settings require it)." wide>
          <form onSubmit={submit} className="space-y-3">
            <ProductPicker onPick={add} />
            <Table>
              <THead><tr><TH>Product</TH><TH>From</TH><TH className="text-right">Quantity</TH><TH /></tr></THead>
              <tbody>
                {lines.length === 0 ? <tr><td colSpan={4} className="px-3 py-4 text-center text-sm text-muted">Scan or search to add products.</td></tr> : null}
                {lines.map((l, i) => {
                  const err = l.quantity ? lineError(l) : null;
                  const upd = (patch: Partial<Line>) => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, ...patch } : x)));
                  return (
                    <TR key={l.product.id}>
                      <TD>{l.product.name}<div className="text-[12px] text-muted">{l.product.sku} · sellable {formatQty(l.available)} · damaged {formatQty(l.damaged)}</div></TD>
                      <TD>
                        <Select aria-label="Stock to return from" value={l.bucket} onChange={(e) => upd({ bucket: e.target.value as Line["bucket"] })} className="h-8 w-32">
                          <option value="on_hand">Sellable</option><option value="damaged">Damaged</option>
                        </Select>
                      </TD>
                      <TD className="text-right">
                        <Input aria-label={`Quantity of ${l.product.name}`} inputMode="decimal" className="ml-auto h-8 w-24 text-right" value={l.quantity} onChange={(e) => upd({ quantity: e.target.value })} />
                        {err ? <div className="text-xs text-danger">{err}</div> : null}
                      </TD>
                      <TD><Button type="button" size="sm" variant="ghost" aria-label={`Remove ${l.product.name}`} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}><Trash2 /></Button></TD>
                    </TR>
                  );
                })}
              </tbody>
            </Table>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Against goods receipt" htmlFor="ret-grn" hint="Optional">
                <Select id="ret-grn" value={grn} onChange={(e) => setGrn(e.target.value)}>
                  <option value="">Not linked</option>
                  {receipts.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
                </Select>
              </Field>
              <Field label="Reason" htmlFor="ret-reason"><Textarea id="ret-reason" rows={2} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Leaking packs, wrong item sent" /></Field>
            </div>
            <DialogFooter><Button type="submit" disabled={!valid || pending}>Create return</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
