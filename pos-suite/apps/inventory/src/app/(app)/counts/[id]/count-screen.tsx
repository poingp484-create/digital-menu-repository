"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CloudOff, RefreshCw } from "lucide-react";
import { ERROR_MESSAGES, formatDateTime, formatQty, isValidQuantity, toApiError } from "@pos-suite/shared";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/input";
import { Notice } from "@/components/ui/page";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Table, TD, TH, THead, TR } from "@/components/ui/table";
import { ProductPicker, type PickedProduct } from "@/components/inventory/product-picker";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useAction } from "@/lib/use-action";
import { applyResults, countQueue, deviceId, latestByProduct, type QueuedEntry, type ServerResult } from "@/lib/count-queue";

export interface CountItem {
  id: string; product_id: string; sku: string; barcode: string | null; name: string; unit: string; allow_fractional_qty: boolean;
  counted_qty: number | null; system_qty: number | null; variance: number | null; counted_at: string | null; counted_by: string | null;
  conflict: boolean; explanation: string | null; status: string;
}
type Filter = "all" | "todo" | "diff" | "conflict" | "unsynced";
const MAX_ROWS = 300;

export function CountScreen({ countId, status, items, canCount, canManage }: { countId: string; status: string; items: CountItem[]; canCount: boolean; canManage: boolean }) {
  const router = useRouter();
  const [queue, setQueue] = useState<QueuedEntry[]>([]);
  const [online, setOnline] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [resolveItem, setResolveItem] = useState<CountItem | null>(null);
  const [submitOpen, setSubmitOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const inputs = useRef(new Map<string, HTMLInputElement>());
  const syncLock = useRef(false);

  const reload = useCallback(async () => setQueue(await countQueue.list(countId)), [countId]);

  const flush = useCallback(async () => {
    if (syncLock.current || !navigator.onLine) return;
    const pending = (await countQueue.list(countId)).filter((e) => e.state === "pending");
    if (!pending.length) return;
    syncLock.current = true; setSyncing(true);
    try {
      for (let i = 0; i < pending.length; i += 200) {
        const batch = pending.slice(i, i + 200);
        const { data, error } = await supabaseBrowser().rpc("stock_count_record", {
          p_count_id: countId, p_entries: batch.map(({ entry_id, product_id, counted_qty, counted_at, device_id }) => ({ entry_id, product_id, counted_qty, counted_at, device_id })),
        });
        if (error) {
          const e = toApiError(error);
          // The whole count is closed or unknown: every entry for it is rejected (kept, visible).
          if (["COUNT_NOT_OPEN", "NOT_FOUND", "PERMISSION_DENIED"].includes(e.code)) {
            await countQueue.put(batch.map((x) => ({ ...x, state: "rejected" as const, reason: e.message })));
            toast.error(`${batch.length} entr${batch.length === 1 ? "y was" : "ies were"} not recorded: ${e.message}`);
          }
          break;    // network or server trouble: leave the rest queued and retry later
        }
        const res = applyResults(batch, (data ?? []) as unknown as ServerResult[]);
        await countQueue.remove(res.done);
        await countQueue.put(res.rejected);
        if (res.conflicts.length) toast.warning(`${res.conflicts.length} product(s) were counted differently by someone else. Settle them before submitting.`);
        if (res.rejected.length) toast.error(`${res.rejected.length} entr${res.rejected.length === 1 ? "y was" : "ies were"} refused. See “Not synced”.`);
      }
    } catch { /* offline mid-way: entries stay queued */ }
    finally {
      syncLock.current = false; setSyncing(false);
      await reload();
      if (navigator.onLine) router.refresh();   // a refresh that fails offline would reload the page
    }
  }, [countId, reload, router]);

  useEffect(() => {
    setOnline(navigator.onLine);
    void reload().then(() => flush());
    const on = () => { setOnline(true); void flush(); };
    const off = () => setOnline(false);
    window.addEventListener("online", on); window.addEventListener("offline", off);
    const t = setInterval(() => void flush(), 30_000);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); clearInterval(t); };
  }, [reload, flush]);

  const queued = useMemo(() => latestByProduct(queue), [queue]);
  const rejected = queue.filter((e) => e.state === "rejected");
  const pendingCount = queue.filter((e) => e.state === "pending").length;

  async function record(item: CountItem) {
    const v = (drafts[item.id] ?? "").trim();
    if (!isValidQuantity(v, item.allow_fractional_qty) || Number(v) < 0) {
      toast.error(item.allow_fractional_qty ? "Enter a quantity of 0 or more (up to 3 decimals)." : "Enter whole units (0 or more).");
      return;
    }
    const entry: QueuedEntry = { entry_id: crypto.randomUUID(), count_id: countId, product_id: item.product_id, counted_qty: Number(v),
      counted_at: new Date().toISOString(), device_id: deviceId(), state: "pending" };
    await countQueue.add(entry);     // saved on the device first: nothing is lost if the network drops now
    setDrafts((d) => { const n = { ...d }; delete n[item.id]; return n; });
    await reload();
    void flush();
  }

  function onPick(p: PickedProduct) {
    const it = items.find((i) => i.product_id === p.id);
    if (!it) { toast.error(`${p.name} is not part of this count.`); return; }
    setFilter("all"); setSearch("");
    setTimeout(() => { const el = inputs.current.get(it.id); el?.focus(); el?.select(); el?.scrollIntoView({ block: "center" }); }, 50);
  }

  const counted = items.filter((i) => i.counted_qty !== null).length;
  const conflicts = items.filter((i) => i.conflict);
  const diffs = items.filter((i) => i.variance !== null && i.variance !== 0);
  const term = search.trim().toLowerCase();
  const visible = items.filter((i) => {
    if (term && !(`${i.name} ${i.sku} ${i.barcode ?? ""}`.toLowerCase().includes(term))) return false;
    switch (filter) {
      case "todo": return i.counted_qty === null && !queued.has(i.product_id);
      case "diff": return i.variance !== null && i.variance !== 0;
      case "conflict": return i.conflict;
      case "unsynced": return queued.has(i.product_id);
      default: return true;
    }
  });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span>Counted <b className="num">{counted}</b> of <b className="num">{items.length}</b></span>
        <div className="h-2 w-40 overflow-hidden rounded bg-line" aria-hidden><div className="h-full bg-accent" style={{ width: `${items.length ? (counted / items.length) * 100 : 0}%` }} /></div>
        {diffs.length ? <span className="text-warning">{diffs.length} with differences</span> : null}
        {conflicts.length ? <span className="text-danger">{conflicts.length} conflicts</span> : null}
        <span className="ml-auto flex items-center gap-2">
          {!online ? <Badge tone="warning"><CloudOff className="size-3" /> offline: entries saved on this device</Badge> : null}
          {pendingCount ? <Badge tone="info">{pendingCount} waiting to sync</Badge> : null}
          {pendingCount ? <Button size="sm" variant="secondary" disabled={syncing || !online} onClick={() => void flush()}><RefreshCw className={syncing ? "animate-spin" : ""} /> Sync now</Button> : null}
        </span>
      </div>

      {status === "submitted" ? <Notice tone="info">Submitted. Some differences are waiting for approval; stock changes for those products only when approved.</Notice> : null}
      {status === "completed" ? <Notice tone="success">Completed. Differences were applied to stock as count corrections in the ledger.</Notice> : null}
      {status === "cancelled" ? <Notice tone="warning">Cancelled. Nothing in stock was changed by this count.</Notice> : null}
      {rejected.length ? (
        <Notice tone="danger">
          {rejected.length} entr{rejected.length === 1 ? "y" : "ies"} on this device {rejected.length === 1 ? "was" : "were"} refused by the server and not recorded:
          <ul className="mt-1 list-disc pl-5">{rejected.map((e) => <li key={e.entry_id}>{items.find((i) => i.product_id === e.product_id)?.name ?? "Unknown product"}: {formatQty(e.counted_qty)}. {(e.reason && ERROR_MESSAGES[e.reason]) ?? e.reason}</li>)}</ul>
          <Button size="sm" variant="secondary" className="mt-2" onClick={async () => { await countQueue.remove(rejected.map((e) => e.entry_id)); await reload(); }}>I have noted these: remove from this device</Button>
        </Notice>
      ) : null}

      <Card>
        <CardHeader className="flex-wrap gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {canCount ? <ProductPicker onPick={onPick} trackedOnly placeholder="Scan a barcode to jump to its line" autoFocus /> : null}
            <Input aria-label="Filter lines" placeholder="Filter lines" value={search} onChange={(e) => setSearch(e.target.value)} className="h-9 w-48" />
          </div>
          <div className="flex flex-wrap gap-1" role="tablist" aria-label="Show">
            {([["all", `All ${items.length}`], ["todo", "Not counted"], ["diff", `Differences ${diffs.length}`], ["conflict", `Conflicts ${conflicts.length}`], ["unsynced", `Not synced ${queued.size}`]] as [Filter, string][]).map(([k, l]) => (
              <button key={k} role="tab" aria-selected={filter === k} onClick={() => setFilter(k)} className={`rounded px-2 py-1 text-xs ${filter === k ? "bg-accent text-white" : "border border-line hover:bg-canvas"}`}>{l}</button>
            ))}
          </div>
        </CardHeader>
        <Table>
          <THead><tr><TH>Product</TH><TH className="text-right">Counted</TH><TH className="text-right">System at count time</TH><TH className="text-right">Difference</TH><TH>Counted by</TH><TH>Line</TH></tr></THead>
          <tbody>
            {visible.length === 0 ? <tr><td colSpan={6} className="px-3 py-6 text-center text-sm text-muted">Nothing to show.</td></tr> : null}
            {visible.slice(0, MAX_ROWS).map((i) => {
              const q = queued.get(i.product_id);
              return (
                <TR key={i.id} className={i.conflict ? "bg-danger-soft/40" : ""}>
                  <TD>{i.name}<div className="text-[12px] text-muted">{i.sku}{i.barcode ? ` · ${i.barcode}` : ""} · {i.unit}</div></TD>
                  <TD className="text-right">
                    {canCount ? (
                      <form className="flex items-center justify-end gap-1" onSubmit={(e) => { e.preventDefault(); void record(i); }}>
                        <Input ref={(el) => { if (el) inputs.current.set(i.id, el); else inputs.current.delete(i.id); }}
                          aria-label={`Counted quantity of ${i.name}`} inputMode="decimal" className="h-8 w-24 text-right"
                          placeholder={q ? formatQty(q.counted_qty) : i.counted_qty !== null ? formatQty(i.counted_qty) : ""}
                          value={drafts[i.id] ?? ""} onChange={(e) => setDrafts((d) => ({ ...d, [i.id]: e.target.value.trim() }))} />
                        <Button type="submit" size="sm" variant="secondary" disabled={!drafts[i.id]}>Save</Button>
                      </form>
                    ) : <span className="num">{i.counted_qty === null ? "—" : formatQty(i.counted_qty)}</span>}
                    {q ? <div className={`text-[11px] ${q.state === "rejected" ? "text-danger" : "text-info"}`}>{q.state === "rejected" ? "refused" : `${formatQty(q.counted_qty)} waiting to sync`}</div>
                      : canCount && i.counted_qty !== null ? <div className="text-[11px] text-muted">saved: {formatQty(i.counted_qty)}</div> : null}
                  </TD>
                  <TD className="num text-right text-ink-2">{i.system_qty === null ? "—" : formatQty(i.system_qty)}</TD>
                  <TD className={`num text-right font-medium ${i.variance === null || i.variance === 0 ? "" : i.variance < 0 ? "text-danger" : "text-success"}`}>
                    {i.variance === null ? "—" : `${i.variance > 0 ? "+" : ""}${formatQty(i.variance)}`}
                  </TD>
                  <TD className="text-ink-2">{i.counted_by ?? "—"}{i.counted_at ? <div className="text-[11px]">{formatDateTime(i.counted_at)}</div> : null}</TD>
                  <TD>
                    {i.conflict ? (canManage && status === "open" ? <Button size="sm" variant="danger" onClick={() => setResolveItem(i)}>Settle conflict</Button> : <Badge tone="danger">conflict</Badge>)
                      : <StatusBadge status={i.status} />}
                    {i.explanation ? <div className="max-w-48 truncate text-[11px] text-muted" title={i.explanation}>{i.explanation}</div> : null}
                  </TD>
                </TR>
              );
            })}
          </tbody>
        </Table>
        {visible.length > MAX_ROWS ? <p className="px-4 py-2 text-xs text-muted">Showing {MAX_ROWS} of {visible.length} lines. Scan or filter to find others.</p> : null}
      </Card>

      {status === "open" && canManage ? (
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={() => setCancelOpen(true)}>Cancel count</Button>
          <Button onClick={() => setSubmitOpen(true)} disabled={pendingCount > 0 || conflicts.length > 0 || counted === 0}
            title={pendingCount ? "Sync every entry first" : conflicts.length ? "Settle conflicts first" : counted === 0 ? "Count at least one product" : undefined}>Review and submit</Button>
        </div>
      ) : null}
      {status === "open" && !canManage && canCount ? <p className="text-right text-xs text-muted">The person who started this count, or an approver, submits it.</p> : null}

      {resolveItem ? <ResolveDialog item={resolveItem} onClose={() => setResolveItem(null)} /> : null}
      <SubmitDialog open={submitOpen} onOpenChange={setSubmitOpen} countId={countId} diffs={diffs} notCounted={items.length - counted} />
      <CancelDialog open={cancelOpen} onOpenChange={setCancelOpen} countId={countId} />
    </div>
  );
}

