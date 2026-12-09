"use client";
import Link from "next/link";
import { useEffect } from "react";
import { toast } from "sonner";
import { CloudOff, RefreshCw, Wifi, AlertTriangle } from "lucide-react";
import { useBackgroundSync, useQueue } from "@/lib/offline/hooks";
import { useSession } from "./session-context";
import { cn } from "@/lib/utils";

export function ConnectionStatus() {
  const s = useSession();
  const { online, run, last } = useBackgroundSync(s.user.id);
  const { pending, rejected } = useQueue(s.user.id);

  useEffect(() => {
    if (!last) return;
    if (last.confirmed) toast.success(`${last.confirmed} offline bill${last.confirmed > 1 ? "s" : ""} confirmed by the server`);
    if (last.rejected) toast.error(`${last.rejected} offline bill${last.rejected > 1 ? "s were" : " was"} rejected — review in Billing › Pending`);
  }, [last]);

  return (
    <div className="flex items-center gap-2 text-[12.5px]">
      {rejected.length > 0 ? (
        <Link href="/billing?panel=pending" className="flex items-center gap-1 rounded-md bg-danger-soft px-2 py-1 font-medium text-danger">
          <AlertTriangle className="size-3.5" /> {rejected.length} rejected
        </Link>
      ) : null}
      {pending.length > 0 ? (
        <button onClick={() => void run()} className="flex items-center gap-1 rounded-md bg-warning-soft px-2 py-1 font-medium text-warning" title="Sync now">
          <RefreshCw className="size-3.5" /> {pending.length} pending
        </button>
      ) : null}
      <span
        className={cn("flex items-center gap-1 rounded-md px-2 py-1", online ? "text-success" : "bg-danger text-white")}
        role="status"
        aria-live="polite"
      >
        {online ? <Wifi className="size-3.5" /> : <CloudOff className="size-3.5" />}
        <span className="hidden sm:inline">{online ? "Online" : "Offline"}</span>
      </span>
    </div>
  );
}
