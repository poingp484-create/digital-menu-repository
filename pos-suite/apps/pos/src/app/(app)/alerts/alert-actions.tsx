"use client";
import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useAction } from "@/lib/use-action";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Field, Textarea } from "@/components/ui/input";

export function ResolveAlert({ id }: { id: string }) {
  const { run, pending } = useAction();
  return (
    <Button size="sm" variant="secondary" disabled={pending}
      onClick={() => run(() => supabaseBrowser().rpc("alert_resolve", { p_alert_id: id }), { success: "Alert resolved" })}>
      Mark resolved
    </Button>
  );
}

/** A rejected offline bill is never deleted: the admin records what was done about it. */
export function ResolveRejection({ id, label }: { id: string; label: string }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const { run, pending } = useAction();
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>Resolve</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title="Resolve rejected offline bill" description={label}>
          <form className="space-y-4" onSubmit={async (e) => {
            e.preventDefault();
            const r = await run(() => supabaseBrowser().rpc("pos_resolve_offline_rejection", { p_id: id, p_resolution: text.trim() }), { success: "Marked as resolved" });
            if (r.ok) { setOpen(false); setText(""); }
          }}>
            <Field label="What was done" htmlFor="rr" hint="For example: re-billed as invoice INV2627-000123 after stock arrived, or customer paid back.">
              <Textarea id="rr" required minLength={3} maxLength={500} value={text} onChange={(e) => setText(e.target.value)} />
            </Field>
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setOpen(false)}>Back</Button>
              <Button type="submit" disabled={pending || text.trim().length < 3}>Mark resolved</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
