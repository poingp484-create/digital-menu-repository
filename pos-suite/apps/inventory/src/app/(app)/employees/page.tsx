import { ROLE_LABELS, formatDateTime, type AppRole } from "@pos-suite/shared";
import { requirePagePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { Card } from "@/components/ui/card";
import { Notice, PageHeader } from "@/components/ui/page";
import { StatusBadge } from "@/components/ui/badge";
import { EmptyRow, Table, TD, TH, THead, TR } from "@/components/ui/table";
import { ParamSelect } from "@/components/filters/range-filter";
import { EmployeeActions, NewEmployee } from "./employee-client";

export const metadata = { title: "Employees & Permissions" };

export default async function EmployeesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePagePermission("employees.manage");
  const sp = await searchParams;
  const status = typeof sp.status === "string" ? sp.status : "active";
  const supabase = await supabaseServer();
  let q = supabase.from("users").select("id, full_name, email, phone, employee_code, role, status, created_at").order("full_name");
  if (status === "active" || status === "suspended" || status === "deactivated") q = q.eq("status", status);
  const [{ data: users, error }, { data: perms }, { data: rolePerms }, { data: overrides }, { data: shifts }, { data: logins }] = await Promise.all([
    q,
    supabase.from("permissions").select("key, app, description").order("key"),
    supabase.from("role_permissions").select("role, permission"),
    supabase.from("user_permission_overrides").select("user_id, permission, granted"),
    supabase.from("shifts").select("user_id").eq("status", "open"),
    supabase.from("audit_logs").select("actor_id, created_at").eq("action", "auth.login").order("created_at", { ascending: false }).limit(500),
  ]);
  const lastLogin = new Map<string, string>();
  for (const l of logins ?? []) if (l.actor_id && !lastLogin.has(l.actor_id)) lastLogin.set(l.actor_id, l.created_at);
  const openShift = new Set((shifts ?? []).map((x) => x.user_id));
  const isOwner = s.user.role === "owner";
  return (
    <div>
      <PageHeader title="Employees & Permissions" description="Accounts, roles and individual permissions for both the POS and Inventory apps. Every change is recorded in the activity log." actions={<NewEmployee isOwner={isOwner} />} />
      <div className="mb-3 flex gap-2">
        <ParamSelect name="status" label="Status" value={status} options={[{ value: "active", label: "Active" }, { value: "suspended", label: "Suspended" }, { value: "deactivated", label: "Deactivated" }, { value: "all", label: "All" }]} />
      </div>
      {error ? <Notice tone="danger" className="mb-3">Could not load employees.</Notice> : null}
      <Card>
        <Table>
          <THead><tr><TH>Name</TH><TH>Code</TH><TH>Role</TH><TH>Contact</TH><TH>Last sign-in</TH><TH>Status</TH><TH /></tr></THead>
          <tbody>
            {(users ?? []).length === 0 ? <EmptyRow colSpan={7}>No employees.</EmptyRow> : null}
            {(users ?? []).map((u) => {
              const own = (overrides ?? []).filter((o) => o.user_id === u.id);
              return (
                <TR key={u.id}>
                  <TD className="font-medium">{u.full_name}{u.id === s.user.id ? <span className="ml-1 text-[12px] font-normal text-muted">(you)</span> : null}{openShift.has(u.id) ? <span className="ml-2 text-[12px] font-normal text-success">on shift</span> : null}</TD>
                  <TD className="num text-ink-2">{u.employee_code}</TD>
                  <TD>{ROLE_LABELS[u.role as AppRole]}{own.length ? <span className="ml-1 text-[12px] text-muted">+{own.length} custom</span> : null}</TD>
                  <TD className="text-ink-2">{u.email}{u.phone ? <div className="text-[12px]">{u.phone}</div> : null}</TD>
                  <TD className="text-ink-2">{lastLogin.has(u.id) ? formatDateTime(lastLogin.get(u.id)!) : "—"}</TD>
                  <TD><StatusBadge status={u.status} /></TD>
                  <TD className="text-right">
                    <EmployeeActions
                      user={{ id: u.id, full_name: u.full_name, phone: u.phone, employee_code: u.employee_code, role: u.role as AppRole, status: u.status }}
                      self={u.id === s.user.id}
                      isOwner={isOwner}
                      permissions={(perms ?? []).map((p) => ({ key: p.key, description: p.description }))}
                      roleGrants={(rolePerms ?? []).filter((r) => r.role === u.role).map((r) => r.permission)}
                      overrides={Object.fromEntries(own.map((o) => [o.permission, o.granted]))}
                    />
                  </TD>
                </TR>
              );
            })}
          </tbody>
        </Table>
      </Card>
    </div>
  );
}
