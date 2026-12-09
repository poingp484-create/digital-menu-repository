import Link from "next/link";
import { formatDateTime, formatINR, formatQty } from "@pos-suite/shared";
import { requirePagePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { Card } from "@/components/ui/card";
import { Notice, PageHeader } from "@/components/ui/page";
import { StatusBadge } from "@/components/ui/badge";
import { Pager, ParamSelect } from "@/components/filters/range-filter";
import { ApprovalActions } from "./approval-actions";

export const metadata = { title: "Approvals" };
const PAGE = 30;

const TYPE_LABEL: Record<string, string> = {
  discount: "Discount above limit",
  sale_cancellation: "Bill cancellation",
  refund: "Refund",
  cash_discrepancy: "Cash difference at shift close",
  permission_change: "Role / permission change",
  stock_adjustment: "Stock adjustment",
  damage_writeoff: "Damage write-off",
  stock_count_variance: "Stock count variance",
  supplier_return: "Supplier return",
  cost_change: "Cost change",
};

const INVENTORY_TYPES = ["stock_adjustment", "damage_writeoff", "stock_count_variance", "supplier_return", "cost_change"];

type Req = {
  id: string; type: string; status: string; requested_by: string; reason: string; entity_type: string | null; entity_id: string | null;
  payload: Record<string, unknown>; amount: number | null; decided_by: string | null; decided_at: string | null; decision_note: string | null; created_at: string;
};

function Details({ r, staff }: { r: Req; staff: (id: string | null | undefined) => string }) {
  const p = r.payload ?? {};
  const str = (k: string) => (typeof p[k] === "string" || typeof p[k] === "number" ? String(p[k]) : "");
  switch (r.type) {
    case "discount":
      return <span>Up to {formatINR(str("max_discount_amount"))} off{(p.cart as { discount_percent?: number } | undefined)?.discount_percent ? ` (${(p.cart as { discount_percent: number }).discount_percent}%)` : ""}</span>;
    case "sale_cancellation":
      return <span>Cancel bill {str("invoice_number")} · refund {formatINR(r.amount)} by {str("refund_method")}</span>;
    case "refund": {
      const items = Array.isArray(p.items) ? p.items.length : 0;
      return <span>Refund {formatINR(r.amount)} on bill {str("invoice_number")} · {items} line{items === 1 ? "" : "s"} by {str("refund_method")}</span>;
    }
    case "cash_discrepancy": {
      const d = Number(str("difference"));
      return (
        <span>
          Expected {formatINR(str("expected_cash"))}, counted {formatINR(str("counted_cash"))} ·{" "}
          <span className={d < 0 ? "font-medium text-danger" : "font-medium text-warning"}>{d < 0 ? "short" : "excess"} {formatINR(Math.abs(d))}</span>
        </span>
      );
    }
    case "permission_change": {
      const o = (p.overrides ?? {}) as Record<string, boolean>;
      const n = Object.keys(o).length;
      return <span>{staff(str("user_id"))}: role {str("previous_role")} → {str("role")}{n ? ` · ${n} permission override${n === 1 ? "" : "s"}` : ""}</span>;
    }
    case "stock_adjustment": {
      const q = Number(str("quantity"));
      return (
        <span>
          <Link className="text-accent hover:underline" href={`/inventory/${str("product_id")}`}>{str("name")}</Link> ({str("sku")}) ·{" "}
          {str("bucket") === "damaged" ? "damaged stock" : "sellable stock"} {formatQty(str("previous_qty"))} → <b>{formatQty(str("proposed_qty"))}</b>{" "}
          <span className={q < 0 ? "text-danger" : "text-success"}>({q > 0 ? "+" : ""}{formatQty(q)})</span> · {str("adjustment_number")}
        </span>
      );
    }
    case "damage_writeoff":
      return (
        <span>
          <Link className="text-accent hover:underline" href={`/inventory/${str("product_id")}`}>{str("name")}</Link> ({str("sku")}) ·{" "}
          {formatQty(str("quantity"))} {str("category")} · sellable {formatQty(str("previous_qty"))} → <b>{formatQty(str("proposed_qty"))}</b> · {str("damage_number")}
        </span>
      );
    case "stock_count_variance": {
      const lines = (Array.isArray(p.lines) ? p.lines : []) as { sku: string; name: string; system_qty: number; counted_qty: number; variance: number; explanation: string }[];
      return (
        <div>
          <Link className="text-accent hover:underline" href={`/counts/${str("count_id")}`}>{str("count_number")}</Link>
          <table className="mt-2 w-full max-w-2xl text-xs">
            <thead className="text-left text-muted"><tr><th className="py-1 pr-3 font-medium">Product</th><th className="py-1 pr-3 text-right font-medium">System</th><th className="py-1 pr-3 text-right font-medium">Counted</th><th className="py-1 pr-3 text-right font-medium">Difference</th><th className="py-1 font-medium">Explanation</th></tr></thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.sku} className="border-t border-line">
                  <td className="py-1 pr-3">{l.name} <span className="text-muted">({l.sku})</span></td>
                  <td className="num py-1 pr-3 text-right">{formatQty(l.system_qty)}</td>
                  <td className="num py-1 pr-3 text-right">{formatQty(l.counted_qty)}</td>
                  <td className={`num py-1 pr-3 text-right font-medium ${Number(l.variance) < 0 ? "text-danger" : "text-success"}`}>{Number(l.variance) > 0 ? "+" : ""}{formatQty(l.variance)}</td>
                  <td className="py-1">{l.explanation}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    case "supplier_return": {
      const lines = (Array.isArray(p.lines) ? p.lines : []) as { sku: string; name: string; quantity: number; bucket: string }[];
      return (
        <span>
          {str("return_number")} to {str("supplier")}:{" "}
          {lines.map((l) => `${formatQty(l.quantity)} × ${l.name} (${l.sku}${l.bucket === "damaged" ? ", damaged" : ""})`).join("; ")}
        </span>
      );
    }
    case "cost_change":
      return (
        <span>
          <Link className="text-accent hover:underline" href={`/inventory/${str("product_id")}`}>{str("name")}</Link> ({str("sku")}) · average cost{" "}
          {formatINR(str("previous_cost"))} → <b>{formatINR(str("new_cost"))}</b>
        </span>
      );
    default:
      return r.amount !== null ? <span>Amount {formatINR(r.amount)}</span> : null;
  }
}

export default async function ApprovalsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePagePermission("approvals.decide");
  const sp = await searchParams;
  const view = sp.view === "decided" ? "decided" : "pending";
  const type = typeof sp.type === "string" && (sp.type in TYPE_LABEL || sp.type === "all") ? sp.type : "";
  const page = Math.max(1, Number(sp.page) || 1);
  const supabase = await supabaseServer();

  let q = supabase.from("approval_requests")
    .select("id, type, status, requested_by, reason, entity_type, entity_id, payload, amount, decided_by, decided_at, decision_note, created_at", { count: "exact" })
    .order(view === "pending" ? "created_at" : "decided_at", { ascending: view === "pending" })
    .range((page - 1) * PAGE, page * PAGE - 1);
  q = view === "pending" ? q.eq("status", "pending") : q.neq("status", "pending");
  if (type === "") q = q.in("type", INVENTORY_TYPES as never);
  else if (type !== "all") q = q.eq("type", type as never);
  const [{ data, count, error }, { data: staffRows }] = await Promise.all([q, supabase.from("staff_directory").select("id, full_name, employee_code")]);
  const rows = (data ?? []) as unknown as Req[];
  const staff = (id: string | null | undefined) => {
    const u = staffRows?.find((x) => x.id === id);
    return u ? `${u.full_name}${u.employee_code ? ` (${u.employee_code})` : ""}` : "—";
  };
  const isOwner = s.user.role === "owner";

  return (
    <div>
      <PageHeader title="Approvals" description="Requests that need a second person. Stock and cost change only when a request is approved; a rejected request changes nothing." />
      <div className="mb-3 flex flex-wrap gap-2">
        <ParamSelect name="view" label="Show" className="w-56" value={view === "pending" ? "" : "decided"} options={[{ value: "", label: "Waiting for decision" }, { value: "decided", label: "Decided" }]} />
        <ParamSelect name="type" label="Type" className="w-60" value={type} options={[{ value: "", label: "All inventory requests" }, { value: "all", label: "All requests (POS too)" }, ...Object.entries(TYPE_LABEL).map(([value, label]) => ({ value, label }))]} />
      </div>
      {error ? <Notice tone="danger" className="mb-3">Could not load approvals.</Notice> : null}
      {rows.length === 0 && !error ? (
        <Card className="px-4 py-12 text-center text-sm text-muted">{view === "pending" ? "Nothing is waiting for a decision." : "No decided requests yet."}</Card>
      ) : null}
      <div className="space-y-3">
        {rows.map((r) => {
          const own = r.requested_by === s.user.id;
          const blocked = r.type === "permission_change" && !isOwner
            ? "Only the owner can decide permission changes."
            : own && !isOwner ? "You made this request, so someone else must decide it." : undefined;
          const summary = `${TYPE_LABEL[r.type] ?? r.type} requested by ${staff(r.requested_by)}: “${r.reason}”`;
          return (
            <Card key={r.id} className="p-4" data-approval={r.type}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-ink">{TYPE_LABEL[r.type] ?? r.type}</span>
                    <StatusBadge status={r.status} />
                    {r.amount !== null && r.type !== "cash_discrepancy" ? <span className="num text-sm font-semibold">{formatINR(r.amount)}</span> : null}
                  </div>
                  <div className="mt-1 text-sm text-ink-2"><Details r={r} staff={staff} /></div>
                  <div className="mt-1 text-sm text-ink-2"><span className="text-muted">Reason:</span> {r.reason}</div>
                  <div className="mt-1 text-xs text-muted">Requested by {staff(r.requested_by)} · {formatDateTime(r.created_at)}</div>
                  {r.status !== "pending" ? (
                    <div className="mt-1 text-xs text-muted">
                      {r.status === "cancelled" ? "Withdrawn" : r.status === "approved" ? "Approved" : r.type === "cash_discrepancy" ? "Disputed" : "Rejected"}
                      {r.decided_by && r.status !== "cancelled" ? ` by ${staff(r.decided_by)}` : ""}{r.decided_at ? ` · ${formatDateTime(r.decided_at)}` : ""}
                      {r.decision_note ? ` · “${r.decision_note}”` : ""}
                    </div>
                  ) : null}
                </div>
                {r.status === "pending" ? (
                  <ApprovalActions id={r.id} summary={summary} isCash={r.type === "cash_discrepancy"} blockedReason={blocked} />
                ) : null}
              </div>
            </Card>
          );
        })}
      </div>
      <Pager page={page} hasNext={(count ?? 0) > page * PAGE} total={count} />
    </div>
  );
}
