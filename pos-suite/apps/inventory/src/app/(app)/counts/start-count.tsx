"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Field, Select, Textarea } from "@/components/ui/input";
import { Notice } from "@/components/ui/page";
import { ProductPicker, type PickedProduct } from "@/components/inventory/product-picker";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useAction } from "@/lib/use-action";

export function StartCountButton({ categories }: { categories: { id: string; name: string }[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState<"all" | "category" | "products">("category");
  const [category, setCategory] = useState("");
  const [products, setProducts] = useState<PickedProduct[]>([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const { run, pending } = useAction();
  const ok = scope === "all" || (scope === "category" && !!category) || (scope === "products" && products.length > 0);

  async function start(e: React.FormEvent) {
    e.preventDefault();
    if (!ok) return;
    setBusy(null);
    const r = await run(() => supabaseBrowser().rpc("stock_count_start", {
      p_scope: scope, ...(scope === "category" ? { p_category_id: category } : {}), ...(scope === "products" ? { p_product_ids: products.map((p) => p.id) } : {}), p_note: note.trim(),
    }), { refresh: false, quietCodes: ["COUNT_IN_PROGRESS"] });
    if (!r.ok) {
      if (r.error.code === "COUNT_IN_PROGRESS") setBusy(typeof r.error.details === "string" ? r.error.details : r.error.message);
      return;
    }
    const c = r.data as unknown as { id: string };
    router.push(`/counts/${c.id}`);
  }
  return (
    <>
      <Button onClick={() => setOpen(true)}>Start a count</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title="Start a stock count" description="The POS keeps selling while you count. Products in an open count cannot be adjusted until it is finished.">
          <form onSubmit={start} className="space-y-3">
            <Field label="What to count" htmlFor="cnt-scope">
              <Select id="cnt-scope" value={scope} onChange={(e) => setScope(e.target.value as typeof scope)}>
                <option value="category">One category (and its sub-categories)</option>
                <option value="products">Chosen products</option>
                <option value="all">Every stock-tracked product</option>
              </Select>
            </Field>
            {scope === "category" ? (
              <Field label="Category" htmlFor="cnt-cat">
                <Select id="cnt-cat" value={category} onChange={(e) => setCategory(e.target.value)}>
                  <option value="">Choose…</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </Select>
              </Field>
            ) : null}
            {scope === "products" ? (
              <div className="space-y-2">
                <ProductPicker onPick={(p) => setProducts((ps) => (ps.some((x) => x.id === p.id) ? ps : [...ps, p]))} />
                <ul className="flex flex-wrap gap-1.5">
                  {products.map((p) => (
                    <li key={p.id} className="flex items-center gap-1 rounded border border-line px-2 py-0.5 text-xs">{p.name}
                      <button type="button" aria-label={`Remove ${p.name}`} onClick={() => setProducts((ps) => ps.filter((x) => x.id !== p.id))}><X className="size-3" /></button></li>
                  ))}
                </ul>
              </div>
            ) : null}
            <Field label="Note" htmlFor="cnt-note" hint="Optional, e.g. 'Monthly count, aisle 3'"><Textarea id="cnt-note" rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
            {busy ? <Notice tone="warning">Some products are already being counted: {busy}. Finish or cancel that count first, or choose other products.</Notice> : null}
            <DialogFooter><Button type="submit" disabled={!ok || pending}>Start count</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
