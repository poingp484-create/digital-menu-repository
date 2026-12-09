import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { parseRange } from "@/lib/range";
import { fileResponse, toCsv, toXlsx, type Column } from "@/lib/export";
import { buildReport, isReportTab, type RCol } from "@/lib/report-defs";
import { renderReportPdf } from "@/lib/report-pdf";

/**
 * Report download as CSV, Excel or PDF. Requires reports.financial; the report_* database
 * functions check the permission again and scope every figure to the caller's business.
 */
export async function GET(req: Request, { params }: { params: Promise<{ tab: string }> }) {
  const s = await getSession();
  if (!s) return NextResponse.json({ error: { code: "NOT_AUTHENTICATED", message: "Sign in again." } }, { status: 401 });
  if (!s.perms.has("reports.financial")) return NextResponse.json({ error: { code: "PERMISSION_DENIED", message: "Not allowed." } }, { status: 403 });
  const { tab } = await params;
  if (!isReportTab(tab)) return NextResponse.json({ error: { code: "NOT_FOUND", message: "Unknown report." } }, { status: 404 });
  const sp = Object.fromEntries(new URL(req.url).searchParams);
  const range = parseRange(sp, "this_month");
  if (range.error) return NextResponse.json({ error: { code: "INVALID_RANGE", message: range.error } }, { status: 400 });
  const format = sp.format === "xlsx" ? "xlsx" : sp.format === "pdf" ? "pdf" : "csv";

  let report;
  try {
    report = await buildReport(await supabaseServer(), tab, range.from, range.to);
  } catch {
    return NextResponse.json({ error: { code: "UNKNOWN", message: "The report could not be generated." } }, { status: 500 });
  }
  const period = range.fromYmd === range.toYmd ? range.fromYmd : `${range.fromYmd} to ${range.toYmd}`;
  const name = `${tab}_${range.fromYmd}_to_${range.toYmd}.${format}`;

  const toCols = (cols: RCol<unknown>[]): Column<unknown>[] =>
    cols.map((c) => ({ header: c.header, value: c.value, numeric: !!c.kind && c.kind !== "text", width: c.width }));

  if (format === "pdf") {
    const bytes = await renderReportPdf(report, {
      business: s.business.legal_name || s.business.display_name, gstin: s.business.gstin, period, generatedBy: s.user.full_name,
    });
    return fileResponse(Buffer.from(bytes), name, "pdf");
  }
  if (format === "xlsx") {
    return fileResponse(await toXlsx(report.sections.map((sec) => ({
      name: sec.title.replace(/[\\/?*[\]:]/g, " "), rows: sec.rows, cols: toCols(sec.cols),
      title: `${report.title} · ${sec.title} · ${period}`,
    }))), name, "xlsx");
  }
  // CSV: one block per section, separated by a blank line and a title row.
  const blocks = report.sections.map((sec, i) => {
    const body = toCsv(sec.rows, toCols(sec.cols)).replace(/^﻿/, "");
    return report.sections.length > 1 ? `${i ? "\r\n" : ""}${sec.title}\r\n${body}` : body;
  });
  return fileResponse("﻿" + blocks.join(""), name, "csv");
}
