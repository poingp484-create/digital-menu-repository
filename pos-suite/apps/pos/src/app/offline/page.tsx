"use client";
import { useEffect, useState } from "react";
import { listQueue } from "@/lib/offline/db";

/**
 * Shown by the service worker when a page other than Billing is opened without a
 * connection. Static: it needs no session and no server.
 */
export default function OfflinePage() {
  const [pending, setPending] = useState<number | null>(null);
  useEffect(() => {
    listQueue().then((q) => setPending(q.filter((i) => i.status !== "rejected").length)).catch(() => setPending(null));
    const back = () => window.location.reload();
    window.addEventListener("online", back);
    return () => window.removeEventListener("online", back);
  }, []);
  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas p-6">
      <div className="w-full max-w-md rounded-lg border border-line bg-surface p-6">
        <h1 className="text-lg font-semibold text-ink">You are offline</h1>
        <p className="mt-2 text-sm text-ink-2">
          This page needs a connection. Billing keeps working offline: bills are saved on this device and sent
          automatically when the connection returns.
        </p>
        {pending ? (
          <p className="mt-3 rounded-md border border-warning/25 bg-warning-soft px-3 py-2 text-sm text-warning">
            {pending} bill{pending === 1 ? " is" : "s are"} waiting on this device to be sent.
          </p>
        ) : null}
        <div className="mt-5 flex gap-2">
          <a href="/billing" className="inline-flex h-9 items-center rounded-md bg-accent px-4 text-sm font-medium text-white hover:bg-accent-hover">Open billing</a>
          <button type="button" onClick={() => window.location.reload()} className="inline-flex h-9 items-center rounded-md border border-line-strong bg-surface px-4 text-sm font-medium text-ink hover:bg-canvas">Try again</button>
        </div>
        <p className="mt-4 text-xs text-muted">This page reloads by itself when the connection comes back.</p>
      </div>
    </main>
  );
}
