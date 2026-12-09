"use client";
import { useState } from "react";
import { toast } from "sonner";
import { formatINR } from "@pos-suite/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/input";
import { Notice } from "@/components/ui/page";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useAction } from "@/lib/use-action";

const AMOUNT_RE = /^\d{0,9}(\.\d{0,2})?$/;

/** Withdrawal / deposit / close for an open shift (cash.manage). */
export function CashActions({ shiftId, employee, expected, allowClose }: { shiftId: string; employee: string; expected: number; allowClose: boolean }) {
  const [mode, setMode] = useState<"withdrawal" | "deposit" | "close" | null>(null);
  return (
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="secondary" onClick={() => setMode("withdrawal")}>Withdraw cash</Button>
      <Button size="sm" variant="secondary" onClick={() => setMode("deposit")}>Add cash</Button>
      {allowClose ? <Button size="sm" variant="danger-outline" onClick={() => setMode("close")}>Close shift</Button> : null}
      {mode === "withdrawal" || mode === "deposit" ? <MovementDialog shiftId={shiftId} type={mode} employee={employee} expected={expected} onClose={() => setMode(null)} /> : null}
      {mode === "close" ? <CloseDialog shiftId={shiftId} employee={employee} expected={expected} onClose={() => setMode(null)} /> : null}
    </div>
  );
}

function MovementDialog({ shiftId, type, employee, expected, onClose }: { shiftId: string; type: "withdrawal" | "deposit"; employee: string; expected: number; onClose: () => void }) {
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const { run, pending } = useAction();
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={type === "withdrawal" ? "Withdraw cash from drawer" : "Add cash to drawer"} description={`${employee}’s drawer · expected now ${formatINR(expected)}`}>
        <form className="space-y-4" onSubmit={async (e) => {
          e.preventDefault();
          const r = await run(() => supabaseBrowser().rpc("cash_record_movement", { p_shift_id: shiftId, p_type: type, p_amount: Number(amount), p_reason: reason.trim() }), { success: type === "withdrawal" ? "Withdrawal recorded" : "Deposit recorded" });
          if (r.ok) onClose();
        }}>
          <Field label="Amount" htmlFor="amt"><Input id="amt" className="num" inputMode="decimal" required value={amount} onChange={(e) => AMOUNT_RE.test(e.target.value) && setAmount(e.target.value)} /></Field>
          <Field label="Reason" htmlFor="rsn" hint="e.g. Moved to safe, bank deposit, change float"><Textarea id="rsn" required minLength={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={pending || !amount || Number(amount) <= 0 || reason.trim().length < 3}>Record</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CloseDialog({ shiftId, employee, expected, onClose }: { shiftId: string; employee: string; expected: number; onClose: () => void }) {
  const [counted, setCounted] = useState("");
  const [explanation, setExplanation] = useState("");
  const [needExpl, setNeedExpl] = useState(false);
  const { run, pending } = useAction();
  const diff = counted === "" ? null : Number(counted) - expected;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`Close ${employee}’s shift`} description={`Expected cash ${formatINR(expected)}`}>
        <form className="space-y-4" onSubmit={async (e) => {
          e.preventDefault();
          const r = await run(() => supabaseBrowser().rpc("shift_close", { p_shift_id: shiftId, p_counted_cash: Number(counted), p_explanation: explanation, p_note: "Closed by manager" }), { quietCodes: ["EXPLANATION_REQUIRED"] });
          if (r.ok) { toast.success("Shift closed"); onClose(); }
          else if (r.error.code === "EXPLANATION_REQUIRED") setNeedExpl(true);
        }}>
          <Field label="Counted cash" htmlFor="cc"><Input id="cc" className="num" inputMode="decimal" required value={counted} disabled={needExpl} onChange={(e) => AMOUNT_RE.test(e.target.value) && setCounted(e.target.value)} /></Field>
          {diff !== null ? <p className={`num text-sm ${diff < 0 ? "text-danger" : diff > 0 ? "text-warning" : "text-success"}`}>Difference {diff > 0 ? "+" : ""}{formatINR(diff)}</p> : null}
          {needExpl ? (
            <>
              <Notice tone="warning">The difference is above the allowed tolerance. Explain it; it then needs approval.</Notice>
              <Field label="Explanation" htmlFor="ex"><Textarea id="ex" value={explanation} onChange={(e) => setExplanation(e.target.value)} /></Field>
            </>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={pending || counted === "" || (needExpl && explanation.trim().length < 10)}>Close shift</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
