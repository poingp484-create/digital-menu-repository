import Link from "next/link";
import { formatDateTime } from "@pos-suite/shared";
import { requirePagePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { Card } from "@/components/ui/card";
import { Notice, PageHeader } from "@/components/ui/page";
import { Badge } from "@/components/ui/badge";
import { EmptyRow, Table, TD, TH, THead, TR } from "@/components/ui/table";
import { Pager, ParamSelect } from "@/components/filters/range-filter";
import { ResolveAlert } from "./alert-actions";

export const metadata = { title: "Alerts" };
const PAGE = 50;
const TYPE_LABEL: Record<string, string> = {
  low_stock: "Low stock", out_of_stock: "Out of stock", stock_discrepancy: "Count difference", overdue_delivery: "Overdue delivery",
  unusual_sales: "Unusual sales", approval_pending: "Approval pending",
};
const SEVERITY_TONE = { info: "info", warning: "warning", critical: "danger" } as const;

function entityLink(type: string | null, id: string | null): string | null {
  if (!id) return null;
  switch (type) {
    case "product": return `/inventory/${id}`;
    case "purchase_order": return `/purchases/${id}`;
    case "stock_count": return `/counts/${id}`;
    case "approval_request": return "/approvals";
    default: return null;
  }
}

export default async function AlertsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePagePermission("alerts.view");
  const sp = await searchParams;
  const status = sp.status === "resolved" ? "resolved" : "open";
  const type = typeof sp.type === "string" && sp.type in TYPE_LABEL ? sp.type : "";
  const page = Math.max(1, Number(sp.page) || 1);
  const supabase = await supabaseServer();
  await supabase.rpc("inventory_refresh_alerts");
  let q = supabase.from("alerts").select("id, type, severity, title, message, entity_type, entity_id, created_at, resolved_at", { count: "exact" })
    .eq("status", status).in("type", type ? [type] : Object.keys(TYPE_LABEL)).order("created_at", { ascending: false }).range((page - 1) * PAGE, page * PAGE - 1);
  if (status === "resolved") q = q.order("resolved_at", { ascending: false });
  const { data, count, error } = await q;
  return (
    <div>
      <PageHeader title="Alerts" description="Stock problems that need attention. Low and out-of-stock alerts close by themselves when stock is back above the minimum." />
      <div className="mb-3 flex flex-wrap gap-2">
        <ParamSelect name="status" label="Status" className="w-36" value={status} options={[{ value: "open", label: "Open" }, { value: "resolved", label: "Resolved" }]} />
        <ParamSelect name="type" label="Type" className="w-48" value={type} options={[{ value: "", label: "All stock alerts" }, ...Object.entries(TYPE_LABEL).map(([value, label]) => ({ value, label }))]} />
      </div>
      {error ? <Notice tone="danger" className="mb-3">Could not load alerts.</Notice> : null}
      <Card>
        <Table>
          <THead><tr><TH>When</TH><TH>Type</TH><TH>Alert</TH><TH /></tr></THead>
          <tbody>
            {(data ?? []).length === 0 ? <EmptyRow colSpan={4}>{status === "open" ? "No open alerts." : "No resolved alerts."}</EmptyRow> : null}
            {(data ?? []).map((a) => {
              const href = entityLink(a.entity_type, a.entity_id);
              return (
                <TR key={a.id}>
                  <TD className="whitespace-nowrap text-ink-2">{formatDateTime(a.created_at)}</TD>
                  <TD><Badge tone={SEVERITY_TONE[a.severity as keyof typeof SEVERITY_TONE] ?? "neutral"}>{TYPE_LABEL[a.type] ?? a.type}</Badge></TD>
                  <TD>{href ? <Link className="font-medium hover:underline" href={href}>{a.title}</Link> : <span className="font-medium">{a.title}</span>}{a.message ? <div className="text-[13px] text-ink-2">{a.message}</div> : null}</TD>
                  <TD className="text-right">{status === "open" ? <ResolveAlert id={a.id} /> : <span className="text-xs text-muted">{a.resolved_at ? formatDateTime(a.resolved_at) : ""}</span>}</TD>
                </TR>
              );
            })}
          </tbody>
        </Table>
      </Card>
      <Pager page={page} hasNext={(count ?? 0) > page * PAGE} total={count} />
    </div>
  );
}
