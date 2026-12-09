"use client";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ROLES, ROLE_LABELS, type AppRole } from "@pos-suite/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Notice } from "@/components/ui/page";
import { ActionMenu, MenuItem } from "@/components/ui/dropdown";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useAction } from "@/lib/use-action";

interface Emp { id: string; full_name: string; phone: string; employee_code: string; role: AppRole; status: string }

async function postJson(url: string, body: unknown): Promise<{ ok: boolean; data: Record<string, unknown> }> {
  try {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) toast.error((data.error as { message?: string } | undefined)?.message ?? "Something went wrong.");
    return { ok: res.ok, data };
  } catch {
    toast.error("Could not reach the server.");
    return { ok: false, data: {} };
  }
}

function assignableRoles(isOwner: boolean): AppRole[] {
  return ROLES.filter((r) => r !== "owner" && (isOwner || r !== "admin"));
}

function PasswordReveal({ email, password, onClose }: { email?: string; password: string; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Temporary password" description="Shown only once. Give it to the employee privately. They must choose their own password the first time they sign in.">
        {email ? <p className="mb-2 text-sm">Sign-in email: <span className="font-medium">{email}</span></p> : null}
        <div className="num select-all rounded-md border border-line bg-canvas px-3 py-3 text-center text-lg tracking-wider">{password}</div>
        <DialogFooter>
          <Button variant="secondary" onClick={() => navigator.clipboard?.writeText(password).then(() => toast.success("Copied"))}>Copy</Button>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function NewEmployee({ isOwner }: { isOwner: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [v, setV] = useState({ full_name: "", email: "", employee_code: "", role: "stock_operator" as AppRole, phone: "" });
  const [reveal, setReveal] = useState<{ email: string; password: string } | null>(null);
  return (
    <>
      <Button onClick={() => { setV({ full_name: "", email: "", employee_code: "", role: "stock_operator", phone: "" }); setOpen(true); }}>Add employee</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title="Add employee" description="Creates their sign-in account with a temporary password.">
          <form className="space-y-4" onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            const r = await postJson("/api/employees", v);
            setBusy(false);
            if (r.ok) {
              setOpen(false);
              if (r.data.temporary_password) setReveal({ email: v.email, password: String(r.data.temporary_password) });
              toast.success("Employee added");
              router.refresh();
            }
          }}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Full name" htmlFor="nn" className="sm:col-span-2"><Input id="nn" required maxLength={120} value={v.full_name} onChange={(e) => setV({ ...v, full_name: e.target.value })} /></Field>
              <Field label="Email (sign-in)" htmlFor="ne"><Input id="ne" type="email" required value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} /></Field>
              <Field label="Phone" htmlFor="np"><Input id="np" inputMode="tel" maxLength={20} value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} /></Field>
              <Field label="Employee code" htmlFor="nc" hint="Short unique code, e.g. C01"><Input id="nc" required maxLength={20} value={v.employee_code} onChange={(e) => setV({ ...v, employee_code: e.target.value.toUpperCase() })} /></Field>
              <Field label="Role" htmlFor="nr">
                <Select id="nr" value={v.role} onChange={(e) => setV({ ...v, role: e.target.value as AppRole })}>
                  {assignableRoles(isOwner).map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
                </Select>
              </Field>
            </div>
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={busy || !v.full_name.trim() || !v.email.trim() || !v.employee_code.trim()}>{busy ? "Creating…" : "Create account"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {reveal ? <PasswordReveal email={reveal.email} password={reveal.password} onClose={() => setReveal(null)} /> : null}
    </>
  );
}

export function EmployeeActions({ user, self, isOwner, permissions, roleGrants, overrides }: {
  user: Emp; self: boolean; isOwner: boolean; permissions: { key: string; description: string }[];
  roleGrants: string[]; overrides: Record<string, boolean>;
}) {
  const [mode, setMode] = useState<"edit" | "access" | "status" | null>(null);
  const [reveal, setReveal] = useState<string | null>(null);
  const router = useRouter();
  const protectedTarget = user.role === "owner" || (user.role === "admin" && !isOwner);
  if (self || protectedTarget) {
    return user.role === "owner" || self ? null : <span className="text-[12px] text-muted">owner only</span>;
  }
  async function resetPassword() {
    if (!confirm(`Set a new temporary password for ${user.full_name}? Their current password stops working.`)) return;
    const r = await postJson(`/api/employees/${user.id}/password`, {});
    if (r.ok) { setReveal(String(r.data.temporary_password)); router.refresh(); }
  }
  return (
    <>
      <ActionMenu label={`Actions for ${user.full_name}`}>
        <MenuItem onSelect={() => setMode("edit")}>Edit details</MenuItem>
        <MenuItem onSelect={() => setMode("access")}>Role & permissions</MenuItem>
        <MenuItem onSelect={resetPassword}>Reset password</MenuItem>
        <MenuItem danger={user.status === "active"} onSelect={() => setMode("status")}>{user.status === "active" ? "Suspend / deactivate" : "Reactivate"}</MenuItem>
      </ActionMenu>
      {mode === "edit" ? <EditDialog user={user} onClose={() => setMode(null)} /> : null}
      {mode === "access" ? <AccessDialog user={user} isOwner={isOwner} permissions={permissions} roleGrants={roleGrants} overrides={overrides} onClose={() => setMode(null)} /> : null}
      {mode === "status" ? <StatusDialog user={user} onClose={() => setMode(null)} /> : null}
      {reveal ? <PasswordReveal password={reveal} onClose={() => setReveal(null)} /> : null}
    </>
  );
}

function EditDialog({ user, onClose }: { user: Emp; onClose: () => void }) {
  const [v, setV] = useState({ full_name: user.full_name, phone: user.phone, employee_code: user.employee_code });
  const { run, pending } = useAction();
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`Edit ${user.full_name}`}>
        <form className="space-y-4" onSubmit={async (e) => {
          e.preventDefault();
          const r = await run(() => supabaseBrowser().rpc("admin_update_employee", { p_user_id: user.id, p_full_name: v.full_name, p_phone: v.phone, p_employee_code: v.employee_code }), { success: "Saved" });
          if (r.ok) onClose();
        }}>
          <Field label="Full name" htmlFor="en"><Input id="en" required value={v.full_name} onChange={(e) => setV({ ...v, full_name: e.target.value })} /></Field>
          <Field label="Phone" htmlFor="ep"><Input id="ep" value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} /></Field>
          <Field label="Employee code" htmlFor="ec"><Input id="ec" required value={v.employee_code} onChange={(e) => setV({ ...v, employee_code: e.target.value.toUpperCase() })} /></Field>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={pending || !v.full_name.trim() || !v.employee_code.trim()}>Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

