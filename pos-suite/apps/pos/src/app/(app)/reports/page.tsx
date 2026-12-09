import Link from "next/link";
import { requirePagePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { parseRange } from "@/lib/range";
import { alignRight, buildReport, cellKind, displayCell, isReportTab, REPORT_TABS, type Report, type ReportTab } from "@/lib/report-defs";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Notice, PageHeader } from "@/components/ui/page";
import { EmptyRow, Table, TD, TH, THead, TR } from "@/components/ui/table";
import { RangeFilter } from "@/components/filters/range-filter";
import { ColumnChart } from "@/components/charts/column-chart";
import { cn } from "@/lib/utils";

export const metadata = { title: "Reports" };

export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePagePermission("reports.financial");
  const sp = await searchParams;
  const tab: ReportTab = isReportTab(sp.tab) ? sp.tab : "summary";
  const range = parseRange(sp, "this_month");
  const keep = new URLSearchParams();
  for (const k of ["range", "from", "to"]) if (typeof sp[k] === "string") keep.set(k, sp[k] as string);
  const tabHref = (t: ReportTab) => `/reports?${new URLSearchParams({ ...Object.fromEntries(keep), tab: t }).toString()}`;
  const exportHref = (format: string) => `/api/reports/${tab}?${new URLSearchParams({ ...Object.fromEntries(keep), format }).toString()}`;

  let report: Report | null = null;
  try {
    report = await buildReport(await supabaseServer(), tab, range.from, range.to);
  } catch {
    report = null;
  }

  return (
    <div>
      <PageHeader
        title="Reports"
        description={`${REPORT_TABS[tab]} · ${range.label}`}
        actions={report ? (
          <div className="flex items-center gap-1.5 text-sm">
            <span className="mr-1 text-muted">Download</span>
            {(["pdf", "xlsx", "csv"] as const).map((f) => (
              <a key={f} href={exportHref(f)} className="rounded-md border border-line bg-surface px-2.5 py-1.5 font-medium text-ink-2 hover:border-line-strong hover:text-ink" download>
                {f === "xlsx" ? "Excel" : f.toUpperCase()}
              </a>
            ))}
          </div>
        ) : null}
      />
      <nav aria-label="Report" className="mb-3 flex flex-wrap gap-1 border-b border-line">
        {(Object.keys(REPORT_TABS) as ReportTab[]).map((t) => (
          <Link key={t} href={tabHref(t)} aria-current={t === tab ? "page" : undefined}
            className={cn("-mb-px border-b-2 px-3 py-2 text-sm font-medium",
              t === tab ? "border-accent text-ink" : "border-transparent text-muted hover:text-ink")}>
            {REPORT_TABS[t]}
          </Link>
        ))}
      </nav>
      <div className="mb-4 flex flex-wrap gap-2">
        <RangeFilter preset={range.preset} fromYmd={range.fromYmd} toYmd={range.toYmd} />
      </div>
      {range.error ? <Notice tone="warning" className="mb-3">{range.error}</Notice> : null}
      {!report ? <Notice tone="danger">This report could not be loaded. Refresh the page to try again.</Notice> : null}

      {report && tab === "sales" && report.sections[0]!.rows.length > 1 ? (
        <Card className="mb-4 p-4">
          <ColumnChart
            ariaLabel={`Net sales, ${range.label}`}
            valueLabel="Net sales"
            valueFormat="inr"
            columns={(report.sections[0]!.rows as { bucket: string; net_sales: number; bills: number }[]).map((r) => ({
              key: r.bucket, label: r.bucket.slice(5).split("-").reverse().join("/"), value: Number(r.net_sales),
              detail: [{ label: "Bills", value: String(r.bills) }],
            }))}
          />
        </Card>
      ) : null}

      <div className="space-y-4">
        {report?.sections.map((sec) => (
          <Card key={sec.key}>
            <CardHeader><CardTitle>{sec.title}</CardTitle><span className="text-xs text-muted">{sec.rows.length} rows</span></CardHeader>
            {sec.note ? <p className="border-b border-line px-4 py-2 text-xs text-muted">{sec.note}</p> : null}
            <Table>
              <THead>
                <tr>{sec.cols.map((c) => <TH key={c.header} className={alignRight(c, c.kind) ? "text-right" : undefined}>{c.header}</TH>)}</tr>
              </THead>
              <tbody>
                {sec.rows.length === 0 ? <EmptyRow colSpan={sec.cols.length}>No data for this period.</EmptyRow> : null}
                {sec.rows.map((row, i) => (
                  <TR key={i}>
                    {sec.cols.map((c) => {
                      const kind = cellKind(c, row);
                      return <TD key={c.header} className={alignRight(c, kind) ? "num text-right" : undefined}>{displayCell(kind, c.value(row))}</TD>;
                    })}
                  </TR>
                ))}
              </tbody>
            </Table>
          </Card>
        ))}
      </div>
    </div>
  );
}
