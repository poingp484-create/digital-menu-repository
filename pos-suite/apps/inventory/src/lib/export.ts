import "server-only";
import ExcelJS from "exceljs";
import type { Report } from "./report-types";
import { isNumeric } from "./report-types";
import { renderReportPdf } from "./report-pdf";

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
  wb.creator = "POS Suite Inventory";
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

// ---------------------------------------------------------------------------
// Report → file. CSV holds every section one after another; Excel has a sheet per section.
// ---------------------------------------------------------------------------

export type ExportFormat = "csv" | "xlsx" | "pdf";
export const isExportFormat = (v: unknown): v is ExportFormat => v === "csv" || v === "xlsx" || v === "pdf";

function sectionCols(sec: Report["sections"][number]): Column<unknown>[] {
  return sec.cols.map((c) => ({ header: c.header, value: c.value as (r: unknown) => string | number | null | undefined, numeric: isNumeric(c.kind), width: c.width ? Math.max(10, c.width) : undefined }));
}

export function reportCsv(report: Report): string {
  const parts: string[] = [];
  const multi = report.sections.length > 1;
  for (const sec of report.sections) {
    const csv = toCsv(sec.rows, sectionCols(sec)).replace(/^﻿/, "");
    parts.push(multi ? `${neutralize(sec.title)}\r\n${csv}` : csv);
  }
  return "﻿" + parts.join("\r\n");
}

export async function reportFile(report: Report, format: ExportFormat, meta: { business: string; generatedBy: string }, baseName: string) {
  const stamp = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
  const name = `${baseName}-${stamp}.${format}`;
  if (format === "csv") return fileResponse(reportCsv(report), name, "csv");
  if (format === "xlsx") {
    const used = new Set<string>();
    const sheets = report.sections.map((sec, i) => {
      let n = sec.title.replace(/[\\/?*[\]:]/g, " ").slice(0, 28) || `Sheet ${i + 1}`;
      while (used.has(n)) n = `${n.slice(0, 25)} ${i + 1}`;
      used.add(n);
      return { name: n, rows: sec.rows, cols: sectionCols(sec), title: `${report.title}${report.period ? ` · ${report.period}` : ""} · ${sec.title}` };
    });
    return fileResponse(await toXlsx(sheets), name, "xlsx");
  }
  return fileResponse(Buffer.from(await renderReportPdf(report, meta)), name, "pdf");
}
