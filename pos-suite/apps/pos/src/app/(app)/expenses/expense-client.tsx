"use client";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { formatDateTime, formatINR, ymdString } from "@pos-suite/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Notice } from "@/components/ui/page";
import { ActionMenu, MenuItem } from "@/components/ui/dropdown";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useAction } from "@/lib/use-action";

const AMOUNT_RE = /^\d{0,9}(\.\d{0,2})?$/;
const METHODS = [
  { value: "cash", label: "Cash" }, { value: "upi", label: "UPI" }, { value: "card", label: "Card" },
  { value: "bank_transfer", label: "Bank transfer" }, { value: "cheque", label: "Cheque" }, { value: "other", label: "Other" },
];
const RECEIPT_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
const MAX_RECEIPT = 5 * 1024 * 1024;

interface Expense {
  id: string; title: string; category_id: string; amount: string; expense_date: string; payment_method: string;
  description: string; receipt_path: string | null; status: string; paid_from_drawer: boolean; version: number;
}

async function uploadReceipt(tenantId: string, file: File): Promise<string | null> {
  if (!RECEIPT_TYPES.includes(file.type)) { toast.error("Receipt must be a JPG, PNG, WEBP image or a PDF."); return null; }
  if (file.size > MAX_RECEIPT) { toast.error("Receipt must be 5 MB or smaller."); return null; }
  const ext = file.type === "application/pdf" ? "pdf" : file.type.split("/")[1];
  const path = `${tenantId}/${crypto.randomUUID()}.${ext}`;
  const { error } = await supabaseBrowser().storage.from("expense-receipts").upload(path, file, { contentType: file.type, upsert: false });
  if (error) { toast.error("Receipt upload failed. Try again."); return null; }
  return path;
}

function ExpenseFields({ v, set, categories, allowDrawer, hasOpenShift }: {
  v: Partial<Expense> & { paid_from_drawer?: boolean }; set: (p: Partial<Expense>) => void;
  categories: { id: string; name: string }[]; allowDrawer: boolean; hasOpenShift: boolean;
}) {
  const today = ymdString(new Date());
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Title" htmlFor="et" className="sm:col-span-2"><Input id="et" required maxLength={120} value={v.title ?? ""} onChange={(e) => set({ title: e.target.value })} /></Field>
      <Field label="Category" htmlFor="ec">
        <Select id="ec" required value={v.category_id ?? ""} onChange={(e) => set({ category_id: e.target.value })}>
          <option value="" disabled>Choose…</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
      </Field>
      <Field label="Amount" htmlFor="ea"><Input id="ea" className="num" inputMode="decimal" required value={v.amount ?? ""} onChange={(e) => AMOUNT_RE.test(e.target.value) && set({ amount: e.target.value })} /></Field>
      <Field label="Date" htmlFor="ed"><Input id="ed" type="date" required max={today} value={v.expense_date ?? today} onChange={(e) => set({ expense_date: e.target.value })} /></Field>
      <Field label="Paid by" htmlFor="em">
        <Select id="em" value={v.payment_method ?? "cash"} disabled={v.paid_from_drawer} onChange={(e) => set({ payment_method: e.target.value })}>
          {METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
        </Select>
      </Field>
      {allowDrawer ? (
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={!!v.paid_from_drawer} disabled={!hasOpenShift}
            onChange={(e) => set({ paid_from_drawer: e.target.checked, ...(e.target.checked ? { payment_method: "cash" } : {}) })} />
          Paid from my cash drawer {hasOpenShift ? "" : "(start a shift first)"}
        </label>
      ) : null}
      <Field label="Notes" htmlFor="en" className="sm:col-span-2"><Textarea id="en" maxLength={1000} value={v.description ?? ""} onChange={(e) => set({ description: e.target.value })} /></Field>
    </div>
  );
}

