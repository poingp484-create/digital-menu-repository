"use client";
import { useState } from "react";
import { toast } from "sonner";
import { GST_STATES, ROLE_LABELS, type AppRole, type Database } from "@pos-suite/shared";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useAction } from "@/lib/use-action";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Table, TD, TH, THead, TR } from "@/components/ui/table";

type Business = Database["public"]["Tables"]["business_profiles"]["Row"];
type Settings = Database["public"]["Tables"]["tenant_settings"]["Row"];
type Register = { id: string; name: string; active: boolean; location_id: string };
type Method = { id: string; code: string; name: string; kind: string; requires_reference: boolean; active: boolean; sort_order: number };

const GSTIN = /^[0-9]{2}[A-Z0-9]{13}$/;
const PREFIX = /^[A-Z0-9]{1,5}$/;

function Check({ id, label, hint, defaultChecked, name }: { id: string; label: string; hint?: string; defaultChecked: boolean; name: string }) {
  return (
    <label htmlFor={id} className="flex items-start gap-2.5 text-sm">
      <input id={id} name={name} type="checkbox" defaultChecked={defaultChecked} className="mt-0.5 size-4 accent-[var(--color-accent)]" />
      <span><span className="font-medium text-ink">{label}</span>{hint ? <span className="block text-xs text-muted">{hint}</span> : null}</span>
    </label>
  );
}

