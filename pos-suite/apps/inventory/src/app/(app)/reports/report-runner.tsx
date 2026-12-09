"use client";
import { useState } from "react";
import { FileDown } from "lucide-react";
import { RANGE_LABELS, type RangePreset } from "@pos-suite/shared";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/input";

interface Def { kind: string; title: string; description: string; period: boolean; category: boolean; asOf: boolean }

export function ReportRunner({ reports, categories, today }: { reports: Def[]; categories: { id: string; name: string }[]; today: string }) {
  const [kind, setKind] = useState(reports[0]?.kind ?? "");
  const [preset, setPreset] = useState<RangePreset>("last30");
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [category, setCategory] = useState("");
  const [asOf, setAsOf] = useState("");
  const def = reports.find((r) => r.kind === kind);
  if (!def) return <p className="text-sm text-muted">No reports are available for your role.</p>;
  const customBad = preset === "custom" && (!from || !to || from > to);

  const href = (format: string) => {
    const q = new URLSearchParams({ format });
    if (def.period) { q.set("range", preset); if (preset === "custom") { q.set("from", from); q.set("to", to); } }
    if (def.category && category) q.set("category", category);
    if (def.asOf && asOf && asOf < today) q.set("as_of", new Date(`${asOf}T23:59:59.999+05:30`).toISOString());
    return `/api/exports/${kind}?${q}`;
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[18rem_1fr]">
      <Card>
        <ul className="p-2" role="listbox" aria-label="Reports">
          {reports.map((r) => (
            <li key={r.kind}>
              <button role="option" aria-selected={r.kind === kind} onClick={() => setKind(r.kind)}
                className={`w-full rounded px-3 py-2 text-left text-sm ${r.kind === kind ? "bg-accent-soft font-medium text-accent" : "hover:bg-canvas"}`}>{r.title}</button>
            </li>
          ))}
        </ul>
      </Card>
      <Card>
        <CardBody className="space-y-4">
          <div>
            <h2 className="text-base font-semibold">{def.title}</h2>
            <p className="text-sm text-ink-2">{def.description}</p>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            {def.period ? (
              <>
                <Field label="Period" htmlFor="rp-range">
                  <Select id="rp-range" value={preset} onChange={(e) => setPreset(e.target.value as RangePreset)} className="w-48">
                    {(Object.keys(RANGE_LABELS) as RangePreset[]).map((p) => <option key={p} value={p}>{RANGE_LABELS[p]}</option>)}
                  </Select>
                </Field>
                {preset === "custom" ? <>
                  <Field label="From" htmlFor="rp-from"><Input id="rp-from" type="date" max={today} value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
                  <Field label="To" htmlFor="rp-to" error={customBad ? "Check the dates" : undefined}><Input id="rp-to" type="date" max={today} value={to} onChange={(e) => setTo(e.target.value)} /></Field>
                </> : null}
              </>
            ) : null}
            {def.category ? (
              <Field label="Category" htmlFor="rp-cat">
                <Select id="rp-cat" value={category} onChange={(e) => setCategory(e.target.value)} className="w-48">
                  <option value="">All categories</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </Select>
              </Field>
            ) : null}
            {def.asOf ? <Field label="As at end of (blank = now)" htmlFor="rp-asof"><Input id="rp-asof" type="date" max={today} value={asOf} onChange={(e) => setAsOf(e.target.value)} /></Field> : null}
          </div>
          <div className="flex flex-wrap gap-2">
            {[["pdf", "PDF"], ["xlsx", "Excel"], ["csv", "CSV"]].map(([f, l]) => (
              <Button key={f} asChild variant={f === "pdf" ? "primary" : "secondary"} disabled={customBad}>
                <a href={customBad ? undefined : href(f)} aria-disabled={customBad} download><FileDown /> {l}</a>
              </Button>
            ))}
          </div>
          <p className="text-xs text-muted">Reports read live data at the moment you download. Large reports include at most 50,000 rows and say so if cut short.</p>
        </CardBody>
      </Card>
    </div>
  );
}