type Tri = "default" | "allow" | "deny";

function AccessDialog({ user, isOwner, permissions, roleGrants, overrides, onClose }: {
  user: Emp; isOwner: boolean; permissions: { key: string; description: string }[]; roleGrants: string[]; overrides: Record<string, boolean>; onClose: () => void;
}) {
  const [role, setRole] = useState<AppRole>(user.role);
  const [state, setState] = useState<Record<string, Tri>>(() =>
    Object.fromEntries(permissions.map((p) => [p.key, p.key in overrides ? (overrides[p.key] ? "allow" : "deny") : "default"])));
  const [reason, setReason] = useState("");
  const { run, pending } = useAction();
  const roleChanged = role !== user.role;
  // Role defaults shown only for the current role (another role's matrix loads after saving).
  const defaults = useMemo(() => new Set(roleGrants), [roleGrants]);

  const diff: Record<string, boolean | null> = {};
  for (const p of permissions) {
    const was: Tri = p.key in overrides ? (overrides[p.key] ? "allow" : "deny") : "default";
    if (state[p.key] !== was) diff[p.key] = state[p.key] === "default" ? null : state[p.key] === "allow";
  }
  const changed = roleChanged || Object.keys(diff).length > 0;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent wide title={`Role & permissions · ${user.full_name}`} description="Individual settings override the role. Changes may need the owner's approval.">
        <form className="space-y-4" onSubmit={async (e) => {
          e.preventDefault();
          const r = await run(() => supabaseBrowser().rpc("admin_change_permissions", {
            p_user_id: user.id, p_role: role, p_overrides: diff as never, p_reason: reason.trim() || "Access change",
          }));
          if (r.ok) {
            toast.success((r.data as { status: string }).status === "executed" ? "Access updated" : "Sent to the owner for approval");
            onClose();
          }
        }}>
          <Field label="Role" htmlFor="ar">
            <Select id="ar" value={role} onChange={(e) => setRole(e.target.value as AppRole)}>
              {assignableRoles(isOwner).map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
            </Select>
          </Field>
          {roleChanged ? <Notice tone="info">The new role’s standard permissions apply after saving; individual settings below stay in place.</Notice> : null}
          <div className="max-h-[45vh] overflow-y-auto rounded-md border border-line">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-canvas text-left text-[12px] uppercase text-muted">
                <tr><th className="px-3 py-2">Permission</th><th className="px-3 py-2">{roleChanged ? "Role" : `${ROLE_LABELS[user.role]} default`}</th><th className="px-3 py-2">This person</th></tr>
              </thead>
              <tbody className="divide-y divide-line">
                {permissions.map((p) => (
                  <tr key={p.key}>
                    <td className="px-3 py-1.5">{p.description}<div className="text-[11px] text-muted">{p.key}</div></td>
                    <td className="px-3 py-1.5 text-ink-2">{roleChanged ? "—" : defaults.has(p.key) ? "Allowed" : "Not allowed"}</td>
                    <td className="px-3 py-1.5">
                      <Select className="h-8 w-36" aria-label={`Setting for ${p.key}`} value={state[p.key]} onChange={(e) => setState({ ...state, [p.key]: e.target.value as Tri })}>
                        <option value="default">Use role</option>
                        <option value="allow">Allow</option>
                        <option value="deny">Deny</option>
                      </Select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Field label="Reason" htmlFor="arr"><Input id="arr" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="Why is access changing?" /></Field>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={pending || !changed}>Save access</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function StatusDialog({ user, onClose }: { user: Emp; onClose: () => void }) {
  const router = useRouter();
  const [status, setStatus] = useState(user.status === "active" ? "suspended" : "active");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`Account status · ${user.full_name}`} description="Suspended or deactivated employees cannot sign in or do anything. Their records stay.">
        <form className="space-y-4" onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          const r = await postJson(`/api/employees/${user.id}/status`, { status, reason: reason.trim() });
          setBusy(false);
          if (r.ok) {
            if (r.data.warning) toast.warning(String(r.data.warning)); else toast.success("Status updated");
            router.refresh();
            onClose();
          }
        }}>
          <Field label="New status" htmlFor="ss">
            <Select id="ss" value={status} onChange={(e) => setStatus(e.target.value)}>
              {user.status !== "active" ? <option value="active">Active</option> : null}
              {user.status !== "suspended" ? <option value="suspended">Suspended (temporary)</option> : null}
              {user.status !== "deactivated" ? <option value="deactivated">Deactivated (left the business)</option> : null}
            </Select>
          </Field>
          <Field label="Reason" htmlFor="sr"><Textarea id="sr" required minLength={3} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
            <Button type="submit" variant={status === "active" ? "primary" : "danger"} disabled={busy || reason.trim().length < 3}>Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
