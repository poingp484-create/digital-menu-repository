import { formatDateTime, formatINR, ERROR_MESSAGES } from "@pos-suite/shared";
import { requirePagePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Notice, PageHeader } from "@/components/ui/page";
import { Badge } from "@/components/ui/badge";
import { EmptyRow, Table, TD, TH, THead, TR } from "@/components/ui/table";
import { Pager, ParamSelect } from "@/components/filters/range-filter";
import { ResolveAlert, ResolveRejection } from "./alert-actions";

export const metadata = { title: "Alerts" };
const PAGE = 50;

const TYPE_LABEL: Record<string, string> = {
  low_stock: "Low stock", out_of_stock: "Out of stock", cash_discrepancy: "Cash difference", approval_pending: "Approval pending",
  offline_sync_rejected: "Offline bill rejected", late_offline_sync: "Late offline sync", offline_price_mismatch: "Offline price mismatch",
  unusual_sales: "Unusual sales", stock_discrepancy: "Stock discrepancy", overdue_delivery: "Overdue delivery",
};
const SEVERITY_TONE = { info: "info", warning: "warning", critical: "danger" } as const;

type Payload = { items?: { product_id: string; quantity: number | string }[]; payments?: { amount: string }[]; offline_created_at?: string };

export default async function AlertsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePagePermission("alerts.view");
  const sp = await searchParams;
  const status = sp.status === "resolved" ? "resolved" : "open";
  const type = typeof sp.type === "string" && sp.type in TYPE_LABEL ? sp.type : "";
  const page = Math.max(1, Number(sp.page) || 1);
  const supabase = await supabaseServer();
  const canRejections = s.perms.has("sales.view_all");

  let q = supabase.from("alerts").select("id, type, severity, title, message, entity_type, entity_id, status, created_at, resolved_at, resolved_by", { count: "exact" })
    .eq("status", status).order("created_at", { ascending: false }).range((page - 1) * PAGE, page * PAGE - 1);
  if (type) q = q.eq("type", type);
  const [{ data: alerts, count, error }, rej, { data: staff }] = await Promise.all([
    q,
    canRejections
      ? supabase.from("offline_sync_rejections").select("id, user_id, client_txn_id, device_id, payload, error_code, error_detail, created_at, attempts").eq("status", "open").order("created_at").limit(100)
      : Promise.resolve({ data: [] as never[], error: null }),
    supabase.from("staff_directory").select("id, full_name"),
  ]);
  const rejections = rej.data ?? [];
  const productIds = [...new Set(rejections.flatMap((r) => ((r.payload as Payload).items ?? []).map((i) => i.product_id)))];
  const { data: products } = productIds.length
    ? await supabase.from("products").select("id, name").in("id", productIds)
    : { data: [] as { id: string; name: string }[] };
  const who = (id: string | null) => staff?.find((u) => u.id === id)?.full_name ?? "—";
  const pname = (id: string) => products?.find((p) => p.id === id)?.name ?? "Unknown product";

  return (
    <div>
      <PageHeader title="Alerts" description="Stock, cash and sync problems that need someone to look at them." />

      {canRejections && rejections.length > 0 ? (
        <Card className="mb-5 border-danger/30">
          <CardHeader>
            <CardTitle>Offline bills the server refused ({rejections.length})</CardTitle>
            <span className="text-xs text-muted">Kept in full; nothing was lost. Decide what to do with each.</span>
          </CardHeader>
          <Table>
            <THead><tr><TH>Billed offline</TH><TH>Cashier</TH><TH>Items</TH><TH className="text-right">Collected</TH><TH>Why it was refused</TH><TH /></tr></THead>
            <tbody>
              {rejections.map((r) => {
                const p = r.payload as Payload;
                const paid = (p.payments ?? []).reduce((a, x) => a + Number(x.amount || 0), 0);
                const items = (p.items ?? []).map((i) => `${pname(i.product_id)} × ${i.quantity}`).join(", ");
                const why = ERROR_MESSAGES[r.error_code as keyof typeof ERROR_MESSAGES] ?? r.error_code;
                return (
                  <TR key={r.id} className="align-top">
                    <TD className="whitespace-nowrap">{formatDateTime(p.offline_created_at ?? r.created_at)}<div className="text-xs text-muted">Synced {formatDateTime(r.created_at)}{r.attempts > 1 ? ` · ${r.attempts} attempts` : ""}</div></TD>
                    <TD>{who(r.user_id)}</TD>
                    <TD className="max-w-xs text-ink-2">{items || "—"}</TD>
                    <TD className="num text-right">{formatINR(paid)}</TD>
                    <TD className="max-w-xs text-ink-2">{why}{r.error_detail ? <div className="break-all text-xs text-muted">{r.error_detail.slice(0, 200)}</div> : null}</TD>
                    <TD className="text-right"><ResolveRejection id={r.id} label={`${who(r.user_id)} collected ${formatINR(paid)} for: ${items}`} /></TD>
                  </TR>
                );
              })}
            </tbody>
          </Table>
        </Card>
      ) : null}

      <div className="mb-3 flex flex-wrap gap-2">
        <ParamSelect name="status" label="Status" value={status === "open" ? "" : "resolved"} options={[{ value: "", label: "Open" }, { value: "resolved", label: "Resolved" }]} />
        <ParamSelect name="type" label="Type" className="w-56" value={type} options={[{ value: "", label: "All types" }, ...Object.entries(TYPE_LABEL).map(([value, label]) => ({ value, label }))]} />
      </div>
      {error ? <Notice tone="danger" className="mb-3">Could not load alerts.</Notice> : null}
      <Card>
        <Table>
          <THead><tr><TH>Raised</TH><TH>Severity</TH><TH>Type</TH><TH>Alert</TH>{status === "resolved" ? <TH>Resolved</TH> : <TH />}</tr></THead>
          <tbody>
            {(alerts ?? []).length === 0 ? <EmptyRow colSpan={5}>{status === "open" ? "No open alerts." : "No resolved alerts."}</EmptyRow> : null}
            {(alerts ?? []).map((a) => (
              <TR key={a.id} className="align-top">
                <TD className="whitespace-nowrap text-ink-2">{formatDateTime(a.created_at)}</TD>
                <TD><Badge tone={SEVERITY_TONE[a.severity as keyof typeof SEVERITY_TONE] ?? "neutral"}>{a.severity}</Badge></TD>
                <TD className="whitespace-nowrap">{TYPE_LABEL[a.type] ?? a.type}</TD>
                <TD><div className="font-medium">{a.title}</div>{a.message ? <div className="text-sm text-ink-2">{a.message}</div> : null}</TD>
                {status === "resolved" ? (
                  <TD className="whitespace-nowrap text-xs text-muted">{a.resolved_at ? formatDateTime(a.resolved_at) : ""}<div>{a.resolved_by ? who(a.resolved_by) : "Automatically"}</div></TD>
                ) : (
                  <TD className="text-right"><ResolveAlert id={a.id} /></TD>
                )}
              </TR>
            ))}
          </tbody>
        </Table>
      </Card>
      <Pager page={page} hasNext={(count ?? 0) > page * PAGE} total={count} />
    </div>
  );
}
