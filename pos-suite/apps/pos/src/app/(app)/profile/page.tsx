import { ROLE_LABELS, formatDateTime, type AppRole } from "@pos-suite/shared";
import { requireSession } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Notice, PageHeader } from "@/components/ui/page";
import { PasswordForm, ProfileForm } from "./profile-client";

export const metadata = { title: "My Profile" };

export default async function ProfilePage() {
  const s = await requireSession({ allowTemporaryPassword: true });
  const supabase = await supabaseServer();
  const { data: logins } = await supabase.rpc("my_recent_logins");
  const required = s.user.must_change_password;
  return (
    <div className="max-w-3xl">
      <PageHeader title="My Profile" description={`${s.user.email} · ${ROLE_LABELS[s.user.role as AppRole] ?? s.user.role}${s.user.employee_code ? ` · ${s.user.employee_code}` : ""}`} />
      {required ? (
        <Notice tone="warning" className="mb-4">
          You are signed in with a temporary password from your manager. Choose your own password to continue.
        </Notice>
      ) : null}
      <div className="space-y-4">
        <PasswordForm required={required} />
        {!required ? <ProfileForm fullName={s.user.full_name} phone={s.user.phone} /> : null}
        {!required ? (
          <Card>
            <CardHeader><CardTitle>Recent sign-ins</CardTitle><span className="text-xs text-muted">If you don’t recognise one, change your password and tell your manager.</span></CardHeader>
            <CardBody>
              {(logins as { created_at: string; user_agent: string }[] | null)?.length ? (
                <ul className="space-y-1.5 text-sm">
                  {(logins as { created_at: string; user_agent: string }[]).map((l) => (
                    <li key={l.created_at} className="flex justify-between gap-4"><span>{formatDateTime(l.created_at)}</span><span className="truncate text-xs text-muted" title={l.user_agent}>{l.user_agent || "Unknown device"}</span></li>
                  ))}
                </ul>
              ) : <p className="text-sm text-muted">No sign-ins recorded.</p>}
            </CardBody>
          </Card>
        ) : null}
      </div>
    </div>
  );
}
