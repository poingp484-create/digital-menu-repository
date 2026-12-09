"use client";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { formatINR } from "@pos-suite/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/page";
import { supabaseBrowser } from "@/lib/supabase/client";
import { messageFor } from "@/lib/errors";

type State =
  | { step: "idle" }
  | { step: "waiting"; id: string; amount: string }
  | { step: "approved"; id: string; amount: string }
  | { step: "rejected"; note: string | null };

/**
 * A discount above the allowed percentage needs a manager's approval. The cashier
 * requests it with a reason; a manager approves it from Approvals (any device).
 * This panel watches the request and, once approved, attaches it to the bill.
 * The server re-checks that the approval is approved, unused, the cashier's own,
 * and covers the discount actually given.
 */
export function DiscountApproval({ discountTotal, percent, threshold, approvalId, onApproved, highlight, online }: {
  discountTotal: string; percent: string; threshold: string;
  approvalId: string | null; onApproved: (id: string | null) => void; highlight: boolean; online: boolean;
}) {
  const [state, setState] = useState<State>({ step: "idle" });
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  // If the discount changes after approval, the approval no longer applies (parent clears approvalId).
  useEffect(() => {
    if (!approvalId && state.step === "approved") setState({ step: "idle" });
  }, [approvalId, state.step]);

  useEffect(() => {
    if (state.step !== "waiting") return;
    const sb = supabaseBrowser();
    let stop = false;
    const check = async () => {
      const { data } = await sb.from("approval_requests").select("status, decision_note, amount").eq("id", state.id).maybeSingle();
      if (stop || !data) return;
      if (data.status === "approved") {
        setState({ step: "approved", id: state.id, amount: state.amount });
        onApproved(state.id);
        toast.success("Discount approved");
      } else if (data.status === "rejected" || data.status === "cancelled") {
        setState({ step: "rejected", note: data.decision_note });
      }
    };
    void check();
    const t = setInterval(check, 4000);
    return () => { stop = true; clearInterval(t); };
  }, [state, onApproved]);

  async function request() {
    setBusy(true);
    const { data, error } = await supabaseBrowser().rpc("discount_request", {
      p_max_discount_amount: Number(discountTotal),
      p_reason: reason.trim(),
      p_cart_summary: { discount_percent: percent },
    });
    setBusy(false);
    if (error) return toast.error(messageFor(error));
    const row = data as { id: string };
    setState({ step: "waiting", id: row.id, amount: discountTotal });
  }

  async function cancel() {
    if (state.step !== "waiting") return;
    await supabaseBrowser().rpc("approval_cancel", { p_request_id: state.id });
    setState({ step: "idle" });
  }

  if (state.step === "approved" && approvalId) {
    return <Notice tone="success">Discount of {formatINR(state.amount)} approved by a manager.</Notice>;
  }
  return (
    <div className={`space-y-2 rounded-md border p-3 ${highlight ? "border-warning" : "border-line"}`}>
      <p className="text-[13px] text-warning">
        Discount is {percent}% of the bill (limit {threshold}%). A manager must approve it.
      </p>
      {state.step === "waiting" ? (
        <div className="flex items-center justify-between gap-2 text-[13px]">
          <span className="text-muted">Waiting for approval of {formatINR(state.amount)}…</span>
          <Button size="sm" variant="ghost" onClick={cancel}>Withdraw</Button>
        </div>
      ) : (
        <>
          {state.step === "rejected" ? <Notice tone="danger">Rejected{state.note ? `: ${state.note}` : ""}. Reduce the discount or ask again.</Notice> : null}
          <div className="flex gap-2">
            <Input className="h-8" placeholder="Reason for the discount" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} aria-label="Reason for the discount" />
            <Button size="sm" disabled={busy || !online || reason.trim().length < 3} onClick={request}>Ask approval</Button>
          </div>
          {!online ? <p className="text-[12px] text-muted">Approvals need a connection.</p> : null}
        </>
      )}
    </div>
  );
}
