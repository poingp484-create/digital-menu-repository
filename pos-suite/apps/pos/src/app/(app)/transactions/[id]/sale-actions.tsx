"use client";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { dec, formatINR, formatQty } from "@pos-suite/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Notice } from "@/components/ui/page";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useAction } from "@/lib/use-action";
import { messageFor } from "@/lib/errors";

interface Item { id: string; name: string; quantity: string; returned: string; unit: string; line_total: string }
type Disposition = "restock" | "damaged" | "inspection" | "not_returned";

const DISPOSITIONS: { value: Disposition; label: string }[] = [
  { value: "restock", label: "Back to stock (resaleable)" },
  { value: "inspection", label: "Hold for inspection" },
  { value: "damaged", label: "Damaged" },
  { value: "not_returned", label: "Not returned (refund only)" },
];

/**
 * Cancel / refund a bill. Nothing is deleted: the server issues a credit note,
 * reverses stock per the chosen disposition and writes the audit trail. If the
 * amount is above what the user may approve, an approval request is created instead.
 */
export function SaleActions({ saleId, status, refundedTotal, grandTotal, items, methods, canCancel, canRefund, hasPending }: {
  saleId: string; status: string; refundedTotal: string; grandTotal: string; items: Item[];
  methods: { code: string; name: string }[]; canCancel: boolean; canRefund: boolean; hasPending: boolean;
}) {
  const [mode, setMode] = useState<"cancel" | "refund" | null>(null);
  const cancellable = canCancel && status === "completed" && dec(refundedTotal).isZero();
  const refundable = canRefund && (status === "completed" || status === "partially_refunded");
  if (hasPending || (!cancellable && !refundable)) return null;
  return (
    <>
      {refundable ? <Button size="sm" variant="secondary" onClick={() => setMode("refund")}>Refund items</Button> : null}
      {cancellable ? <Button size="sm" variant="danger-outline" onClick={() => setMode("cancel")}>Cancel bill</Button> : null}
      {mode === "cancel" ? <CancelDialog saleId={saleId} grandTotal={grandTotal} methods={methods} onClose={() => setMode(null)} /> : null}
      {mode === "refund" ? <RefundDialog saleId={saleId} items={items} methods={methods} onClose={() => setMode(null)} /> : null}
    </>
  );
}

function CancelDialog({ saleId, grandTotal, methods, onClose }: { saleId: string; grandTotal: string; methods: { code: string; name: string }[]; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const [method, setMethod] = useState(methods[0]?.code ?? "cash");
  const { run, pending } = useAction();
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Cancel bill" description={`The full amount of ${formatINR(grandTotal)} is refunded and all items return to stock.`}>
        <form className="space-y-4" onSubmit={async (e) => {
          e.preventDefault();
          const r = await run(() => supabaseBrowser().rpc("sale_cancel", { p_sale_id: saleId, p_reason: reason.trim(), p_refund_method: method }));
          if (r.ok) {
            const st = (r.data as { status: string }).status;
            toast.success(st === "executed" ? "Bill cancelled and credit note issued" : "Sent for approval");
            onClose();
          }
        }}>
          <Field label="Reason" htmlFor="cr"><Textarea id="cr" required minLength={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          <Field label="Refund paid by" htmlFor="cm">
            <Select id="cm" value={method} onChange={(e) => setMethod(e.target.value)}>{methods.map((m) => <option key={m.code} value={m.code}>{m.name}</option>)}</Select>
          </Field>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>Keep bill</Button>
            <Button type="submit" variant="danger" disabled={pending || reason.trim().length < 3}>Cancel bill</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RefundDialog({ saleId, items, methods, onClose }: { saleId: string; items: Item[]; methods: { code: string; name: string }[]; onClose: () => void }) {
  const [qty, setQty] = useState<Record<string, string>>({});
  const [disp, setDisp] = useState<Record<string, Disposition>>({});
  const [reason, setReason] = useState("");
  const [method, setMethod] = useState(methods[0]?.code ?? "cash");
  const [preview, setPreview] = useState<{ amount: number } | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const { run, pending } = useAction();

  const selected = useMemo(() => items
    .filter((i) => qty[i.id] && dec(qty[i.id]!).gt(0))
    .map((i) => ({ sale_item_id: i.id, quantity: qty[i.id]!, disposition: disp[i.id] ?? "restock" })), [items, qty, disp]);

  // The server calculates the exact refund (tax split, final-unit remainder, round-off).
  useEffect(() => {
    if (!selected.length) { setPreview(null); setPreviewError(null); return; }
    const t = setTimeout(async () => {
      const { data, error } = await supabaseBrowser().rpc("refund_preview", { p_sale_id: saleId, p_items: selected });
      if (error) { setPreview(null); setPreviewError(messageFor(error)); } else { setPreview(data as { amount: number }); setPreviewError(null); }
    }, 250);
    return () => clearTimeout(t);
  }, [selected, saleId]);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent wide title="Refund items" description="Choose quantities and what happens to each returned item.">
        <form className="space-y-4" onSubmit={async (e) => {
          e.preventDefault();
          const r = await run(() => supabaseBrowser().rpc("refund_request", { p_sale_id: saleId, p_items: selected, p_reason: reason.trim(), p_refund_method: method }));
          if (r.ok) {
            const st = (r.data as { status: string }).status;
            toast.success(st === "executed" ? "Refund done and credit note issued" : "Sent for approval");
            onClose();
          }
        }}>
          <div className="divide-y divide-line rounded-md border border-line">
            {items.map((i) => {
              const left = dec(i.quantity).minus(i.returned);
              return (
                <div key={i.id} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
                  <div className="min-w-0 flex-1">
                    <div className="font-medium">{i.name}</div>
                    <div className="text-[12px] text-muted">Sold {formatQty(i.quantity)} {i.unit}{dec(i.returned).gt(0) ? ` · already returned ${formatQty(i.returned)}` : ""} · {formatINR(i.line_total)}</div>
                  </div>
                  {left.gt(0) ? (
                    <>
                      <Input className="num h-8 w-24" inputMode="decimal" placeholder={`max ${formatQty(left)}`} aria-label={`Quantity to refund of ${i.name}`}
                        value={qty[i.id] ?? ""} onChange={(e) => /^\d{0,7}(\.\d{0,3})?$/.test(e.target.value) && setQty({ ...qty, [i.id]: e.target.value })} />
                      <Select className="h-8 w-56" aria-label={`What happens to ${i.name}`} value={disp[i.id] ?? "restock"} onChange={(e) => setDisp({ ...disp, [i.id]: e.target.value as Disposition })}>
                        {DISPOSITIONS.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
                      </Select>
                    </>
                  ) : <span className="text-[12px] text-muted">Fully returned</span>}
                </div>
              );
            })}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Reason" htmlFor="rr"><Textarea id="rr" required minLength={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
            <Field label="Refund paid by" htmlFor="rm">
              <Select id="rm" value={method} onChange={(e) => setMethod(e.target.value)}>{methods.map((m) => <option key={m.code} value={m.code}>{m.name}</option>)}</Select>
            </Field>
          </div>
          {previewError ? <Notice tone="danger">{previewError}</Notice> : null}
          {preview ? <Notice tone="info">Refund amount: <span className="num font-semibold">{formatINR(preview.amount)}</span></Notice> : null}
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>Close</Button>
            <Button type="submit" disabled={pending || !preview || reason.trim().length < 3}>Refund {preview ? formatINR(preview.amount) : ""}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
