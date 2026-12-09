"use client";
import { useEffect, useRef } from "react";
import { CheckCircle2, CloudOff, FileDown, Printer } from "lucide-react";
import { dec, formatINR } from "@pos-suite/shared";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/page";
import type { SaleResult } from "@/lib/offline/sync";

export type SaleOutcome =
  | { kind: "confirmed"; result: SaleResult }
  | { kind: "queued"; txnId: string; grandTotal: string };

/** Shown after "Complete sale". Distinguishes a confirmed invoice from a bill saved offline. */
export function ResultDialog({ outcome, onNewBill }: { outcome: SaleOutcome | null; onNewBill: () => void }) {
  const newBillRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (outcome) setTimeout(() => newBillRef.current?.focus(), 50);
  }, [outcome]);

  if (!outcome) return null;

  if (outcome.kind === "confirmed") {
    const sale = outcome.result.document.sale as Record<string, unknown> & { id: string; invoice_number: string; grand_total: number };
    const change = dec((sale.change_given as number | undefined) ?? 0);
    return (
      <Dialog open onOpenChange={(o) => !o && onNewBill()}>
        <DialogContent title="Sale completed" description={outcome.result.replayed ? "This bill had already been saved; showing the saved invoice." : undefined}>
          <div className="flex items-center gap-3">
            <CheckCircle2 className="size-10 text-success" />
            <div>
              <div className="text-sm text-muted">Invoice</div>
              <div className="num text-lg font-semibold">{sale.invoice_number}</div>
            </div>
            <div className="ml-auto text-right">
              <div className="text-sm text-muted">Total</div>
              <div className="num text-lg font-semibold">{formatINR(sale.grand_total)}</div>
            </div>
          </div>
          {change.gt(0) ? (
            <div className="mt-4 rounded-md bg-success-soft px-4 py-3 text-center">
              <div className="text-sm text-success">Change to return</div>
              <div className="num text-2xl font-semibold text-success">{formatINR(change)}</div>
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="secondary" onClick={() => window.open(`/print/invoice/${sale.id}`, "_blank", "noopener")}><Printer /> Print</Button>
            <Button variant="secondary" asChild><a href={`/api/invoices/${sale.id}/pdf`} target="_blank" rel="noopener"><FileDown /> PDF</a></Button>
            <Button ref={newBillRef} onClick={onNewBill}>New bill</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onNewBill()}>
      <DialogContent title="Saved offline — not yet confirmed">
        <div className="flex items-center gap-3">
          <CloudOff className="size-10 text-warning" />
          <div className="text-sm">
            <p>The bill of <span className="num font-semibold">{formatINR(outcome.grandTotal)}</span> is saved on this device.</p>
            <p className="text-muted">It will be sent automatically when the connection returns. An invoice number is given only after the server confirms it.</p>
          </div>
        </div>
        <Notice tone="warning" className="mt-4">
          Reference <span className="num font-medium">{outcome.txnId.slice(0, 8).toUpperCase()}</span>. If the server rejects it (for example, the stock was sold elsewhere), it will appear under Pending with the reason.
        </Notice>
        <DialogFooter>
          <Button variant="secondary" onClick={() => window.open(`/print/provisional/${outcome.txnId}`, "_blank", "noopener")}><Printer /> Provisional receipt</Button>
          <Button ref={newBillRef} onClick={onNewBill}>New bill</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
