"use client";
import { useState } from "react";
import { toast } from "sonner";
import { RefreshCw } from "lucide-react";
import { formatDateTime, formatINR } from "@pos-suite/shared";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Notice } from "@/components/ui/page";
import { useSession } from "@/components/shell/session-context";
import { useOnline, useQueue } from "@/lib/offline/hooks";
import { dismissRejected, syncQueue } from "@/lib/offline/sync";

/** Bills saved on this device that the server has not confirmed, and bills it rejected. */
export function PendingPanel({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const s = useSession();
  const online = useOnline();
  const q = useQueue(s.user.id);
  const [syncing, setSyncing] = useState(false);

  async function syncNow() {
    setSyncing(true);
    try {
      const r = await syncQueue(s.user.id);
      if (r.confirmed) toast.success(`${r.confirmed} bill${r.confirmed === 1 ? "" : "s"} confirmed`);
      if (r.rejected) toast.error(`${r.rejected} bill${r.rejected === 1 ? " was" : "s were"} rejected — see below`);
      if (!r.confirmed && !r.rejected && r.remaining) toast.message("Still waiting for the connection.");
    } finally {
      setSyncing(false);
    }
  }

  async function dismiss(id: string) {
    if (!confirm("Remove this rejected bill from this device? It stays recorded on the server for review.")) return;
    await dismissRejected(id);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent wide title="Pending bills on this device" description="Bills saved while offline, waiting for server confirmation.">
        <div className="mb-3 flex items-center justify-between">
          <span className="text-sm text-muted">{q.pending.length} waiting · {q.rejected.length} rejected</span>
          <Button size="sm" variant="secondary" disabled={!online || syncing || q.pending.length === 0} onClick={syncNow}>
            <RefreshCw className={syncing ? "animate-spin" : undefined} /> Sync now
          </Button>
        </div>
        {q.items.length === 0 ? <p className="py-6 text-center text-sm text-muted">Nothing pending. Every bill from this device is confirmed.</p> : null}
        <ul className="divide-y divide-line rounded-md border border-line">
          {q.items.map((i) => (
            <li key={i.client_txn_id} className="flex flex-wrap items-center gap-3 px-3 py-2.5 text-sm">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="num font-medium">{i.client_txn_id.slice(0, 8).toUpperCase()}</span>
                  {i.status === "rejected" ? <Badge tone="danger">rejected</Badge> : i.status === "syncing" ? <Badge tone="info">sending</Badge> : <Badge tone="warning">waiting</Badge>}
                </div>
                <div className="text-[12px] text-muted">
                  {formatDateTime(i.created_at)} · {i.preview.item_count} item{i.preview.item_count === 1 ? "" : "s"}
                  {i.attempts ? ` · ${i.attempts} attempt${i.attempts === 1 ? "" : "s"}` : ""}
                </div>
                {i.last_error && i.status === "rejected" ? <Notice tone="danger" className="mt-1.5 py-1.5">{i.last_error.message}</Notice> : null}
                {i.last_error && i.status !== "rejected" && i.last_error.code !== "NETWORK" ? <p className="mt-1 text-[12px] text-warning">Last try: {i.last_error.message}</p> : null}
              </div>
              <span className="num font-semibold">{formatINR(i.preview.grand_total)}</span>
              <Button size="sm" variant="ghost" onClick={() => window.open(`/print/provisional/${i.client_txn_id}`, "_blank", "noopener")}>Receipt</Button>
              {i.status === "rejected" ? <Button size="sm" variant="danger-outline" onClick={() => dismiss(i.client_txn_id)}>Dismiss</Button> : null}
            </li>
          ))}
        </ul>
        {q.rejected.length ? (
          <p className="mt-3 text-[12px] text-muted">
            A rejected bill was not recorded as a sale and did not change stock. If the customer has already paid, settle the difference and inform a manager; the rejection is listed in Alerts.
          </p>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
