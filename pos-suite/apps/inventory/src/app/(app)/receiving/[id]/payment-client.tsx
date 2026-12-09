"use client";
import { useState } from "react";
import { formatINR, isValidMoney } from "@pos-suite/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useAction } from "@/lib/use-action";

export function RecordPaymentButton({ receiptId, due, today }: { receiptId: string; due: number; today: string }) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(due.toFixed(2));
  const [method, setMethod] = useState("bank_transfer");
  const [reference, setReference] = useState("");
  const [paidOn, setPaidOn] = useState(today);
  const [note, setNote] = useState("");
  const { run, pending } = useAction();
  const amtOk = isValidMoney(amount) && Number(amount) > 0 && Number(amount) <= due;
  const ok = amtOk && !!paidOn && paidOn <= today;
  return (
    <>
      <Button onClick={() => setOpen(true)}>Record payment</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title="Record payment to supplier" description={`Still to pay: ${formatINR(due)}. This records a payment made outside the system; it does not move money.`}>
          <form className="grid gap-3 sm:grid-cols-2" onSubmit={async (e) => {
            e.preventDefault();
            if (!ok) return;
            const r = await run(() => supabaseBrowser().rpc("goods_receipt_record_payment", { p_goods_receipt_id: receiptId, p_amount: Number(amount), p_method: method, p_reference: reference.trim(), p_paid_on: paidOn, p_note: note.trim() }), { success: "Payment recorded" });
            if (r.ok) setOpen(false);
          }}>
            <Field label="Amount (₹)" htmlFor="pay-amt" error={amount && !amtOk ? `Up to ${formatINR(due)}` : undefined}><Input id="pay-amt" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.trim())} /></Field>
            <Field label="Paid on" htmlFor="pay-date"><Input id="pay-date" type="date" max={today} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} /></Field>
            <Field label="Method" htmlFor="pay-method">
              <Select id="pay-method" value={method} onChange={(e) => setMethod(e.target.value)}>
                <option value="bank_transfer">Bank transfer</option><option value="upi">UPI</option><option value="cash">Cash</option><option value="cheque">Cheque</option><option value="card">Card</option><option value="other">Other</option>
              </Select>
            </Field>
            <Field label="Reference" htmlFor="pay-ref" hint="UTR, cheque no., etc."><Input id="pay-ref" maxLength={80} value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
            <Field label="Note" htmlFor="pay-note" className="sm:col-span-2"><Textarea id="pay-note" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
            <div className="sm:col-span-2"><DialogFooter><Button type="submit" disabled={!ok || pending}>Record payment</Button></DialogFooter></div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
