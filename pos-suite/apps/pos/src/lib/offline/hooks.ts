"use client";
import { useCallback, useEffect, useState } from "react";
import { listQueue, type QueuedSale } from "./db";
import { onQueueChanged, syncQueue } from "./sync";

export function useOnline() {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    setOnline(navigator.onLine);
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, []);
  return online;
}

export function useQueue(userId: string) {
  const [items, setItems] = useState<QueuedSale[]>([]);
  const refresh = useCallback(async () => {
    try {
      setItems((await listQueue()).filter((i) => i.user_id === userId));
    } catch {
      setItems([]);
    }
  }, [userId]);
  useEffect(() => {
    void refresh();
    const off = onQueueChanged(() => void refresh());
    return () => { off(); };
  }, [refresh]);
  return { items, pending: items.filter((i) => i.status !== "rejected"), rejected: items.filter((i) => i.status === "rejected"), refresh };
}

/** Background sync: on reconnect, on start, and every 30 s while items are pending. */
export function useBackgroundSync(userId: string) {
  const online = useOnline();
  const [last, setLast] = useState<{ at: number; confirmed: number; rejected: number } | null>(null);
  const run = useCallback(async () => {
    if (!navigator.onLine) return;
    const r = await syncQueue(userId);
    if (r.confirmed || r.rejected) setLast({ at: Date.now(), confirmed: r.confirmed, rejected: r.rejected });
  }, [userId]);
  useEffect(() => {
    if (online) void run();
    const t = setInterval(() => void run(), 30_000);
    return () => clearInterval(t);
  }, [online, run]);
  return { online, run, last };
}
