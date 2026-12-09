"use client";
import { useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { RANGE_LABELS, type RangePreset } from "@pos-suite/shared";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";

/** Date range presets (Today … Previous month, Custom) kept in the URL so pages stay shareable and server-rendered. */
export function RangeFilter({ preset, fromYmd, toYmd }: { preset: RangePreset; fromYmd: string; toYmd: string }) {
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  const [from, setFrom] = useState(fromYmd);
  const [to, setTo] = useState(toYmd);
  const [mode, setMode] = useState<RangePreset>(preset);

  const go = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(patch)) if (v === null) next.delete(k); else next.set(k, v);
    next.delete("page");
    router.push(`${path}?${next.toString()}`);
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select className="w-44" aria-label="Date range" value={mode} onChange={(e) => {
        const v = e.target.value as RangePreset;
        setMode(v);
        if (v !== "custom") go({ range: v, from: null, to: null });
      }}>
        {(Object.keys(RANGE_LABELS) as RangePreset[]).map((k) => <option key={k} value={k}>{RANGE_LABELS[k]}</option>)}
      </Select>
      {mode === "custom" ? (
        <>
          <Input type="date" className="w-40" aria-label="From date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
          <span className="text-sm text-muted">to</span>
          <Input type="date" className="w-40" aria-label="To date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
          <Button size="md" variant="secondary" disabled={!from || !to || from > to} onClick={() => go({ range: "custom", from, to })}>Apply</Button>
        </>
      ) : null}
    </div>
  );
}

/** A select that writes one query parameter. */
export function ParamSelect({ name, value, options, label, className }: { name: string; value: string; options: { value: string; label: string }[]; label: string; className?: string }) {
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  return (
    <Select aria-label={label} className={className ?? "w-44"} value={value} onChange={(e) => {
      const next = new URLSearchParams(sp.toString());
      if (e.target.value) next.set(name, e.target.value); else next.delete(name);
      next.delete("page");
      router.push(`${path}?${next.toString()}`);
    }}>
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </Select>
  );
}

/** Text search that writes ?q= on submit. */
export function SearchBox({ value, placeholder }: { value: string; placeholder: string }) {
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  const [q, setQ] = useState(value);
  return (
    <form className="flex" onSubmit={(e) => {
      e.preventDefault();
      const next = new URLSearchParams(sp.toString());
      if (q.trim()) next.set("q", q.trim()); else next.delete("q");
      next.delete("page");
      router.push(`${path}?${next.toString()}`);
    }}>
      <Input className="w-56" type="search" aria-label="Search" placeholder={placeholder} value={q} onChange={(e) => setQ(e.target.value)} />
    </form>
  );
}

/** Previous / next page links. */
export function Pager({ page, hasNext, total }: { page: number; hasNext: boolean; total?: number | null }) {
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  const to = (p: number) => {
    const next = new URLSearchParams(sp.toString());
    next.set("page", String(p));
    router.push(`${path}?${next.toString()}`);
  };
  return (
    <div className="flex items-center justify-between px-1 py-3 text-sm text-muted">
      <span>{total != null ? `${total} record${total === 1 ? "" : "s"}` : ""}</span>
      <div className="flex items-center gap-2">
        <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => to(page - 1)}>Previous</Button>
        <span>Page {page}</span>
        <Button size="sm" variant="secondary" disabled={!hasNext} onClick={() => to(page + 1)}>Next</Button>
      </div>
    </div>
  );
}
