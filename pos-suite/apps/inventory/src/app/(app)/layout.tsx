import { navItems } from "@/lib/nav";
import { requireSession } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { Shell } from "@/components/shell/shell";
import { SessionProvider } from "@/components/shell/session-context";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const s = await requireSession({ allowTemporaryPassword: true });
  const supabase = await supabaseServer();
  const { count: pending } = s.perms.has("approvals.decide")
    ? await supabase.from("approval_requests").select("id", { count: "exact", head: true }).eq("status", "pending")
    : { count: 0 };
  const nav = navItems(s.perms).map(({ href, label, icon }) => ({ href, label, icon }));
  return (
    <SessionProvider
      value={{
        user: { id: s.user.id, full_name: s.user.full_name, role: s.user.role, employee_code: s.user.employee_code, tenant_id: s.user.tenant_id },
        permissions: s.permList,
        business: s.business,
        settings: s.settings,
      }}
    >
      <Shell nav={nav} pendingApprovals={pending ?? 0}>{children}</Shell>
    </SessionProvider>
  );
}
