import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { parseRange } from "@/lib/range";
import { isExportFormat, reportFile } from "@/lib/export";
import { buildReport, isReportKind, ReportError } from "@/lib/reports";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET /api/exports/<report>?format=csv|xlsx|pdf&range=…&from=…&to=…
 * Runs as the signed-in user (row-level security applies); the report checks permissions
 * and leaves out costs for users who may not see them.
 */
export async function GET(req: Request, { params }: { params: Promise<{ kind: string }> }) {
  const s = await getSession();
  if (!s) return NextResponse.json({ error: { code: "NOT_AUTHENTICATED", message: "Sign in again." } }, { status: 401 });
  const { kind } = await params;
  const url = new URL(req.url);
  const sp = Object.fromEntries(url.searchParams.entries());
  const format = sp.format ?? "csv";
  if (!isReportKind(kind) || !isExportFormat(format)) {
    return NextResponse.json({ error: { code: "BAD_REQUEST", message: "Unknown report or format." } }, { status: 400 });
  }
  const range = parseRange(sp, "last30");
  if (range.error) return NextResponse.json({ error: { code: "BAD_REQUEST", message: range.error } }, { status: 400 });
  const asOf = sp.as_of && !Number.isNaN(Date.parse(sp.as_of)) ? new Date(sp.as_of).toISOString() : null;
  try {
    const supabase = await supabaseServer();
    const report = await buildReport(supabase, s, kind, {
      range, asOf,
      category: UUID.test(sp.category ?? "") ? sp.category : undefined,
      product: UUID.test(sp.product ?? "") ? sp.product : undefined,
      q: sp.q?.slice(0, 60),
      status: /^[a-z_]{1,30}$/.test(sp.status ?? "") ? sp.status : undefined,
      type: /^[a-z_]{1,40}$/.test(sp.type ?? "") ? sp.type : undefined,
    });
    return await reportFile(report, format, { business: s.business.display_name, generatedBy: s.user.full_name }, kind.replace("_", "-"));
  } catch (e) {
    if (e instanceof ReportError) {
      const status = e.code === "PERMISSION_DENIED" ? 403 : e.code === "BAD_REQUEST" ? 400 : 500;
      return NextResponse.json({ error: { code: e.code, message: e.message } }, { status });
    }
    throw e;
  }
}
