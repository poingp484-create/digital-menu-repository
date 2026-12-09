import { RANGE_LABELS, resolveRange, ymdString, type RangePreset } from "@pos-suite/shared";

export interface ResolvedRange { preset: RangePreset; from: Date; to: Date; fromYmd: string; toYmd: string; label: string; error?: string }

const PRESETS = Object.keys(RANGE_LABELS) as RangePreset[];
const YMD = /^\d{4}-\d{2}-\d{2}$/;

/** Reads ?range=&from=&to= (business dates, inclusive). Falls back to the default preset on bad input. */
export function parseRange(sp: Record<string, string | string[] | undefined>, fallback: RangePreset = "today"): ResolvedRange {
  const raw = typeof sp.range === "string" ? sp.range : fallback;
  const preset = (PRESETS.includes(raw as RangePreset) ? raw : fallback) as RangePreset;
  if (preset === "custom") {
    const f = typeof sp.from === "string" ? sp.from : "";
    const t = typeof sp.to === "string" ? sp.to : "";
    if (YMD.test(f) && YMD.test(t)) {
      try {
        const r = resolveRange("custom", new Date(), { from: f, to: t });
        if (r.to.getTime() - r.from.getTime() > 366 * 2 * 86_400_000) throw new Error("A custom range can be at most two years.");
        return { preset, ...r, fromYmd: f, toYmd: t, label: `${f} to ${t}` };
      } catch (e) {
        const r = resolveRange(fallback);
        return { preset: fallback, ...r, fromYmd: ymdString(r.from), toYmd: ymdString(new Date(r.to.getTime() - 1)), label: RANGE_LABELS[fallback], error: (e as Error).message };
      }
    }
    const r = resolveRange(fallback);
    return { preset: fallback, ...r, fromYmd: ymdString(r.from), toYmd: ymdString(new Date(r.to.getTime() - 1)), label: RANGE_LABELS[fallback], error: "Choose both dates for a custom range." };
  }
  const r = resolveRange(preset);
  return { preset, ...r, fromYmd: ymdString(r.from), toYmd: ymdString(new Date(r.to.getTime() - 1)), label: RANGE_LABELS[preset] };
}

/** Query-string for the same period, for export links. */
export function rangeQs(r: ResolvedRange): string {
  return new URLSearchParams(r.preset === "custom" ? { range: "custom", from: r.fromYmd, to: r.toYmd } : { range: r.preset }).toString();
}
