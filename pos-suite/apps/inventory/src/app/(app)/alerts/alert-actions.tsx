"use client";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useAction } from "@/lib/use-action";
import { Button } from "@/components/ui/button";

export function ResolveAlert({ id }: { id: string }) {
  const { run, pending } = useAction();
  return (
    <Button size="sm" variant="secondary" disabled={pending}
      onClick={() => run(() => supabaseBrowser().rpc("alert_resolve", { p_alert_id: id }), { success: "Alert resolved" })}>
      Mark resolved
    </Button>
  );
}