export function BusinessForm({ b, canEdit }: { b: Business; canEdit: boolean }) {
  const { run, pending } = useAction();
  const [registered, setRegistered] = useState(b.gst_registered);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <Card>
      <CardHeader><CardTitle>Business profile</CardTitle><span className="text-xs text-muted">Printed on invoices</span></CardHeader>
      <CardBody>
        <form className="grid gap-4 md:grid-cols-2" onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const v = (k: string) => String(f.get(k) ?? "").trim();
          const gstin = v("gstin").toUpperCase();
          const stateCode = v("state_code");
          if (registered && !GSTIN.test(gstin)) return setProblem("Enter a valid 15-character GSTIN.");
          if (registered && gstin.slice(0, 2) !== stateCode) return setProblem(`The GSTIN starts with ${gstin.slice(0, 2)}, but the state code is ${stateCode}. They must match.`);
          if (!PREFIX.test(v("invoice_prefix")) || !PREFIX.test(v("credit_note_prefix"))) return setProblem("Prefixes are 1 to 5 capital letters or digits.");
          if (v("invoice_prefix") === v("credit_note_prefix")) return setProblem("Invoice and credit note prefixes must differ.");
          setProblem(null);
          await run(() => supabaseBrowser().from("business_profiles").update({
            legal_name: v("legal_name"), display_name: v("display_name"),
            address_line1: v("address_line1"), address_line2: v("address_line2"), city: v("city"),
            state_code: stateCode, state: GST_STATES.find((s) => s.code === stateCode)?.name ?? "", postal_code: v("postal_code"),
            phone: v("phone"), email: v("email"),
            gst_registered: registered, gstin: registered ? gstin : null,
            invoice_prefix: v("invoice_prefix"), credit_note_prefix: v("credit_note_prefix"),
            round_to_rupee: f.get("round_to_rupee") === "on", invoice_footer: v("invoice_footer"),
          }).eq("tenant_id", b.tenant_id).select("id").single(), { success: "Business profile saved" });
        }}>
          <fieldset disabled={!canEdit || pending} className="contents">
            <Field label="Legal name" htmlFor="bl"><Input id="bl" name="legal_name" required maxLength={200} defaultValue={b.legal_name} /></Field>
            <Field label="Shop name (shown in the app)" htmlFor="bd"><Input id="bd" name="display_name" required maxLength={200} defaultValue={b.display_name} /></Field>
            <Field label="Address line 1" htmlFor="ba1"><Input id="ba1" name="address_line1" maxLength={200} defaultValue={b.address_line1} /></Field>
            <Field label="Address line 2" htmlFor="ba2"><Input id="ba2" name="address_line2" maxLength={200} defaultValue={b.address_line2} /></Field>
            <Field label="City" htmlFor="bc"><Input id="bc" name="city" maxLength={100} defaultValue={b.city} /></Field>
            <Field label="State" htmlFor="bs" hint="Decides CGST + SGST (same state) or IGST (other state).">
              <Select id="bs" name="state_code" defaultValue={b.state_code}>
                {GST_STATES.map((s) => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}
              </Select>
            </Field>
            <Field label="PIN code" htmlFor="bp"><Input id="bp" name="postal_code" inputMode="numeric" maxLength={10} defaultValue={b.postal_code} /></Field>
            <Field label="Phone" htmlFor="bph"><Input id="bph" name="phone" maxLength={20} defaultValue={b.phone} /></Field>
            <Field label="Email" htmlFor="be"><Input id="be" name="email" type="email" maxLength={200} defaultValue={b.email} /></Field>
            <div className="md:col-span-2 grid gap-3 rounded-md border border-line p-3 md:grid-cols-2">
              <label className="flex items-center gap-2.5 text-sm md:col-span-2">
                <input type="checkbox" checked={registered} onChange={(e) => setRegistered(e.target.checked)} className="size-4 accent-[var(--color-accent)]" />
                <span className="font-medium">Registered under GST</span>
                <span className="text-xs text-muted">Registered businesses issue tax invoices; others issue bills of supply without GST.</span>
              </label>
              {registered ? (
                <Field label="GSTIN" htmlFor="bg"><Input id="bg" name="gstin" required maxLength={15} className="uppercase" defaultValue={b.gstin ?? ""} /></Field>
              ) : null}
            </div>
            <Field label="Invoice number prefix" htmlFor="bip" hint="E.g. INV → INV2627-000001"><Input id="bip" name="invoice_prefix" required maxLength={5} className="uppercase" defaultValue={b.invoice_prefix} /></Field>
            <Field label="Credit note prefix" htmlFor="bcp"><Input id="bcp" name="credit_note_prefix" required maxLength={5} className="uppercase" defaultValue={b.credit_note_prefix} /></Field>
            <div className="md:col-span-2"><Check id="br" name="round_to_rupee" label="Round bill totals to the nearest rupee" hint="The round-off is shown on the invoice." defaultChecked={b.round_to_rupee} /></div>
            <Field label="Invoice footer" htmlFor="bf" className="md:col-span-2"><Textarea id="bf" name="invoice_footer" maxLength={500} defaultValue={b.invoice_footer} /></Field>
          </fieldset>
          {problem ? <p role="alert" className="text-sm text-danger md:col-span-2">{problem}</p> : null}
          <div className="flex items-center justify-between gap-3 md:col-span-2">
            <p className="text-xs text-muted">Changes apply to invoices issued from now on. Invoices already issued keep the details they were issued with.</p>
            {canEdit ? <Button type="submit" disabled={pending}>Save profile</Button> : null}
          </div>
        </form>
      </CardBody>
    </Card>
  );
}

