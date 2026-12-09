"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { authorizeRealtime, supabaseBrowser } from "@/lib/supabase/client";

type Table = "inventory" | "products" | "stock_counts" | "stock_count_items" | "sales";

/**
 * Re-renders the current server page when any of the given tables change (POS sales, receipts,
 * other users). The page re-reads through the same permission checks, so nothing extra is exposed.
 */
export function LiveRefresh({ tables, filter, label = "Live" }: { tables: Table[]; filter?: { table: Table; column: string; value: string }; label?: string }) {
  const router = useRouter();
  const [status, setStatus] = useState<"connecting" | "live" | "offline">("connecting");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const key = tables.join(",") + (filter ? `:${filter.table}.${filter.column}=${filter.value}` : "");

  useEffect(() => {
    const sb = supabaseBrowser();
    let ch: RealtimeChannel | null = null;
    let cancelled = false;
    // Never refresh while offline: Next.js turns a failed refresh into a full page load, which
    // would replace a page that works offline (stock counting) with the browser's error page.
    // Changes missed meanwhile are picked up by one refresh when the connection returns.
    const bump = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => { if (navigator.onLine) router.refresh(); }, 600);
    };
    window.addEventListener("online", bump);
    void (async () => {
      await authorizeRealtime(sb).catch(() => undefined);
      if (cancelled) return;
      let c = sb.channel(`live-${key}-${Math.random().toString(36).slice(2, 8)}`);
      for (const t of key.split(":")[0].split(",") as Table[]) {
        const f = filter && filter.table === t ? `${filter.column}=eq.${filter.value}` : undefined;
        c = c.on("postgres_changes", { event: "*", schema: "public", table: t, ...(f ? { filter: f } : {}) }, bump);
      }
      // The server reports a refused subscription (e.g. permissions) after the join succeeds.
      c = c.on("system", {}, (m: { status?: string }) => { if (m?.status === "error") setStatus("offline"); });
      ch = c.subscribe((s) => setStatus(s === "SUBSCRIBED" ? "live" : s === "CLOSED" || s === "CHANNEL_ERROR" || s === "TIMED_OUT" ? "offline" : "connecting"));
    })();
    return () => {
      cancelled = true; window.removeEventListener("online", bump);
      if (timer.current) clearTimeout(timer.current);
      if (ch) void sb.removeChannel(ch);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, router]);

  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted" role="status" title={status === "live" ? "Updates automatically when stock changes in the POS or here." : "Not receiving live updates; reload to see changes."}>
      <span className={`size-2 rounded-full ${status === "live" ? "bg-success" : status === "offline" ? "bg-danger" : "bg-warning"}`} aria-hidden />
      {status === "live" ? label : status === "offline" ? "Not live: reload for changes" : "Connecting…"}
    </span>
  );
}
