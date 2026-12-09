/**
 * A report is a list of titled tables. Screens, CSV, Excel and PDF all render the same
 * sections, so the figures in every format agree.
 */
export type CellKind = "text" | "money" | "qty" | "int" | "pct" | "date" | "datetime";
export interface RCol<T> { header: string; value: (row: T) => string | number | null | undefined; kind?: CellKind; width?: number }
export interface Section<T = unknown> { title: string; note?: string; cols: RCol<T>[]; rows: T[] }
export interface Report { title: string; period?: string; notes?: string[]; sections: Section[] }

export const section = <T,>(s: Section<T>) => s as unknown as Section;

const IST = 330 * 60_000;
function ist(v: string | number, withTime: boolean): string {
  const d = new Date(new Date(v).getTime() + IST);
  const p = (n: number) => String(n).padStart(2, "0");
  const date = `${p(d.getUTCDate())}-${p(d.getUTCMonth() + 1)}-${d.getUTCFullYear()}`;
  return withTime ? `${date} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}` : date;
}

/** Display text for one cell (screen and PDF). CSV and Excel use the raw value. */
export function displayCell(kind: CellKind | undefined, v: string | number | null | undefined): string {
  if (v === null || v === undefined || v === "") return "";
  switch (kind) {
    case "money": return Number(v).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    case "qty": return Number(v).toLocaleString("en-IN", { maximumFractionDigits: 3 });
    case "int": return Number(v).toLocaleString("en-IN");
    case "pct": return `${Number(v).toFixed(1)}%`;
    case "date": return /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? String(v).split("-").reverse().join("-") : ist(v, false);
    case "datetime": return ist(v, true);
    default: return String(v);
  }
}

export const isNumeric = (k: CellKind | undefined) => k === "money" || k === "qty" || k === "int" || k === "pct";