export function BillingRules({ s, canEdit }: { s: Settings; canEdit: boolean }) {
  const { run, pending } = useAction();
  return (
    <Card>
      <CardHeader><CardTitle>Billing rules</CardTitle></CardHeader>
      <CardBody>
        <form className="grid gap-4 md:grid-cols-3" onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const num = (k: string) => Number(f.get(k));
          await run(() => supabaseBrowser().from("tenant_settings").update({
            discount_approval_percent: num("discount_approval_percent"),
            refund_approval_amount: num("refund_approval_amount"),
            cash_discrepancy_threshold: num("cash_discrepancy_threshold"),
            require_shift_for_billing: f.get("require_shift_for_billing") === "on",
            require_approval_permission_changes: f.get("require_approval_permission_changes") === "on",
            offline_billing_enabled: f.get("offline_billing_enabled") === "on",
            offline_stock_policy: String(f.get("offline_stock_policy")),
          }).eq("tenant_id", s.tenant_id).select("tenant_id").single(), { success: "Billing rules saved" });
        }}>
          <fieldset disabled={!canEdit || pending} className="contents">
            <Field label="Discount needing approval (%)" htmlFor="sd" hint="Discounts above this share of the bill need a manager.">
              <Input id="sd" name="discount_approval_percent" type="number" min={0} max={100} step="0.01" required defaultValue={s.discount_approval_percent} />
            </Field>
            <Field label="Managers may refund without a second approval up to (₹)" htmlFor="sr" hint="Applies to refunds and cancellations. 0 = always needs a second person. The owner never needs approval; cashiers always do.">
              <Input id="sr" name="refund_approval_amount" type="number" min={0} step="0.01" required defaultValue={s.refund_approval_amount} />
            </Field>
            <Field label="Cash difference tolerance (₹)" htmlFor="sc" hint="Larger differences at shift close need an explanation and approval.">
              <Input id="sc" name="cash_discrepancy_threshold" type="number" min={0} step="0.01" required defaultValue={s.cash_discrepancy_threshold} />
            </Field>
            <div className="grid gap-3 md:col-span-3 md:grid-cols-2">
              <Check id="s1" name="require_shift_for_billing" label="Require an open shift to bill" hint="Every bill is then tied to a counted cash drawer." defaultChecked={s.require_shift_for_billing} />
              <Check id="s2" name="require_approval_permission_changes" label="Permission changes by admins need the owner’s approval" defaultChecked={s.require_approval_permission_changes} />
              <Check id="s3" name="offline_billing_enabled" label="Allow billing while offline" hint="Bills are saved on the device and synced when the connection returns." defaultChecked={s.offline_billing_enabled} />
              <Field label="When offline, sell" htmlFor="s4">
                <Select id="s4" name="offline_stock_policy" defaultValue={s.offline_stock_policy}>
                  <option value="known_stock_only">Only items the device last saw in stock</option>
                  <option value="allow_unknown">Any item (the server may reject on sync)</option>
                </Select>
              </Field>
            </div>
          </fieldset>
          {canEdit ? <div className="md:col-span-3 flex justify-end"><Button type="submit" disabled={pending}>Save rules</Button></div> : null}
        </form>
      </CardBody>
    </Card>
  );
}

