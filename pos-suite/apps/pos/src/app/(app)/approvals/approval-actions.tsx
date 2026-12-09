"use client";
import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useAction } from "@/lib/use-action";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Field, Textarea } from "@/components/ui/input";

/**
 * Approve / reject one request. The database enforces who may decide (no self-approval
 * except the owner; permission changes owner-only) and applies the change atomically.
 */
export function ApprovalActions({ id, summary, isCash, blockedReason }: { id: string; summary: string; isCash: boolean; blockedReason?: string }) {
  const [mode, setMode] = useState<"approve" | "reject" | null>(null);
  const [note, setNote] = useState("");
  const { run, pending } = useAction();
  if (blockedReason) return <p className="text-xs text-muted">{blockedReason}</p>;
  const close = () => { setMode(null); setNote(""); };
  const rejecting = mode === "reject";
  return (
    <div className="flex gap-2">
      <Button size="sm" onClick={() => setMode("approve")}>Approve</Button>
      <Button size="sm" variant="secondary" onClick={() => setMode("reject")}>{isCash ? "Dispute" : "Reject"}</Button>
      <Dialog open={mode !== null} onOpenChange={(o) => !o && close()}>
        <DialogContent
          title={rejecting ? (isCash ? "Dispute the explanation" : "Reject request") : "Approve request"}
          description={summary}
        >
          <form className="space-y-4" onSubmit={async (e) => {
            e.preventDefault();
            const r = await run(
              () => supabaseBrowser().rpc("approval_decide", { p_request_id: id, p_approve: !rejecting, p_note: note.trim() || undefined }),
              { success: rejecting ? (isCash ? "Marked as disputed" : "Request rejected") : "Approved and applied" },
            );
            if (r.ok) close();
          }}>
            {isCash && rejecting ? (
              <p className="text-sm text-ink-2">The cash difference stays on record and the shift is marked as disputed. Nothing is deleted.</p>
            ) : null}
            {isCash && !rejecting ? (
              <p className="text-sm text-ink-2">Approving accepts the explanation. The difference stays on record in reconciliation.</p>
            ) : null}
            <Field label={rejecting ? "Reason (required)" : "Note (optional)"} htmlFor="an">
              <Textarea id="an" required={rejecting} minLength={rejecting ? 3 : undefined} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={close}>Back</Button>
              <Button type="submit" variant={rejecting ? "danger" : "primary"} disabled={pending || (rejecting && note.trim().length < 3)}>
                {rejecting ? (isCash ? "Mark disputed" : "Reject") : "Approve"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
