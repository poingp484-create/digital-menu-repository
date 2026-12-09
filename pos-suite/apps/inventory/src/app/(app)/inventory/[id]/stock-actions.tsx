"use client";
import { useState } from "react";
import { toast } from "sonner";
import { formatQty, isValidQuantity } from "@pos-suite/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { ActionMenu, MenuItem } from "@/components/ui/dropdown";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useAction } from "@/lib/use-action";
import { DamageForm } from "@/components/inventory/damage-form";

interface Product { id: string; name: string; unit: string; allow_fractional_qty: boolean }
interface Stock { on_hand: number; available: number; damaged: number; inspection: number }
type Kind = "adjust" | "damage" | "dispose" | "release";

const REASONS = [
  { value: "correction", label: "Correction" }, { value: "found", label: "Found stock" }, { value: "missing", label: "Missing stock" },
  { value: "theft", label: "Theft" }, { value: "data_entry_error", label: "Data entry error" }, { value: "other", label: "Other" },
];

export function StockActions({ product, stock, can }: { product: Product; stock: Stock; can: { adjust: boolean; damage: boolean; dispose: boolean; release: boolean } }) {
  const [open, setOpen] = useState<Kind | null>(null);
  if (!can.adjust && !can.damage && !(can.dispose && stock.damaged > 0) && !(can.release && stock.inspection > 0)) return null;
  return (
    <>
      <ActionMenu label="Stock actions">
        {can.adjust ? <MenuItem onSelect={() => setOpen("adjust")}>Adjust stock…</MenuItem> : null}
        {can.damage ? <MenuItem onSelect={() => setOpen("damage")}>Report damaged, expired or lost…</MenuItem> : null}
        {can.release && stock.inspection > 0 ? <MenuItem onSelect={() => setOpen("release")}>Inspect returned units…</MenuItem> : null}
        {can.dispose && stock.damaged > 0 ? <MenuItem onSelect={() => setOpen("dispose")}>Dispose of damaged units…</MenuItem> : null}
      </ActionMenu>
      <Dialog open={open === "adjust"} onOpenChange={(o) => setOpen(o ? "adjust" : null)}>
        <DialogContent title={`Adjust stock: ${product.name}`} description="Records a correction in the ledger. Depending on your settings it may need approval first.">
          <AdjustForm product={product} stock={stock} onDone={() => setOpen(null)} />
        </DialogContent>
      </Dialog>
      <Dialog open={open === "damage"} onOpenChange={(o) => setOpen(o ? "damage" : null)}>
        <DialogContent title={`Report damaged, expired or lost: ${product.name}`} wide>
          <DamageForm product={product} available={stock.available} onDone={() => setOpen(null)} />
        </DialogContent>
      </Dialog>
      <Dialog open={open === "release"} onOpenChange={(o) => setOpen(o ? "release" : null)}>
        <DialogContent title={`Inspect returned units: ${product.name}`} description={`${formatQty(stock.inspection)} ${product.unit} came back from customers and are waiting for inspection.`}>
          <ReleaseForm product={product} max={stock.inspection} onDone={() => setOpen(null)} />
        </DialogContent>
      </Dialog>
      <Dialog open={open === "dispose"} onOpenChange={(o) => setOpen(o ? "dispose" : null)}>
        <DialogContent title={`Dispose of damaged units: ${product.name}`} description={`${formatQty(stock.damaged)} ${product.unit} are held as damaged. Disposal removes them from stock permanently.`}>
          <DisposeForm product={product} max={stock.damaged} onDone={() => setOpen(null)} />
        </DialogContent>
      </Dialog>
    </>
  );
}