export function ExpenseForm({ categories, tenantId, hasOpenShift }: { categories: { id: string; name: string }[]; tenantId: string; hasOpenShift: boolean }) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState<Partial<Expense>>({});
  const [file, setFile] = useState<File | null>(null);
  const { run, pending } = useAction();
  const [uploading, setUploading] = useState(false);
  return (
    <>
      <Button onClick={() => { setV({ payment_method: "cash", expense_date: ymdString(new Date()) }); setFile(null); setOpen(true); }} disabled={!categories.length}>Record expense</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title="Record expense">
          <form className="space-y-4" onSubmit={async (e) => {
            e.preventDefault();
            let receipt_path: string | null = null;
            if (file) {
              setUploading(true);
              receipt_path = await uploadReceipt(tenantId, file);
              setUploading(false);
              if (!receipt_path) return;
            }
            const r = await run(() => supabaseBrowser().rpc("expense_create", { p: { ...v, receipt_path } as never }), { success: "Expense recorded" });
            if (r.ok) setOpen(false);
          }}>
            <ExpenseFields v={v} set={(p) => setV({ ...v, ...p })} categories={categories} allowDrawer hasOpenShift={hasOpenShift} />
            <Field label="Receipt (optional)" htmlFor="er" hint="JPG, PNG, WEBP or PDF, up to 5 MB">
              <Input id="er" type="file" accept={RECEIPT_TYPES.join(",")} className="h-auto py-1.5" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            </Field>
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={pending || uploading || !v.title?.trim() || !v.category_id || !v.amount || Number(v.amount) <= 0}>{uploading ? "Uploading…" : "Save"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function ExpenseRowActions({ expense, categories, manage, tenantId }: { expense: Expense; categories: { id: string; name: string }[]; manage: boolean; tenantId: string }) {
  const [mode, setMode] = useState<"edit" | "void" | "history" | null>(null);
  async function viewReceipt() {
    if (!expense.receipt_path) return;
    const { data, error } = await supabaseBrowser().storage.from("expense-receipts").createSignedUrl(expense.receipt_path, 120);
    if (error || !data) return toast.error("Could not open the receipt.");
    window.open(data.signedUrl, "_blank", "noopener");
  }
  const active = expense.status === "active";
  if (!expense.receipt_path && !manage) return null;
  return (
    <>
      <ActionMenu label={`Actions for ${expense.title}`}>
        {expense.receipt_path ? <MenuItem onSelect={viewReceipt}>View receipt</MenuItem> : null}
        {manage && active ? <MenuItem onSelect={() => setMode("edit")}>Edit</MenuItem> : null}
        {manage && expense.version > 1 ? <MenuItem onSelect={() => setMode("history")}>Edit history</MenuItem> : null}
        {manage && active ? <MenuItem danger onSelect={() => setMode("void")}>Void</MenuItem> : null}
      </ActionMenu>
      {mode === "edit" ? <EditDialog expense={expense} categories={categories} tenantId={tenantId} onClose={() => setMode(null)} /> : null}
      {mode === "void" ? <VoidDialog id={expense.id} title={expense.title} onClose={() => setMode(null)} /> : null}
      {mode === "history" ? <HistoryDialog id={expense.id} categories={categories} onClose={() => setMode(null)} /> : null}
    </>
  );
}

function EditDialog({ expense, categories, tenantId, onClose }: { expense: Expense; categories: { id: string; name: string }[]; tenantId: string; onClose: () => void }) {
  const [v, setV] = useState<Partial<Expense>>({ ...expense });
  const [file, setFile] = useState<File | null>(null);
  const { run, pending } = useAction();
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Edit expense" description="The previous version is kept in the edit history.">
        <form className="space-y-4" onSubmit={async (e) => {
          e.preventDefault();
          const patch: Record<string, unknown> = {};
          for (const k of ["title", "category_id", "amount", "expense_date", "payment_method", "description"] as const) {
            if (v[k] !== expense[k]) patch[k] = v[k];
          }
          if (file) {
            const p = await uploadReceipt(tenantId, file);
            if (!p) return;
            patch.receipt_path = p;
          }
          if (!Object.keys(patch).length) return onClose();
          const r = await run(() => supabaseBrowser().rpc("expense_update", { p_id: expense.id, p: patch as never }), { success: "Expense updated" });
          if (r.ok) onClose();
        }}>
          {expense.paid_from_drawer ? <Notice tone="info">Paid from a cash drawer: the amount cannot change once that shift is closed; void and re-record instead.</Notice> : null}
          <ExpenseFields v={v} set={(p) => setV({ ...v, ...p })} categories={categories} allowDrawer={false} hasOpenShift={false} />
          <Field label={expense.receipt_path ? "Replace receipt" : "Add receipt"} htmlFor="err">
            <Input id="err" type="file" accept={RECEIPT_TYPES.join(",")} className="h-auto py-1.5" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </Field>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={pending}>Save changes</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function VoidDialog({ id, title, onClose }: { id: string; title: string; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const { run, pending } = useAction();
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`Void “${title}”`} description="Voided expenses stay on record and are excluded from totals.">
        <form className="space-y-4" onSubmit={async (e) => {
          e.preventDefault();
          const r = await run(() => supabaseBrowser().rpc("expense_void", { p_id: id, p_reason: reason.trim() }), { success: "Expense voided" });
          if (r.ok) onClose();
        }}>
          <Field label="Reason" htmlFor="vr"><Textarea id="vr" required minLength={3} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
            <Button type="submit" variant="danger" disabled={pending || reason.trim().length < 3}>Void expense</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function HistoryDialog({ id, categories, onClose }: { id: string; categories: { id: string; name: string }[]; onClose: () => void }) {
  const [rows, setRows] = useState<{ version: number; data: Record<string, unknown>; changed_at: string }[] | null>(null);
  useEffect(() => {
    void supabaseBrowser().from("expense_revisions").select("version, data, changed_at").eq("expense_id", id).order("version")
      .then(({ data }) => setRows((data ?? []) as never));
  }, [id]);
  const cat = (cid: unknown) => categories.find((c) => c.id === cid)?.name ?? "";
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent wide title="Edit history" description="Each entry is the expense as it was before a change.">
        {rows === null ? <p className="text-sm text-muted">Loading…</p> : rows.length === 0 ? <p className="text-sm text-muted">No earlier versions.</p> : (
          <ul className="divide-y divide-line rounded-md border border-line text-sm">
            {rows.map((r) => (
              <li key={r.version} className="px-3 py-2">
                <div className="flex justify-between"><span className="font-medium">Version {r.version}</span><span className="text-muted">changed {formatDateTime(r.changed_at)}</span></div>
                <div className="text-ink-2">
                  {String(r.data.title)} · {cat(r.data.category_id)} · <span className="num">{formatINR(r.data.amount as number)}</span> · {String(r.data.expense_date)} · {String(r.data.payment_method)}
                  {r.data.description ? <div className="text-muted">{String(r.data.description)}</div> : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function CategoryManager({ categories, tenantId }: { categories: { id: string; name: string; employee_allowed: boolean; active: boolean }[]; tenantId: string }) {
  const [name, setName] = useState("");
  const { run, pending } = useAction();
  const sb = supabaseBrowser();
  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>Expense categories</CardTitle>
        <form className="flex gap-2" onSubmit={async (e) => {
          e.preventDefault();
          const r = await run(() => sb.from("expense_categories").insert({ tenant_id: tenantId, name: name.trim() }), { success: "Category added" });
          if (r.ok) setName("");
        }}>
          <Input className="h-8 w-48" placeholder="New category" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} aria-label="New category name" />
          <Button size="sm" type="submit" disabled={pending || !name.trim()}>Add</Button>
        </form>
      </CardHeader>
      <ul className="divide-y divide-line text-sm">
        {categories.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center gap-4 px-4 py-2">
            <span className={`flex-1 ${c.active ? "" : "text-muted line-through"}`}>{c.name}</span>
            <label className="flex items-center gap-2 text-[13px] text-ink-2">
              <input type="checkbox" className="size-4" checked={c.employee_allowed} disabled={pending}
                onChange={(e) => run(() => sb.from("expense_categories").update({ employee_allowed: e.target.checked }).eq("id", c.id))} />
              Employees may record
            </label>
            <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(() => sb.from("expense_categories").update({ active: !c.active }).eq("id", c.id))}>
              {c.active ? "Retire" : "Restore"}
            </Button>
          </li>
        ))}
      </ul>
    </Card>
  );
}
