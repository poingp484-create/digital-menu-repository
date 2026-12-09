"use client";
import { useEffect, useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { dec, formatINR, r2 } from "@pos-suite/shared";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Notice } from "@/components/ui/page";
import type { PaymentMethod } from "./use-catalog";

export interface PaymentLine { method: string; amount: string; tendered?: string; reference?: string }

const AMOUNT_RE = /^\d{0,9}(\.\d{0,2})?$/;

/**
 * Collects payment for a bill. Supports split payments; the sum of the lines must
 * equal the bill total exactly (the server checks this again). For cash, the
 * amount tendered may exceed the amount applied and the change is shown.
 */
export function PaymentDialog({ open, onOpenChange, total, methods, submitting, onConfirm }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  total: string;
  methods: PaymentMethod[];
  submitting: boolean;
  onConfirm: (lines: PaymentLine[]) => void;
}) {
  const defaultMethod = methods.find((m) => m.kind === "cash")?.code ?? methods[0]?.code ?? "cash";
  const [lines, setLines] = useState<PaymentLine[]>([]);

  useEffect(() => {
    if (open) setLines([{ method: defaultMethod, amount: r2(total).toFixed(2), tendered: "" }]);
  }, [open, total, defaultMethod]);

  const methodOf = (code: string) => methods.find((m) => m.code === code);
  const paid = useMemo(() => lines.reduce((a, l) => a.plus(dec(l.amount || 0)), dec(0)), [lines]);
  const remaining = dec(total).minus(paid);

  const problems: string[] = [];
  if (!remaining.isZero()) problems.push(remaining.gt(0) ? `${formatINR(remaining)} still to collect.` : `Payments exceed the total by ${formatINR(remaining.abs())}.`);
  lines.forEach((l, i) => {
    const m = methodOf(l.method);
    if (dec(l.amount || 0).lte(0)) problems.push(`Line ${i + 1}: enter an amount.`);
    if (m?.requires_reference && !l.reference?.trim()) problems.push(`${m.name}: enter the reference / transaction id.`);
    if (m?.kind === "cash" && l.tendered && dec(l.tendered).lt(dec(l.amount || 0))) problems.push("Cash received is less than the cash amount.");
  });
  if (new Set(lines.map((l) => l.method)).size !== lines.length) problems.push("Use each payment method once.");

  const change = lines.reduce((a, l) => (methodOf(l.method)?.kind === "cash" && l.tendered ? a.plus(dec(l.tendered).minus(dec(l.amount || 0))) : a), dec(0));

  const set = (i: number, patch: Partial<PaymentLine>) => setLines((prev) => prev.map((l, j) => (i === j ? { ...l, ...patch } : l)));
  const addLine = () => {
    const unused = methods.find((m) => !lines.some((l) => l.method === m.code));
    if (!unused) return;
    setLines([...lines, { method: unused.code, amount: remaining.gt(0) ? remaining.toFixed(2) : "", tendered: "" }]);
  };

  const confirm = () => {
    if (problems.length || submitting) return;
    onConfirm(lines.map((l) => ({
      method: l.method,
      amount: dec(l.amount).toFixed(2),
      ...(l.tendered && methodOf(l.method)?.kind === "cash" ? { tendered: dec(l.tendered).toFixed(2) } : {}),
      ...(l.reference?.trim() ? { reference: l.reference.trim() } : {}),
    })));
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !submitting && onOpenChange(o)}>
      <DialogContent title="Payment" description={`Bill total ${formatINR(total)}`}>
        <form onSubmit={(e) => { e.preventDefault(); confirm(); }} className="space-y-3">
          {methods.length === 0 ? <Notice tone="danger">No payment methods are set up. Ask an administrator.</Notice> : null}
          {lines.map((l, i) => {
            const m = methodOf(l.method);
            return (
              <div key={i} className="rounded-md border border-line p-3">
                <div className="flex gap-2">
                  <Select className="w-40" value={l.method} aria-label="Payment method" onChange={(e) => set(i, { method: e.target.value })}>
                    {methods.map((pm) => <option key={pm.code} value={pm.code}>{pm.name}</option>)}
                  </Select>
                  <Input className="num flex-1 text-right" inputMode="decimal" aria-label="Amount" value={l.amount} autoFocus={i === 0}
                    onChange={(e) => AMOUNT_RE.test(e.target.value) && set(i, { amount: e.target.value })} />
                  {lines.length > 1 ? (
                    <Button type="button" variant="ghost" size="icon" aria-label="Remove payment" onClick={() => setLines(lines.filter((_, j) => j !== i))}><Trash2 /></Button>
                  ) : null}
                </div>
                {m?.kind === "cash" ? (
                  <div className="mt-2 flex items-center gap-2">
                    <span className="w-40 text-[13px] text-muted">Cash received</span>
                    <Input className="num flex-1 text-right" inputMode="decimal" placeholder="optional" aria-label="Cash received" value={l.tendered ?? ""}
                      onChange={(e) => AMOUNT_RE.test(e.target.value) && set(i, { tendered: e.target.value })} />
                  </div>
                ) : null}
                {m && m.kind !== "cash" ? (
                  <div className="mt-2 flex items-center gap-2">
                    <span className="w-40 text-[13px] text-muted">Reference {m.requires_reference ? "" : "(optional)"}</span>
                    <Input className="flex-1" aria-label="Payment reference" value={l.reference ?? ""} maxLength={80}
                      onChange={(e) => set(i, { reference: e.target.value })} />
                  </div>
                ) : null}
              </div>
            );
          })}
          {lines.length < methods.length ? (
            <Button type="button" variant="secondary" size="sm" onClick={addLine}><Plus /> Split payment</Button>
          ) : null}

          <dl className="num space-y-1 rounded-md bg-canvas px-3 py-2 text-sm">
            <div className="flex justify-between"><dt className="text-muted">Total</dt><dd className="font-semibold">{formatINR(total)}</dd></div>
            <div className="flex justify-between"><dt className="text-muted">Paid</dt><dd>{formatINR(paid)}</dd></div>
            {change.gt(0) ? <div className="flex justify-between text-base"><dt className="font-medium">Change to return</dt><dd className="font-semibold text-success">{formatINR(change)}</dd></div> : null}
          </dl>
          {problems.length ? <Notice tone="warning">{problems[0]}</Notice> : null}
          <DialogFooter>
            <Button type="button" variant="secondary" disabled={submitting} onClick={() => onOpenChange(false)}>Back</Button>
            <Button type="submit" size="lg" disabled={!!problems.length || submitting || methods.length === 0}>
              {submitting ? "Saving…" : `Complete sale ${formatINR(total)}`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
