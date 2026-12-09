"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { dec, formatDateTime, formatINR } from "@pos-suite/shared";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Notice } from "@/components/ui/page";
import { StatusBadge } from "@/components/ui/badge";
import { CashBreakdown, ShiftHeaderStats, type ShiftSummaryData } from "@/components/shifts/shift-summary";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useAction } from "@/lib/use-action";
import { useQueue } from "@/lib/offline/hooks";
import { useSession } from "@/components/shell/session-context";

const AMOUNT_RE = /^\d{0,9}(\.\d{0,2})?$/;
const DENOMS = [500, 200, 100, 50, 20, 10, 5, 2, 1];

export function MyShiftClient({ open, closed, registers, recent, canSeeExpected }: {
  open: ShiftSummaryData | null;
  closed: ShiftSummaryData | null;
  registers: { id: string; name: string }[];
  recent: { id: string; opened_at: string; closed_at: string | null; status: string }[];
  canSeeExpected: boolean;
}) {
  return (
    <div className="space-y-5">
      {closed ? <ClosedResult s={closed} /> : null}
      {open ? <OpenShift s={open} canSeeExpected={canSeeExpected} /> : <StartShift registers={registers} />}
      {recent.length ? (
        <Card>
          <CardHeader><CardTitle>Recent shifts</CardTitle></CardHeader>
          <ul className="divide-y divide-line text-sm">
            {recent.map((r) => (
              <li key={r.id} className="flex items-center justify-between px-4 py-2.5">
                <span>{formatDateTime(r.opened_at)} → {r.closed_at ? formatDateTime(r.closed_at) : "…"}</span>
                <Link className="text-accent hover:underline" href={`/my-shift?closed=${r.id}`}>View</Link>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}

function StartShift({ registers }: { registers: { id: string; name: string }[] }) {
  const [cash, setCash] = useState("");
  const [reg, setReg] = useState(registers[0]?.id ?? "");
  const { run, pending } = useAction();
  return (
    <Card className="max-w-lg">
      <CardHeader><CardTitle>Start a shift</CardTitle></CardHeader>
      <CardBody>
        <form className="space-y-4" onSubmit={async (e) => {
          e.preventDefault();
          await run(() => supabaseBrowser().rpc("shift_start", { p_opening_cash: Number(cash), p_register_id: reg || undefined }), { success: "Shift started" });
        }}>
          <Field label="Opening cash in the drawer" htmlFor="opening" hint="Count the float before the first bill.">
            <Input id="opening" className="num" inputMode="decimal" required value={cash} onChange={(e) => AMOUNT_RE.test(e.target.value) && setCash(e.target.value)} placeholder="0.00" />
          </Field>
          {registers.length > 1 ? (
            <Field label="Counter" htmlFor="register">
              <Select id="register" value={reg} onChange={(e) => setReg(e.target.value)}>
                {registers.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </Select>
            </Field>
          ) : null}
          <Button type="submit" disabled={pending || cash === ""}>Start shift</Button>
        </form>
      </CardBody>
    </Card>
  );
}

function OpenShift({ s, canSeeExpected }: { s: ShiftSummaryData; canSeeExpected: boolean }) {
  const session = useSession();
  const queue = useQueue(session.user.id);
  const router = useRouter();
  const { run, pending } = useAction();
  const [counts, setCounts] = useState<Record<number, string>>({});
  const [counted, setCounted] = useState("");
  const [note, setNote] = useState("");
  const [explanation, setExplanation] = useState("");
  const [needExplanation, setNeedExplanation] = useState<{ expected: number; difference: number; threshold: number } | null>(null);

  const denomTotal = useMemo(() => DENOMS.reduce((a, d) => a.plus(dec(counts[d] || 0).times(d)), dec(0)), [counts]);
  const useDenoms = Object.values(counts).some((v) => v);

  async function close() {
    const value = useDenoms ? denomTotal.toFixed(2) : counted;
    if (value === "") return toast.error("Enter the counted cash.");
    if (queue.pending.length && !confirm(`${queue.pending.length} bill(s) saved offline on this device are not yet confirmed. They will be added to this shift when they sync and flagged for review. Close anyway?`)) return;
    const r = await run(() => supabaseBrowser().rpc("shift_close", {
      p_shift_id: s.shift.id, p_counted_cash: Number(value), p_explanation: explanation, p_note: note,
    }), { refresh: false, quietCodes: ["EXPLANATION_REQUIRED"] });
    if (r.ok) {
      toast.success("Shift closed");
      router.replace(`/my-shift?closed=${s.shift.id}`);
      router.refresh();
    } else if (r.error.code === "EXPLANATION_REQUIRED") {
      const d = r.error.details as { expected_cash: number; difference: number; threshold: number };
      setNeedExplanation({ expected: d.expected_cash, difference: d.difference, threshold: d.threshold });
      if (useDenoms) setCounted(value);
    }
  }

  return (
    <>
      <ShiftHeaderStats s={s} showSales={canSeeExpected} />
      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Cash drawer</CardTitle></CardHeader>
          <CardBody>
            {canSeeExpected ? (
              <CashBreakdown s={s} showExpected />
            ) : (
              <div className="space-y-2 text-sm">
                <p>Opening cash: <span className="num font-medium">{formatINR(s.figures.opening_cash)}</span></p>
                <p className="text-muted">
                  Count the drawer honestly when you finish. The system compares your count with the expected cash after you close,
                  and shows you the full breakdown then.
                </p>
              </div>
            )}
          </CardBody>
        </Card>
        <Card>
          <CardHeader><CardTitle>Close shift</CardTitle></CardHeader>
          <CardBody className="space-y-4">
            <div>
              <div className="mb-2 text-[13px] font-medium text-ink-2">Count by notes and coins (optional)</div>
              <div className="grid grid-cols-3 gap-2">
                {DENOMS.map((d) => (
                  <label key={d} className="flex items-center gap-1.5 text-[13px]">
                    <span className="num w-10 text-right text-muted">₹{d} ×</span>
                    <Input className="num h-8" inputMode="numeric" aria-label={`Number of ₹${d}`} value={counts[d] ?? ""} disabled={!!needExplanation}
                      onChange={(e) => /^\d{0,5}$/.test(e.target.value) && setCounts({ ...counts, [d]: e.target.value })} />
                  </label>
                ))}
              </div>
            </div>
            <Field label="Counted cash" htmlFor="counted" hint={useDenoms ? "Calculated from the notes and coins above." : undefined}>
              <Input id="counted" className="num" inputMode="decimal" disabled={useDenoms || !!needExplanation}
                value={useDenoms ? denomTotal.toFixed(2) : counted}
                onChange={(e) => AMOUNT_RE.test(e.target.value) && setCounted(e.target.value)} />
            </Field>
            {needExplanation ? (
              <>
                <Notice tone="danger">
                  Expected {formatINR(needExplanation.expected)}; the difference is {formatINR(needExplanation.difference)}, above the allowed {formatINR(needExplanation.threshold)}.
                  Explain the difference. A manager must approve it.
                </Notice>
                <Field label="Explanation (required)" htmlFor="expl">
                  <Textarea id="expl" value={explanation} maxLength={1000} onChange={(e) => setExplanation(e.target.value)} placeholder="What caused the difference?" />
                </Field>
              </>
            ) : null}
            <Field label="Note (optional)" htmlFor="note">
              <Input id="note" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
            </Field>
            <Button onClick={close} disabled={pending || (!!needExplanation && explanation.trim().length < 10)}>
              {needExplanation ? "Close shift with explanation" : "Close shift"}
            </Button>
          </CardBody>
        </Card>
      </div>
    </>
  );
}

function ClosedResult({ s }: { s: ShiftSummaryData }) {
  const rec = s.reconciliation;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Shift {formatDateTime(s.shift.opened_at)} → {s.shift.closed_at ? formatDateTime(s.shift.closed_at) : ""}</CardTitle>
        {rec ? <StatusBadge status={rec.status} /> : null}
      </CardHeader>
      <CardBody className="grid gap-5 lg:grid-cols-2">
        <CashBreakdown s={s} showExpected />
        <div className="space-y-2 text-sm">
          {rec?.status === "pending_approval" ? <Notice tone="warning">The cash difference is waiting for a manager’s approval.</Notice> : null}
          {rec?.status === "balanced" ? <Notice tone="success">The drawer balanced exactly.</Notice> : null}
          {rec?.status === "within_tolerance" ? <Notice tone="info">The difference is within the allowed tolerance.</Notice> : null}
          {rec?.explanation ? <p><span className="text-muted">Explanation:</span> {rec.explanation}</p> : null}
          {s.shift.closing_note ? <p><span className="text-muted">Note:</span> {s.shift.closing_note}</p> : null}
          <p className="text-muted">{s.figures.bill_count} bills in this shift.</p>
        </div>
      </CardBody>
    </Card>
  );
}
