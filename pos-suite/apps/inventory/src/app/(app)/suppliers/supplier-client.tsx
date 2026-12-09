"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Plus } from "lucide-react";
import { GST_STATES } from "@pos-suite/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useAction } from "@/lib/use-action";
import { useSession } from "@/components/shell/session-context";

export interface SupplierInput {
  id?: string; name: string; contact_person: string; phone: string; email: string; address: string;
  state_code: string; gstin: string; notes: string; active: boolean;
}
const EMPTY: SupplierInput = { name: "", contact_person: "", phone: "", email: "", address: "", state_code: "", gstin: "", notes: "", active: true };
const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/;

export function validateSupplier(v: SupplierInput): Partial<Record<keyof SupplierInput, string>> {
  const e: Partial<Record<keyof SupplierInput, string>> = {};
  if (!v.name.trim()) e.name = "Required";
  if (v.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.email)) e.email = "Not a valid email";
  if (v.phone && !/^[0-9+\-\s]{6,20}$/.test(v.phone)) e.phone = "6–20 digits";
  if (v.gstin && !GSTIN_RE.test(v.gstin)) e.gstin = "15-character GSTIN, e.g. 29ABCDE1234F1Z5";
  if (v.gstin && v.state_code && v.gstin.slice(0, 2) !== v.state_code) e.gstin = "The first two digits must match the state";
  return e;
}

function SupplierDialog({ open, onOpenChange, initial }: { open: boolean; onOpenChange: (o: boolean) => void; initial?: SupplierInput }) {
  const { user } = useSession();
  const router = useRouter();
  const [v, setV] = useState<SupplierInput>(initial ?? EMPTY);
  const [touched, setTouched] = useState(false);
  const { run, pending } = useAction();
  const errors = validateSupplier(v);
  const set = (k: keyof SupplierInput) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setV((x) => ({ ...x, [k]: k === "gstin" ? e.target.value.toUpperCase().trim() : e.target.value }));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (Object.keys(errors).length) return;
    const values = {
      name: v.name.trim(), contact_person: v.contact_person.trim(), phone: v.phone.trim(), email: v.email.trim(), address: v.address.trim(),
      state_code: v.state_code || (v.gstin ? v.gstin.slice(0, 2) : null), gstin: v.gstin || null, notes: v.notes.trim(), active: v.active,
    };
    const sb = supabaseBrowser();
    if (initial?.id) {
      const r = await run(() => sb.from("suppliers").update(values).eq("id", initial.id!), { success: "Supplier saved" });
      if (r.ok) onOpenChange(false);
    } else {
      const r = await run(() => sb.from("suppliers").insert({ ...values, tenant_id: user.tenant_id }).select("id").single(), { success: "Supplier added", refresh: false });
      const created = r.ok ? (r.data as unknown as { id: string } | null) : null;
      if (created) { onOpenChange(false); setV(EMPTY); router.push(`/suppliers/${created.id}`); }
    }
  }
  const err = (k: keyof SupplierInput) => (touched ? errors[k] : undefined);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={initial?.id ? "Edit supplier" : "New supplier"} wide>
        <form onSubmit={save} className="grid gap-3 sm:grid-cols-2">
          <Field label="Name" htmlFor="s-name" error={err("name")} className="sm:col-span-2"><Input id="s-name" maxLength={200} value={v.name} onChange={set("name")} autoFocus /></Field>
          <Field label="Contact person" htmlFor="s-contact"><Input id="s-contact" maxLength={120} value={v.contact_person} onChange={set("contact_person")} /></Field>
          <Field label="Phone" htmlFor="s-phone" error={err("phone")}><Input id="s-phone" inputMode="tel" maxLength={20} value={v.phone} onChange={set("phone")} /></Field>
          <Field label="Email" htmlFor="s-email" error={err("email")}><Input id="s-email" type="email" maxLength={200} value={v.email} onChange={set("email")} /></Field>
          <Field label="State" htmlFor="s-state">
            <Select id="s-state" value={v.state_code} onChange={set("state_code")}>
              <option value="">Not set</option>
              {GST_STATES.map((st) => <option key={st.code} value={st.code}>{st.code} · {st.name}</option>)}
            </Select>
          </Field>
          <Field label="GSTIN" htmlFor="s-gstin" error={err("gstin")} hint="Optional"><Input id="s-gstin" maxLength={15} value={v.gstin} onChange={set("gstin")} /></Field>
          <Field label="Address" htmlFor="s-address" className="sm:col-span-2"><Textarea id="s-address" rows={2} maxLength={500} value={v.address} onChange={set("address")} /></Field>
          <Field label="Notes" htmlFor="s-notes" className="sm:col-span-2"><Textarea id="s-notes" rows={2} maxLength={2000} value={v.notes} onChange={set("notes")} /></Field>
          {initial?.id ? (
            <label className="flex items-center gap-2 text-sm sm:col-span-2">
              <input type="checkbox" checked={v.active} onChange={(e) => setV((x) => ({ ...x, active: e.target.checked }))} />
              Active (archived suppliers cannot be used on new orders or receipts)
            </label>
          ) : null}
          <div className="sm:col-span-2"><DialogFooter><Button type="submit" disabled={pending}>Save</Button></DialogFooter></div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function NewSupplierButton() {
  const [open, setOpen] = useState(false);
  return <><Button onClick={() => setOpen(true)}><Plus /> New supplier</Button><SupplierDialog open={open} onOpenChange={setOpen} /></>;
}

export function EditSupplierButton({ supplier }: { supplier: SupplierInput }) {
  const [open, setOpen] = useState(false);
  return <><Button variant="secondary" onClick={() => setOpen(true)}><Pencil /> Edit</Button><SupplierDialog open={open} onOpenChange={setOpen} initial={supplier} /></>;
}
