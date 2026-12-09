import Link from "next/link";
import { formatQty } from "@pos-suite/shared";
import { requirePagePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { fetchAll } from "@/lib/reports";
import { Card } from "@/components/ui/card";
import { Notice, PageHeader } from "@/components/ui/page";
import { StatusBadge } from "@/components/ui/badge";
import { EmptyRow, Table, TD, TH, THead, TR } from "@/components/ui/table";
import { CategoryActions, NewCategoryButton } from "./category-client";

export const metadata = { title: "Categories" };

export default async function CategoriesPage() {
  await requirePagePermission("products.manage");
  const supabase = await supabaseServer();
  const [{ data: cats, error }, prods, inv] = await Promise.all([
    supabase.from("product_categories").select("id, name, parent_id, active, sort_order").order("sort_order").order("name"),
    fetchAll((a, b) => supabase.from("products").select("id, category_id, status").order("id").range(a, b)),
    fetchAll((a, b) => supabase.from("inventory").select("product_id, qty_on_hand").order("product_id").range(a, b)),
  ]);
  const onHand = new Map<string, number>();
  for (const r of inv.rows) onHand.set(r.product_id, (onHand.get(r.product_id) ?? 0) + Number(r.qty_on_hand));
  const stats = new Map<string, { active: number; archived: number; units: number }>();
  for (const p of prods.rows) {
    const k = p.category_id ?? "";
    const s = stats.get(k) ?? { active: 0, archived: 0, units: 0 };
    if (p.status === "active") s.active++; else s.archived++;
    s.units += onHand.get(p.id) ?? 0;
    stats.set(k, s);
  }
  const list = cats ?? [];
  const byId = new Map(list.map((c) => [c.id, c]));
  // Parents first, each followed by its sub-categories.
  const ordered = [
    ...list.filter((c) => !c.parent_id || !byId.has(c.parent_id)).flatMap((p) => [p, ...list.filter((c) => c.parent_id === p.id)]),
  ];
  const parents = list.filter((c) => !c.parent_id && c.active).map((c) => ({ id: c.id, name: c.name }));
  const uncategorised = stats.get("");

  return (
    <div>
      <PageHeader title="Categories" description="Group products for browsing, counting and reports. Categories are shared with the POS."
        actions={<NewCategoryButton parents={parents} />} />
      {error ? <Notice tone="danger" className="mb-3">Could not load categories.</Notice> : null}
      <Card>
        <Table>
          <THead><tr><TH>Category</TH><TH className="text-right">Active products</TH><TH className="text-right">Archived</TH><TH className="text-right">Units on hand</TH><TH className="text-right">Order</TH><TH>Status</TH><TH /></tr></THead>
          <tbody>
            {ordered.length === 0 ? <EmptyRow colSpan={7}>No categories yet. Add one to start grouping products.</EmptyRow> : null}
            {ordered.map((c) => {
              const st = stats.get(c.id);
              const sub = !!c.parent_id && byId.has(c.parent_id);
              return (
                <TR key={c.id}>
                  <TD className={sub ? "pl-8" : "font-medium"}>
                    {sub ? <span className="mr-1 text-muted">↳</span> : null}
                    <Link className="hover:text-accent hover:underline" href={`/products?category=${c.id}&status=all`}>{c.name}</Link>
                  </TD>
                  <TD className="num text-right">{st?.active ?? 0}</TD>
                  <TD className="num text-right text-muted">{st?.archived ?? 0}</TD>
                  <TD className="num text-right">{formatQty(st?.units ?? 0)}</TD>
                  <TD className="num text-right text-muted">{c.sort_order}</TD>
                  <TD><StatusBadge status={c.active ? "active" : "archived"} /></TD>
                  <TD className="text-right">
                    <CategoryActions category={{ id: c.id, name: c.name, parent_id: c.parent_id, active: c.active, sort_order: c.sort_order }}
                      parents={parents.filter((p) => p.id !== c.id)} hasChildren={list.some((x) => x.parent_id === c.id)} />
                  </TD>
                </TR>
              );
            })}
            {uncategorised ? (
              <TR>
                <TD className="italic text-muted"><Link className="hover:underline" href="/products?status=all">Uncategorised</Link></TD>
                <TD className="num text-right">{uncategorised.active}</TD><TD className="num text-right text-muted">{uncategorised.archived}</TD>
                <TD className="num text-right">{formatQty(uncategorised.units)}</TD><TD /><TD /><TD />
              </TR>
            ) : null}
          </tbody>
        </Table>
      </Card>
      <p className="mt-2 text-xs text-muted">Retiring a category hides it from new products; products already in it keep it. Categories are never deleted so past reports stay correct.</p>
    </div>
  );
}
