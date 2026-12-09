"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { ActionMenu, MenuItem } from "@/components/ui/dropdown";
import { Field, Textarea } from "@/components/ui/input";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useAction } from "@/lib/use-action";

export function PoStatusActions({ id, status, hasReceipts }: { id: string; status: string; hasReceipts: boolean }) {
  const [dialog, setDialog] = useState<"cancel" | "close" | null>(null);
  const [reason, setReason] = useState("");
  const { run, pending } = useAction();
  const act = (action: "order" | "cancel" | "close", msg: string) =>
    run(() => supabaseBrowser().rpc("purchase_order_set_status", { p_id: id, p_action: action, ...(action === "order" ? {} : { p_reason: reason.trim() }) }), { success: msg });

  const canCancel = status === "draft" || (status === "ordered" && !hasReceipts);
  const canClose = status === "partially_received" || (status === "ordered" && hasReceipts);
  if (status !== "draft" && !canCancel && !canClose) return null;
  return (
    <>
      {status === "draft" ? <Button disabled={pending} onClick={() => act("order", "Order placed. Stock will increase when the goods are received.")}>Place order</Button> : null}
      {canCancel || canClose ? (
        <ActionMenu label="More order actions">
          {canClose ? <MenuItem onSelect={() => { setReason(""); setDialog("close"); }}>Close (nothing more expected)…</MenuItem> : null}
          {canCancel ? <MenuItem danger onSelect={() => { setReason(""); setDialog("cancel"); }}>Cancel order…</MenuItem> : null}
        </ActionMenu>
      ) : null}
      <Dialog open={dialog !== null} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent title={dialog === "close" ? "Close purchase order" : "Cancel purchase order"}
          description={dialog === "close" ? "Use this when the supplier will not send the remaining quantity. Received stock is not affected." : "The order will not be received. Nothing in stock changes."}>
          <form className="space-y-3" onSubmit={async (e) => {
            e.preventDefault();
            const r = await act(dialog!, dialog === "close" ? "Order closed" : "Order cancelled");
            if (r.ok) setDialog(null);
          }}>
            <Field label="Reason" htmlFor="po-reason"><Textarea id="po-reason" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></Field>
            <DialogFooter><Button type="submit" variant={dialog === "cancel" ? "danger" : "primary"} disabled={pending || reason.trim().length < 3}>{dialog === "close" ? "Close order" : "Cancel order"}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
