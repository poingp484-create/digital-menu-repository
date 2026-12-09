"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useAction } from "@/lib/use-action";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";

export function ProfileForm({ fullName, phone }: { fullName: string; phone: string }) {
  const [name, setName] = useState(fullName);
  const [ph, setPh] = useState(phone);
  const { run, pending } = useAction();
  return (
    <Card>
      <CardHeader><CardTitle>Your details</CardTitle></CardHeader>
      <CardBody>
        <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => {
          e.preventDefault();
          void run(() => supabaseBrowser().rpc("update_my_profile", { p_full_name: name.trim(), p_phone: ph.trim() }), { success: "Details saved" });
        }}>
          <Field label="Full name" htmlFor="pf"><Input id="pf" required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="Phone" htmlFor="pp"><Input id="pp" inputMode="tel" maxLength={20} value={ph} onChange={(e) => setPh(e.target.value)} /></Field>
          <div className="sm:col-span-2 flex justify-end"><Button type="submit" disabled={pending || !name.trim()}>Save details</Button></div>
        </form>
      </CardBody>
    </Card>
  );
}

export function PasswordForm({ required }: { required: boolean }) {
  const router = useRouter();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const mismatch = again.length > 0 && again !== next;
  return (
    <Card>
      <CardHeader><CardTitle>{required ? "Choose your own password" : "Change password"}</CardTitle></CardHeader>
      <CardBody>
        <form className="grid gap-4 sm:max-w-md" onSubmit={async (e) => {
          e.preventDefault();
          if (next !== again) return setProblem("The new passwords do not match.");
          setBusy(true);
          setProblem(null);
          try {
            const res = await fetch("/api/profile/password", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ current, next }) });
            const body = await res.json().catch(() => ({}));
            if (!res.ok) return setProblem(body?.error?.message ?? "The password could not be changed.");
            toast.success("Password changed");
            setCurrent(""); setNext(""); setAgain("");
            router.replace("/profile");
            router.refresh();
          } catch {
            setProblem("Could not reach the server. Check the connection and try again.");
          } finally {
            setBusy(false);
          }
        }}>
          <Field label={required ? "Temporary password" : "Current password"} htmlFor="pc">
            <Input id="pc" type="password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} />
          </Field>
          <Field label="New password" htmlFor="pn" hint="At least 10 characters, with letters and a number.">
            <Input id="pn" type="password" autoComplete="new-password" required minLength={10} maxLength={72} value={next} onChange={(e) => setNext(e.target.value)} />
          </Field>
          <Field label="New password again" htmlFor="pa" error={mismatch ? "Does not match." : undefined}>
            <Input id="pa" type="password" autoComplete="new-password" required value={again} onChange={(e) => setAgain(e.target.value)} />
          </Field>
          {problem ? <p role="alert" className="text-sm text-danger">{problem}</p> : null}
          <div><Button type="submit" disabled={busy || !current || next.length < 10 || mismatch}>{busy ? "Saving…" : "Change password"}</Button></div>
        </form>
      </CardBody>
    </Card>
  );
}
