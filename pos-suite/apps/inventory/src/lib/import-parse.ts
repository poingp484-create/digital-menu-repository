/** Columns accepted by the product import (header names, case-insensitive). */
export const IMPORT_COLUMNS = [
  "sku", "name", "selling_price", "category", "brand", "barcode", "unit", "price_includes_tax", "gst_rate", "hsn_sac",
  "min_stock_level", "reorder_quantity", "description", "allow_fractional_qty", "track_inventory", "cost", "opening_stock", "supplier",
] as const;
export type ImportRow = Partial<Record<(typeof IMPORT_COLUMNS)[number], string>>;
export const MAX_IMPORT_ROWS = 2000;

/** RFC 4180 CSV parser: quoted fields, doubled quotes, CRLF/LF, a leading BOM. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const s = text.replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += ch;
    } else if (ch === '"' && field === "") quoted = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && s[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += ch;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

/**
 * Turns a header row + data rows into import objects. Unknown columns are reported;
 * missing required columns (sku, name, selling_price) stop the import.
 */
export function rowsToImport(table: string[][]): { rows: ImportRow[]; unknown: string[]; missing: string[] } {
  if (table.length === 0) return { rows: [], unknown: [], missing: ["sku", "name", "selling_price"] };
  const header = table[0]!.map((h) => h.trim().toLowerCase().replace(/\s+/g, "_"));
  const known = new Set<string>(IMPORT_COLUMNS);
  const unknown = header.filter((h) => h && !known.has(h));
  const missing = ["sku", "name", "selling_price"].filter((c) => !header.includes(c));
  const rows = table.slice(1).map((cells) => {
    const r: ImportRow = {};
    header.forEach((h, i) => {
      if (known.has(h)) {
        const v = (cells[i] ?? "").trim();
        // A leading apostrophe is how spreadsheets mark text; it is not part of the value.
        if (v !== "") r[h as keyof ImportRow] = v.startsWith("'") ? v.slice(1) : v;
      }
    });
    return r;
  });
  return { rows, unknown, missing };
}

export const TEMPLATE_CSV =
  "sku,name,selling_price,category,brand,barcode,unit,price_includes_tax,gst_rate,hsn_sac,min_stock_level,reorder_quantity,description,allow_fractional_qty,track_inventory,cost,opening_stock,supplier\r\n" +
  "RICE-5KG,Basmati rice 5 kg,450,Groceries,Acme,8901234567890,pcs,yes,5,1006,5,20,,no,yes,380,24,\r\n";
