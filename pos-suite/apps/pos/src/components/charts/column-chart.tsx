"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatINR } from "@pos-suite/shared";

export interface Column { key: string; label: string; value: number; detail?: { label: string; value: string }[] }

/** Formats are named (not functions) so server pages can pass them to this client component. */
export type ValueFormat = "inr" | "count";
const FORMATS: Record<ValueFormat, (v: number) => string> = {
  inr: (v) => formatINR(v),
  count: (v) => v.toLocaleString("en-IN"),
};

/** Rounds an axis maximum up to a clean step (1, 2, 2.5, 5 × 10^n) and returns the ticks. */
export function niceTicks(max: number, count = 4): number[] {
  if (!(max > 0)) return [0, 1];
  const raw = max / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 2.5, 5, 10].find((m) => m * mag >= raw) ?? 10) * mag;
  const top = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = 0; v <= top + step / 2; v += step) ticks.push(Math.round(v * 100) / 100);
  return ticks;
}

/** Axis labels: in full under 10,000, compact above (10K, 1.2L, 1Cr), one style per axis. */
export function axisLabel(v: number, compact: boolean): string {
  if (!compact) return v.toLocaleString("en-IN");
  if (v >= 1e7) return `${+(v / 1e7).toFixed(1)}Cr`;
  if (v >= 1e5) return `${+(v / 1e5).toFixed(1)}L`;
  if (v >= 1e3) return `${+(v / 1e3).toFixed(1)}K`;
  return String(v);
}

const H = 220;          // plot height
const PAD_L = 52;       // room for y labels
const PAD_B = 28;       // room for x labels
const PAD_T = 10;
const MAX_BAR = 24;

/**
 * Single-series column chart (one colour, so no legend: the card title names the series).
 * Every column is focusable and carries its own tooltip; a table view holds every value.
 */
export function ColumnChart({ columns, valueLabel, valueFormat, ariaLabel }: {
  columns: Column[]; valueLabel: string; valueFormat: ValueFormat; ariaLabel: string;
}) {
  const format = FORMATS[valueFormat];
  const [active, setActive] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e!.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [table]);

  const ticks = useMemo(() => niceTicks(Math.max(0, ...columns.map((c) => c.value))), [columns]);
  const top = ticks[ticks.length - 1]!;
  const compact = top >= 10_000;
  const plotW = Math.max(120, width - PAD_L - 8);
  const band = plotW / Math.max(1, columns.length);
  const barW = Math.max(2, Math.min(MAX_BAR, band - 2));
  const y = (v: number) => PAD_T + H - (Math.max(0, v) / top) * H;
  // Show at most ~10 x labels so they never collide.
  const every = Math.max(1, Math.ceil(columns.length / Math.max(1, Math.floor(plotW / 64))));

  return (
    <div>
      <div className="mb-2 flex justify-end">
        <button type="button" className="text-xs font-medium text-accent hover:underline" onClick={() => setTable((t) => !t)} aria-pressed={table}>
          {table ? "Show chart" : "Show as table"}
        </button>
      </div>
      {table ? (
        <div className="max-h-72 overflow-auto rounded-md border border-line">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-canvas text-left text-xs text-muted">
              <tr><th className="px-3 py-2 font-medium">Period</th><th className="px-3 py-2 text-right font-medium">{valueLabel}</th>
                {columns[0]?.detail?.map((d) => <th key={d.label} className="px-3 py-2 text-right font-medium">{d.label}</th>)}</tr>
            </thead>
            <tbody>
              {columns.map((c) => (
                <tr key={c.key} className="border-t border-line">
                  <td className="px-3 py-1.5">{c.label}</td>
                  <td className="num px-3 py-1.5 text-right">{format(c.value)}</td>
                  {c.detail?.map((d) => <td key={d.label} className="num px-3 py-1.5 text-right">{d.value}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div
          ref={wrap}
          className="relative"
          onMouseLeave={() => setActive(null)}
        >
          <svg width="100%" height={H + PAD_T + PAD_B} role="img" aria-label={ariaLabel} viewBox={`0 0 ${width} ${H + PAD_T + PAD_B}`}>
            {ticks.map((t) => (
              <g key={t}>
                <line x1={PAD_L} x2={width} y1={y(t)} y2={y(t)} stroke="var(--color-line)" strokeWidth={1} />
                <text x={PAD_L - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize={11} fill="var(--color-muted)">{axisLabel(t, compact)}</text>
              </g>
            ))}
            {columns.map((c, i) => {
              const x = PAD_L + i * band + (band - barW) / 2;
              const h = Math.max(0, PAD_T + H - y(c.value));
              const r = Math.min(4, barW / 2, h);
              const yy = PAD_T + H - h;
              // Rounded data-end, square at the baseline.
              const d = h <= 0 ? "" : `M${x},${PAD_T + H} V${yy + r} Q${x},${yy} ${x + r},${yy} H${x + barW - r} Q${x + barW},${yy} ${x + barW},${yy + r} V${PAD_T + H} Z`;
              return (
                <g key={c.key}>
                  {d ? <path d={d} fill="var(--color-chart)" opacity={active === null || active === i ? 1 : 0.55} /> : null}
                  <rect
                    x={PAD_L + i * band} y={PAD_T} width={band} height={H} fill="transparent"
                    tabIndex={0} role="button" aria-label={`${c.label}: ${format(c.value)}`}
                    onMouseEnter={() => setActive(i)} onFocus={() => setActive(i)} onBlur={() => setActive(null)}
                    style={{ outline: "none" }}
                  />
                  {i % every === 0 ? (
                    <text x={PAD_L + i * band + band / 2} y={PAD_T + H + 18} textAnchor="middle" fontSize={11} fill="var(--color-muted)">{c.label}</text>
                  ) : null}
                </g>
              );
            })}
            <line x1={PAD_L} x2={width} y1={PAD_T + H} y2={PAD_T + H} stroke="var(--color-line-strong)" strokeWidth={1} />
          </svg>
          {active !== null && columns[active] ? (
            <div
              role="status"
              className="pointer-events-none absolute z-10 min-w-36 rounded-md border border-line bg-surface px-3 py-2 text-xs shadow-md"
              style={{
                left: Math.min(Math.max(0, PAD_L + active * band + band / 2 - 72), Math.max(0, width - 160)),
                top: Math.max(0, y(columns[active]!.value) - 64),
              }}
            >
              <div className="num text-sm font-semibold text-ink">{format(columns[active]!.value)}</div>
              <div className="flex items-center gap-1.5 text-muted">
                <span className="inline-block h-0.5 w-3 rounded" style={{ background: "var(--color-chart)" }} />
                {valueLabel} · {columns[active]!.label}
              </div>
              {columns[active]!.detail?.map((d) => (
                <div key={d.label} className="mt-0.5 flex justify-between gap-3 text-ink-2"><span>{d.label}</span><span className="num">{d.value}</span></div>
              ))}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
