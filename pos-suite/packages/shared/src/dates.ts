/**
 * Date-range presets in the business time zone (Asia/Kolkata, UTC+05:30, no DST).
 * Ranges are half-open [from, to) and returned as ISO strings for the database.
 */
export const BUSINESS_TZ_OFFSET_MIN = 330;

export type RangePreset = "today" | "yesterday" | "last7" | "last30" | "this_month" | "previous_month" | "custom";

export const RANGE_LABELS: Record<RangePreset, string> = {
  today: "Today",
  yesterday: "Yesterday",
  last7: "Last 7 days",
  last30: "Last 30 days",
  this_month: "This month",
  previous_month: "Previous month",
  custom: "Custom range",
};

/** Midnight (business time) of the given local Y-M-D, as a UTC Date. */
export function businessMidnight(y: number, m: number, d: number): Date {
  return new Date(Date.UTC(y, m - 1, d, 0, 0) - BUSINESS_TZ_OFFSET_MIN * 60_000);
}

/** The business-local calendar date of an instant. */
export function businessYMD(at: Date): { y: number; m: number; d: number } {
  const local = new Date(at.getTime() + BUSINESS_TZ_OFFSET_MIN * 60_000);
  return { y: local.getUTCFullYear(), m: local.getUTCMonth() + 1, d: local.getUTCDate() };
}

export function ymdString(at: Date): string {
  const { y, m, d } = businessYMD(at);
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function addDays(y: number, m: number, d: number, days: number) {
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

export function resolveRange(preset: RangePreset, now = new Date(), custom?: { from: string; to: string }): { from: Date; to: Date } {
  const { y, m, d } = businessYMD(now);
  const startToday = businessMidnight(y, m, d);
  const t1 = addDays(y, m, d, 1);
  const startTomorrow = businessMidnight(t1.y, t1.m, t1.d);
  switch (preset) {
    case "today":
      return { from: startToday, to: startTomorrow };
    case "yesterday": {
      const p = addDays(y, m, d, -1);
      return { from: businessMidnight(p.y, p.m, p.d), to: startToday };
    }
    case "last7": {
      const p = addDays(y, m, d, -6);
      return { from: businessMidnight(p.y, p.m, p.d), to: startTomorrow };
    }
    case "last30": {
      const p = addDays(y, m, d, -29);
      return { from: businessMidnight(p.y, p.m, p.d), to: startTomorrow };
    }
    case "this_month": {
      const next = m === 12 ? { y: y + 1, m: 1 } : { y, m: m + 1 };
      return { from: businessMidnight(y, m, 1), to: businessMidnight(next.y, next.m, 1) };
    }
    case "previous_month": {
      const prev = m === 1 ? { y: y - 1, m: 12 } : { y, m: m - 1 };
      return { from: businessMidnight(prev.y, prev.m, 1), to: businessMidnight(y, m, 1) };
    }
    case "custom": {
      if (!custom) throw new Error("custom range needs from/to");
      const [fy, fm, fd] = custom.from.split("-").map(Number) as [number, number, number];
      const [ty, tm, td] = custom.to.split("-").map(Number) as [number, number, number];
      const end = addDays(ty, tm, td, 1); // inclusive end date
      const from = businessMidnight(fy, fm, fd);
      const to = businessMidnight(end.y, end.m, end.d);
      if (!(from < to)) throw new Error("The start date must be on or before the end date.");
      return { from, to };
    }
  }
}

/** The equally long period immediately before a range (for comparisons). */
export function previousPeriod(r: { from: Date; to: Date }): { from: Date; to: Date } {
  const len = r.to.getTime() - r.from.getTime();
  return { from: new Date(r.from.getTime() - len), to: new Date(r.from.getTime()) };
}

export function formatDateTime(iso: string | Date): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
  }).format(typeof iso === "string" ? new Date(iso) : iso);
}

export function formatDate(iso: string | Date): string {
  return new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric" })
    .format(typeof iso === "string" ? new Date(iso) : iso);
}
