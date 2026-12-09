"use client";
import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { ActionMenu, MenuItem } from "@/components/ui/dropdown";
import { Field, Input, Select } from "@/components/ui/input";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useAction } from "@/lib/use-action";
import { useSession } from "@/components/shell/session-context";

export interface CategoryInput { id: string; name: string; parent_id: string | null; active: boolean; sort_order: number }
type Parent = { id: string; name: string };

function CategoryDialog({ open, onOpenChange, category, parents, hasChildren }: {
  open: boolean; onOpenChange: (o: boolean) => void; category?: CategoryInput; parents: Parent[]; hasChildren?: boolean;
}) {
  const { user } = useSession();
  const [name, setName] = useState(category?.name ?? "");
  const [parent, setParent] = useState(category?.parent_id ?? "");
  const [order, setOrder] = useState(String(category?.sort_order ?? 0));
  const { run, pending } = useAction();
  const orderOk = /^-?\d{1,5}$/.test(order);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const sb = supabaseBrowser();
    const values = { name: name.trim(), parent_id: parent || null, sort_order: Number(order) };
    const r = category
      ? await run(() => sb.from("product_categories").update(values).eq("id", category.id), { success: "Category saved" })
      : await run(() => sb.from("product_categories").insert({ ...values, tenant_id: user.tenant_id }), { success: "Category added" });
    if (r.ok) { onOpenChange(false); if (!category) { setName(""); setParent(""); setOrder("0"); } }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={category ? "Edit category" : "New category"}>
        <form onSubmit={save} className="space-y-3">
          <Field label="Name" htmlFor="cat-name"><Input id="cat-name" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} autoFocus /></Field>
          <Field label="Inside" htmlFor="cat-parent" hint={hasChildren ? "This category has sub-categories, so it stays at the top level." : "Optional: make this a sub-category."}>
            <Select id="cat-parent" value={parent} disabled={hasChildren} onChange={(e) => setParent(e.target.value)}>
              <option value="">Top level</option>
              {parents.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>
          </Field>
          <Field label="Display order" htmlFor="cat-order" error={orderOk ? undefined : "Whole number"} hint="Lower numbers are listed first.">
            <Input id="cat-order" inputMode="numeric" value={order} onChange={(e) => setOrder(e.target.value)} className="w-28" />
          </Field>
          <DialogFooter><Button type="submit" disabled={pending || !name.trim() || !orderOk}>Save</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function NewCategoryButton({ parents }: { parents: Parent[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}><Plus /> New category</Button>
      <CategoryDialog open={open} onOpenChange={setOpen} parents={parents} />
    </>
  );
}

export function CategoryActions({ category, parents, hasChildren }: { category: CategoryInput; parents: Parent[]; hasChildren: boolean }) {
  const [open, setOpen] = useState(false);
  const { run } = useAction();
  return (
    <>
      <ActionMenu label={`Actions for ${category.name}`}>
        <MenuItem onSelect={() => setOpen(true)}>Edit</MenuItem>
        <MenuItem danger={category.active} onSelect={() => run(() => supabaseBrowser().from("product_categories").update({ active: !category.active }).eq("id", category.id),
          { success: category.active ? "Category retired" : "Category restored" })}>
          {category.active ? "Retire" : "Restore"}
        </MenuItem>
      </ActionMenu>
      <CategoryDialog open={open} onOpenChange={setOpen} category={category} parents={parents} hasChildren={hasChildren} />
    </>
  );
}
