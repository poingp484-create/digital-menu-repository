import "server-only";
import ExcelJS from "exceljs";

export interface Column<T> { header: string; value: (row: T) => string | number | null | undefined; numeric?: boolean; width?: number }

/** Text cells that start with = + - @ (or tab/CR) are prefixed with ' so spreadsheet apps never run them as formulas. */
export function neutralize(v: string): string {
  return /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
}

export function toCsv<T>(rows: T[], cols: Column<T>[]): string {
  const esc = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const lines = [cols.map((c) => esc(c.header)).join(",")];
  for (const r of rows) {
    lines.push(cols.map((c) => {
      const v = c.value(r);
      if (v === null || v === undefined) return "";
      return typeof v === "number" || c.numeric ? String(v) : esc(neutralize(String(v)));
    }).join(","));
  }
  return "\uFEFF" + lines.join("\r\n") + "\r\n"; // BOM so Excel opens UTF-8 (₹, names) correctly
}

export async function toXlsx<T>(sheets: { name: string; rows: T[]; cols: Column<T>[]; title?: string }[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "POS Suite";
  wb.created = new Date();
  for (const s of sheets) {
    const ws = wb.addWorksheet(s.name.slice(0, 31));
    let start = 1;
    if (s.title) {
      ws.getCell(1, 1).value = s.title;
      ws.getCell(1, 1).font = { bold: true, size: 12 };
      start = 3;
    }
    const header = ws.getRow(start);
    s.cols.forEach((c, i) => {
      header.getCell(i + 1).value = c.header;
      ws.getColumn(i + 1).width = c.width ?? Math.max(12, c.header.length + 2);
      if (c.numeric) ws.getColumn(i + 1).numFmt = "#,##0.00";
    });
    header.font = { bold: true };
    s.rows.forEach((r, ri) => {
      const row = ws.getRow(start + 1 + ri);
      s.cols.forEach((c, i) => {
        const v = c.value(r);
        row.getCell(i + 1).value = v === null || v === undefined ? null : c.numeric ? Number(v) : typeof v === "number" ? v : neutralize(String(v));
      });
    });
    ws.views = [{ state: "frozen", ySplit: start }];
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export function fileResponse(body: string | Buffer, filename: string, format: "csv" | "xlsx" | "pdf") {
  const type = format === "csv" ? "text/csv; charset=utf-8" : format === "xlsx" ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "application/pdf";
  return new Response(typeof body === "string" ? body : new Uint8Array(body), {
    headers: { "Content-Type": type, "Content-Disposition": `attachment; filename="${filename}"`, "Cache-Control": "private, no-store" },
  });
}