function AdjustForm({ product, stock, onDone }: { product: Product; stock: Stock; onDone: () => void }) {
  const [bucket, setBucket] = useState<"on_hand" | "damaged">("on_hand");
  const [mode, setMode] = useState<"set" | "change">("set");
  const [value, setValue] = useState("");
  const [code, setCode] = useState("correction");
  const [reason, setReason] = useState("");
  const { run, pending } = useAction();
  const current = bucket === "on_hand" ? stock.on_hand : stock.damaged;
  const n = Number(value);
  const okNum = mode === "set" ? isValidQuantity(value, product.allow_fractional_qty) : /^[+-]?\d+(\.\d{1,3})?$/.test(value) && (product.allow_fractional_qty || Number.isInteger(n));
  const delta = !okNum ? NaN : mode === "set" ? n - current : n;
  const result = current + delta;
  const err = !value ? null : !okNum ? (product.allow_fractional_qty ? "Enter a number (up to 3 decimals)" : "Whole units only")
    : delta === 0 ? "That is the current quantity" : result < 0 ? "Stock cannot go below zero" : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (err || !value || reason.trim().length < 3) return;
    const r = await run(() => supabaseBrowser().rpc("stock_adjustment_request", { p_product_id: product.id, p_quantity: Math.round(delta * 1000) / 1000, p_reason_code: code, p_reason: reason.trim(), p_bucket: bucket }));
    if (!r.ok) return;
    const d = r.data as unknown as { applied: boolean; adjustment_number: string };
    toast.success(d.applied ? `${d.adjustment_number} applied.` : `${d.adjustment_number} sent for approval. Stock changes when it is approved.`);
    onDone();
  }
  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Stock" htmlFor="adj-bucket">
          <Select id="adj-bucket" value={bucket} onChange={(e) => setBucket(e.target.value as "on_hand" | "damaged")}>
            <option value="on_hand">Sellable (on hand {formatQty(stock.on_hand)})</option>
            <option value="damaged">Damaged (held {formatQty(stock.damaged)})</option>
          </Select>
        </Field>
        <Field label="Enter" htmlFor="adj-mode">
          <Select id="adj-mode" value={mode} onChange={(e) => { setMode(e.target.value as "set" | "change"); setValue(""); }}>
            <option value="set">Correct quantity</option><option value="change">Change (+ or −)</option>
          </Select>
        </Field>
      </div>
      <Field label={mode === "set" ? `Correct quantity (${product.unit})` : `Change (${product.unit}), e.g. +5 or -2`} htmlFor="adj-value" error={err ?? undefined}
        hint={okNum && value && !err ? `${formatQty(current)} → ${formatQty(result)} (${delta > 0 ? "+" : ""}${formatQty(delta)})` : undefined}>
        <Input id="adj-value" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value.trim())} className="w-40" autoFocus />
      </Field>
      <Field label="Reason" htmlFor="adj-code">
        <Select id="adj-code" value={code} onChange={(e) => setCode(e.target.value)}>{REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}</Select>
      </Field>
      <Field label="Explanation" htmlFor="adj-reason" hint="At least 3 characters. Kept in the ledger and audit log.">
        <Textarea id="adj-reason" rows={2} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      <DialogFooter><Button type="submit" disabled={pending || !value || !!err || reason.trim().length < 3}>Submit adjustment</Button></DialogFooter>
    </form>
  );
}

function ReleaseForm({ product, max, onDone }: { product: Product; max: number; onDone: () => void }) {
  const [qty, setQty] = useState(formatQty(max).replace(/,/g, ""));
  const [to, setTo] = useState<"on_hand" | "damaged">("on_hand");
  const [note, setNote] = useState("");
  const { run, pending } = useAction();
  const ok = isValidQuantity(qty, product.allow_fractional_qty) && Number(qty) > 0 && Number(qty) <= max;
  return (
    <form className="space-y-3" onSubmit={async (e) => {
      e.preventDefault();
      if (!ok) return;
      const r = await run(() => supabaseBrowser().rpc("inspection_release", { p_product_id: product.id, p_quantity: Number(qty), p_to: to, p_note: note.trim() || undefined }),
        { success: to === "on_hand" ? "Units returned to sellable stock" : "Units moved to damaged stock" });
      if (r.ok) onDone();
    }}>
      <Field label={`Quantity (${product.unit})`} htmlFor="rel-qty" error={qty && !ok ? `Between 0 and ${formatQty(max)}` : undefined}>
        <Input id="rel-qty" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value.trim())} className="w-32" />
      </Field>
      <Field label="Condition after inspection" htmlFor="rel-to">
        <Select id="rel-to" value={to} onChange={(e) => setTo(e.target.value as "on_hand" | "damaged")}>
          <option value="on_hand">Good: back to sellable stock</option><option value="damaged">Not sellable: move to damaged</option>
        </Select>
      </Field>
      <Field label="Note" htmlFor="rel-note" hint="Optional"><Textarea id="rel-note" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <DialogFooter><Button type="submit" disabled={!ok || pending}>Record inspection</Button></DialogFooter>
    </form>
  );
}

function DisposeForm({ product, max, onDone }: { product: Product; max: number; onDone: () => void }) {
  const [qty, setQty] = useState("");
  const [reason, setReason] = useState("");
  const { run, pending } = useAction();
  const ok = isValidQuantity(qty, product.allow_fractional_qty) && Number(qty) > 0 && Number(qty) <= max && reason.trim().length >= 3;
  return (
    <form className="space-y-3" onSubmit={async (e) => {
      e.preventDefault();
      if (!ok) return;
      const r = await run(() => supabaseBrowser().rpc("damaged_dispose", { p_product_id: product.id, p_quantity: Number(qty), p_reason: reason.trim() }), { success: "Disposal recorded" });
      if (r.ok) onDone();
    }}>
      <Field label={`Quantity (${product.unit})`} htmlFor="dis-qty" error={qty && !(Number(qty) > 0 && Number(qty) <= max) ? `Between 0 and ${formatQty(max)}` : undefined}>
        <Input id="dis-qty" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value.trim())} className="w-32" autoFocus />
      </Field>
      <Field label="How were they disposed of?" htmlFor="dis-reason"><Textarea id="dis-reason" rows={2} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      <DialogFooter><Button type="submit" variant="danger" disabled={!ok || pending}>Dispose</Button></DialogFooter>
    </form>
  );
}