export function Registers({ rows, tenantId, locationId, canEdit }: { rows: Register[]; tenantId: string; locationId: string; canEdit: boolean }) {
  const { run, pending } = useAction();
  const [name, setName] = useState("");
  const [rename, setRename] = useState<Register | null>(null);
  const [newName, setNewName] = useState("");
  return (
    <Card>
      <CardHeader><CardTitle>Counters</CardTitle><span className="text-xs text-muted">Each counter has its own cash drawer; one open shift per counter.</span></CardHeader>
      <Table>
        <THead><tr><TH>Name</TH><TH>Status</TH>{canEdit ? <TH /> : null}</tr></THead>
        <tbody>
          {rows.map((r) => (
            <TR key={r.id}>
              <TD className="font-medium">{r.name}</TD>
              <TD>{r.active ? <Badge tone="success">active</Badge> : <Badge>inactive</Badge>}</TD>
              {canEdit ? (
                <TD className="text-right">
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="ghost" onClick={() => { setRename(r); setNewName(r.name); }}>Rename</Button>
                    <Button size="sm" variant="secondary" disabled={pending}
                      onClick={() => run(() => supabaseBrowser().from("registers").update({ active: !r.active }).eq("id", r.id).select("id").single(),
                        { success: r.active ? "Counter deactivated" : "Counter activated" })}>
                      {r.active ? "Deactivate" : "Activate"}
                    </Button>
                  </div>
                </TD>
              ) : null}
            </TR>
          ))}
        </tbody>
      </Table>
      {canEdit ? (
        <form className="flex flex-wrap items-end gap-2 border-t border-line p-4" onSubmit={async (e) => {
          e.preventDefault();
          const r = await run(() => supabaseBrowser().from("registers").insert({ tenant_id: tenantId, location_id: locationId, name: name.trim() }).select("id").single(),
            { success: "Counter added" });
          if (r.ok) setName("");
        }}>
          <Field label="New counter" htmlFor="rn"><Input id="rn" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="Counter 3" /></Field>
          <Button type="submit" disabled={pending || !name.trim()}>Add counter</Button>
        </form>
      ) : null}
      <Dialog open={!!rename} onOpenChange={(o) => !o && setRename(null)}>
        <DialogContent title="Rename counter">
          <form className="space-y-4" onSubmit={async (e) => {
            e.preventDefault();
            const r = await run(() => supabaseBrowser().from("registers").update({ name: newName.trim() }).eq("id", rename!.id).select("id").single(), { success: "Counter renamed" });
            if (r.ok) setRename(null);
          }}>
            <Field label="Name" htmlFor="rr"><Input id="rr" required maxLength={80} value={newName} onChange={(e) => setNewName(e.target.value)} /></Field>
            <DialogFooter><Button type="button" variant="secondary" onClick={() => setRename(null)}>Back</Button><Button type="submit" disabled={pending || !newName.trim()}>Save</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

export function PaymentMethods({ rows, tenantId, canEdit }: { rows: Method[]; tenantId: string; canEdit: boolean }) {
  const { run, pending } = useAction();
  const [form, setForm] = useState({ name: "", kind: "upi", requires_reference: false });
  const code = form.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 20);
  return (
    <Card>
      <CardHeader><CardTitle>Payment methods</CardTitle><span className="text-xs text-muted">Shown on the payment screen in this order. Methods are never deleted, only switched off.</span></CardHeader>
      <Table>
        <THead><tr><TH>Name</TH><TH>Type</TH><TH>Needs reference</TH><TH>Status</TH>{canEdit ? <TH /> : null}</tr></THead>
        <tbody>
          {rows.map((m) => (
            <TR key={m.id}>
              <TD className="font-medium">{m.name}<span className="ml-1 font-mono text-xs text-muted">{m.code}</span></TD>
              <TD className="capitalize">{m.kind}</TD>
              <TD>{m.requires_reference ? "Yes" : "No"}</TD>
              <TD>{m.active ? <Badge tone="success">active</Badge> : <Badge>off</Badge>}</TD>
              {canEdit ? (
                <TD className="text-right">
                  <Button size="sm" variant="secondary" disabled={pending || (m.kind === "cash" && m.active && rows.filter((x) => x.kind === "cash" && x.active).length === 1)}
                    title={m.kind === "cash" ? "Keep at least one cash method so drawer counts work" : undefined}
                    onClick={() => run(() => supabaseBrowser().from("payment_methods").update({ active: !m.active }).eq("id", m.id).select("id").single(),
                      { success: m.active ? "Method switched off" : "Method switched on" })}>
                    {m.active ? "Switch off" : "Switch on"}
                  </Button>
                </TD>
              ) : null}
            </TR>
          ))}
        </tbody>
      </Table>
      {canEdit ? (
        <form className="flex flex-wrap items-end gap-3 border-t border-line p-4" onSubmit={async (e) => {
          e.preventDefault();
          if (code.length < 2) return toast.error("Use a longer name.");
          if (rows.some((m) => m.code === code)) return toast.error("A method with this name already exists.");
          const r = await run(() => supabaseBrowser().from("payment_methods").insert({
            tenant_id: tenantId, code, name: form.name.trim(), kind: form.kind, requires_reference: form.requires_reference,
            sort_order: Math.max(0, ...rows.map((m) => m.sort_order)) + 1,
          }).select("id").single(), { success: "Payment method added" });
          if (r.ok) setForm({ name: "", kind: "upi", requires_reference: false });
        }}>
          <Field label="New method" htmlFor="pmn"><Input id="pmn" required maxLength={40} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Paytm QR" /></Field>
          <Field label="Type" htmlFor="pmk">
            <Select id="pmk" className="w-32" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
              <option value="upi">UPI</option><option value="card">Card</option><option value="cash">Cash</option><option value="other">Other</option>
            </Select>
          </Field>
          <label className="mb-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={form.requires_reference} onChange={(e) => setForm({ ...form, requires_reference: e.target.checked })} className="size-4 accent-[var(--color-accent)]" />Needs a reference number</label>
          <Button type="submit" disabled={pending || !form.name.trim()}>Add method</Button>
        </form>
      ) : null}
    </Card>
  );
}

// Permissions that expose money or control: granting them to a role is confirmed first.
const SENSITIVE = new Set(["dashboard.view_financials", "reports.financial", "products.view_cost", "inventory.valuation", "employees.manage",
  "settings.manage", "audit.view", "approvals.decide", "cash.manage", "sales.view_all", "sales.export", "expenses.manage", "sales.discount_override", "purchases.manage"]);

export function RoleMatrix({ roles, permissions, granted, isOwner }: {
  roles: AppRole[]; permissions: { key: string; app: string; description: string }[]; granted: Record<string, string[]>; isOwner: boolean;
}) {
  const { run, pending } = useAction();
  const [confirm, setConfirm] = useState<{ role: AppRole; perm: string; grant: boolean } | null>(null);
  const apply = async (role: AppRole, perm: string, grant: boolean) => {
    await run(() => supabaseBrowser().rpc("owner_set_role_permission", { p_role: role, p_permission: perm, p_granted: grant }),
      { success: `${ROLE_LABELS[role]}: ${perm} ${grant ? "granted" : "removed"}` });
    setConfirm(null);
  };
  const groups = ["pos", "inventory", "shared"] as const;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Role permissions</CardTitle>
        <span className="text-xs text-muted">{isOwner ? "Changes apply immediately to everyone with that role. The owner always has every permission." : "Only the owner can change the role matrix."}</span>
      </CardHeader>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead className="sticky top-0 bg-canvas">
            <tr>
              <th className="px-3 py-2 text-left text-[12px] font-medium uppercase tracking-wide text-muted">Permission</th>
              {roles.map((r) => <th key={r} className="px-2 py-2 text-center text-[12px] font-medium text-muted">{ROLE_LABELS[r]}</th>)}
            </tr>
          </thead>
          {groups.map((g) => (
            <tbody key={g}>
              <tr><td colSpan={roles.length + 1} className="bg-canvas/60 px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-ink-2">{g === "pos" ? "Point of sale" : g === "inventory" ? "Inventory" : "Shared"}</td></tr>
              {permissions.filter((p) => p.app === g).map((p) => (
                <tr key={p.key} className="border-t border-line">
                  <td className="px-3 py-1.5"><div className="text-ink">{p.description}</div><div className="font-mono text-[11px] text-muted">{p.key}</div></td>
                  {roles.map((r) => {
                    const on = granted[r]?.includes(p.key) ?? false;
                    return (
                      <td key={r} className="px-2 py-1.5 text-center">
                        <input type="checkbox" aria-label={`${ROLE_LABELS[r]}: ${p.description}`} checked={on} disabled={!isOwner || pending}
                          className="size-4 accent-[var(--color-accent)]"
                          onChange={(e) => {
                            const grant = e.target.checked;
                            if (grant && SENSITIVE.has(p.key)) setConfirm({ role: r, perm: p.key, grant });
                            else void apply(r, p.key, grant);
                          }} />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
      <Dialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)}>
        <DialogContent title="Grant a sensitive permission?"
          description={confirm ? `Everyone with the ${ROLE_LABELS[confirm.role]} role will get “${permissions.find((p) => p.key === confirm.perm)?.description}”. This can expose business revenue, costs or other people’s data.` : ""}>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setConfirm(null)}>Back</Button>
            <Button disabled={pending} onClick={() => confirm && apply(confirm.role, confirm.perm, true)}>Grant</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