function ResolveDialog({ item, onClose }: { item: CountItem; onClose: () => void }) {
  const [entries, setEntries] = useState<{ counted_qty: number; counted_at: string; entered_by: string; device_id: string | null }[]>([]);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [qty, setQty] = useState("");
  const [note, setNote] = useState("");
  const { run, pending } = useAction();
  useEffect(() => {
    const sb = supabaseBrowser();
    void Promise.all([
      sb.from("stock_count_entries").select("counted_qty, counted_at, entered_by, device_id").eq("item_id", item.id).order("received_at"),
      sb.from("staff_directory").select("id, full_name"),
    ]).then(([e, s]) => { setEntries((e.data ?? []) as typeof entries); setNames(new Map((s.data ?? []).map((u) => [u.id as string, u.full_name as string]))); });
  }, [item.id]);
  const ok = isValidQuantity(qty, item.allow_fractional_qty) && note.trim().length >= 3;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`Settle conflict: ${item.name}`} description="Different people recorded different quantities. Nothing was overwritten. Recount and enter the correct figure.">
        <Table>
          <THead><tr><TH>Entered by</TH><TH>When</TH><TH className="text-right">Quantity</TH></tr></THead>
          <tbody>{entries.map((e, i) => <TR key={i}><TD>{names.get(e.entered_by) ?? "—"}</TD><TD className="text-ink-2">{formatDateTime(e.counted_at)}</TD><TD className="num text-right">{formatQty(e.counted_qty)}</TD></TR>)}</tbody>
        </Table>
        <form className="mt-3 space-y-3" onSubmit={async (e) => {
          e.preventDefault();
          if (!ok) return;
          const r = await run(() => supabaseBrowser().rpc("stock_count_resolve", { p_item_id: item.id, p_counted_qty: Number(qty), p_note: note.trim() }), { success: "Conflict settled" });
          if (r.ok) onClose();
        }}>
          <Field label={`Correct quantity (${item.unit})`} htmlFor="res-qty"><Input id="res-qty" inputMode="decimal" className="w-32" value={qty} onChange={(e) => setQty(e.target.value.trim())} autoFocus /></Field>
          <Field label="How was it settled?" htmlFor="res-note" hint="e.g. Recounted together"><Textarea id="res-note" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          <DialogFooter><Button type="submit" disabled={!ok || pending}>Save</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function SubmitDialog({ open, onOpenChange, countId, diffs, notCounted }: { open: boolean; onOpenChange: (o: boolean) => void; countId: string; diffs: CountItem[]; notCounted: number }) {
  const [expl, setExpl] = useState<Record<string, string>>({});
  const [serverMsg, setServerMsg] = useState<string | null>(null);
  const { run, pending } = useAction();
  const missing = diffs.filter((d) => (expl[d.id] ?? d.explanation ?? "").trim().length < 3);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Submit count" description="Products that match are closed. Differences become count corrections in the ledger, or go for approval if they exceed your limits." wide>
        {notCounted ? <Notice tone="warning" className="mb-3">{notCounted} product(s) were not counted. Their stock will not change.</Notice> : null}
        {diffs.length === 0 ? <p className="text-sm">Every counted product matches the system. Nothing will change.</p> : (
          <div className="max-h-[50vh] space-y-2 overflow-auto">
            <p className="text-sm text-ink-2">Explain each difference (at least 3 characters):</p>
            {diffs.map((d) => (
              <Field key={d.id} label={`${d.name}: counted ${formatQty(d.counted_qty!)}, system ${formatQty(d.system_qty!)} (${d.variance! > 0 ? "+" : ""}${formatQty(d.variance!)})`} htmlFor={`ex-${d.id}`}>
                <Input id={`ex-${d.id}`} maxLength={500} value={expl[d.id] ?? d.explanation ?? ""} onChange={(e) => setExpl((x) => ({ ...x, [d.id]: e.target.value }))} placeholder="e.g. breakage not reported, miscount on delivery" />
              </Field>
            ))}
          </div>
        )}
        {serverMsg ? <Notice tone="danger" className="mt-3">{serverMsg}</Notice> : null}
        <DialogFooter>
          <Button disabled={pending || missing.length > 0} onClick={async () => {
            setServerMsg(null);
            const payload = Object.fromEntries(diffs.map((d) => [d.id, (expl[d.id] ?? d.explanation ?? "").trim()]));
            const r = await run(() => supabaseBrowser().rpc("stock_count_submit", { p_count_id: countId, p_explanations: payload }), { quietCodes: ["EXPLANATION_REQUIRED", "COUNT_CONFLICTS"] });
            if (!r.ok) {
              if (r.error.code === "EXPLANATION_REQUIRED" || r.error.code === "COUNT_CONFLICTS") setServerMsg(typeof r.error.details === "string" ? r.error.details : r.error.message);
              return;
            }
            const d = r.data as unknown as { status: string; applied: number; awaiting_approval: number; matched: number; not_counted: number };
            toast.success(`Count ${d.status === "completed" ? "completed" : "submitted"}: ${d.applied} corrected, ${d.matched} matched${d.awaiting_approval ? `, ${d.awaiting_approval} waiting for approval` : ""}.`);
            onOpenChange(false);
          }}>Submit count</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CancelDialog({ open, onOpenChange, countId }: { open: boolean; onOpenChange: (o: boolean) => void; countId: string }) {
  const [reason, setReason] = useState("");
  const { run, pending } = useAction();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Cancel count" description="Nothing in stock changes. Entries are kept for the record.">
        <form className="space-y-3" onSubmit={async (e) => {
          e.preventDefault();
          const r = await run(() => supabaseBrowser().rpc("stock_count_cancel", { p_count_id: countId, p_reason: reason.trim() }), { success: "Count cancelled" });
          if (r.ok) onOpenChange(false);
        }}>
          <Field label="Reason" htmlFor="cc-reason"><Textarea id="cc-reason" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></Field>
          <DialogFooter><Button type="submit" variant="danger" disabled={pending || reason.trim().length < 3}>Cancel count</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
