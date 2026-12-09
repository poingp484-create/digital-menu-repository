"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Notice } from "@/components/ui/page";
import { ActionMenu, MenuItem } from "@/components/ui/dropdown";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useAction } from "@/lib/use-action";

export interface ProductInput {
  id?: string; sku: string; barcode: string; name: string; description: string; category_id: string; brand: string; unit: string;
  allow_fractional_qty: boolean; selling_price: string; price_includes_tax: boolean; gst_rate: string; hsn_sac: string;
  track_inventory: boolean; min_stock_level: string; reorder_quantity: string; status: string; image_path: string | null;
}

const UNITS = ["pcs", "kg", "g", "l", "ml", "m", "cm", "box", "pack", "pair", "dozen", "set"];
const FRACTIONAL_UNITS = new Set(["kg", "g", "l", "ml", "m", "cm"]);
const GST_RATES = ["0", "0.25", "3", "5", "12", "18", "28", "40"];
const MONEY = /^\d{0,9}(\.\d{0,2})?$/;
const QTY = /^\d{0,9}(\.\d{0,3})?$/;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

const EMPTY: ProductInput = {
  sku: "", barcode: "", name: "", description: "", category_id: "", brand: "", unit: "pcs", allow_fractional_qty: false,
  selling_price: "", price_includes_tax: true, gst_rate: "18", hsn_sac: "", track_inventory: true, min_stock_level: "0",
  reorder_quantity: "0", status: "active", image_path: null,
};

function validate(p: ProductInput): string | null {
  if (!/^[A-Za-z0-9._/-]{1,40}$/.test(p.sku)) return "SKU: 1–40 letters, digits or . _ / -";
  if (p.barcode && !/^[A-Za-z0-9-]{4,48}$/.test(p.barcode)) return "Barcode: 4–48 letters or digits.";
  if (!p.name.trim()) return "Enter a name.";
  if (p.selling_price === "" || !MONEY.test(p.selling_price)) return "Enter the selling price.";
  if (p.hsn_sac && !/^[0-9]{4,8}$/.test(p.hsn_sac)) return "HSN/SAC: 4–8 digits.";
  const g = Number(p.gst_rate);
  if (!(g >= 0 && g <= 100)) return "GST rate must be between 0 and 100.";
  return null;
}

function toRow(p: ProductInput) {
  return {
    sku: p.sku.trim(), barcode: p.barcode.trim() || null, name: p.name.trim(), description: p.description.trim(),
    category_id: p.category_id || null, brand: p.brand.trim(), unit: p.unit, allow_fractional_qty: p.allow_fractional_qty,
    selling_price: Number(p.selling_price), price_includes_tax: p.price_includes_tax, gst_rate: Number(p.gst_rate),
    hsn_sac: p.hsn_sac.trim() || null, track_inventory: p.track_inventory, min_stock_level: Number(p.min_stock_level || 0),
    reorder_quantity: Number(p.reorder_quantity || 0), status: p.status as "active" | "archived", image_path: p.image_path,
  };
}

function ProductForm({ initial, categories, tenantId, onDone, canSetCost }: {
  initial: ProductInput; categories: { id: string; name: string }[]; tenantId: string; onDone: () => void; canSetCost: boolean;
}) {
  const [p, setP] = useState<ProductInput>(initial);
  const [opening, setOpening] = useState({ qty: "", cost: "" });
  const [file, setFile] = useState<File | null>(null);
  const { run, pending } = useAction();
  const router = useRouter();
  const set = (patch: Partial<ProductInput>) => setP((x) => ({ ...x, ...patch }));
  const editing = !!initial.id;
  const err = validate(p);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (err) return toast.error(err);
    const sb = supabaseBrowser();
    let image_path = p.image_path;
    if (file) {
      if (!IMAGE_TYPES.includes(file.type) || file.size > 2 * 1024 * 1024) return toast.error("Image must be JPG, PNG or WEBP, up to 2 MB.");
      const path = `${tenantId}/${crypto.randomUUID()}.${file.type.split("/")[1]}`;
      const { error } = await sb.storage.from("product-images").upload(path, file, { contentType: file.type });
      if (error) return toast.error("Image upload failed.");
      image_path = path;
    }
    const row = { ...toRow(p), image_path };
    if (editing) {
      const r = await run(() => sb.from("products").update(row).eq("id", initial.id!).select("id").single(), { success: "Product saved" });
      if (r.ok) onDone();
      return;
    }
    const r = await run(() => sb.from("products").insert({ ...row, tenant_id: tenantId }).select("id").single(), { refresh: false });
    if (!r.ok) return;
    const id = (r.data as unknown as { id: string }).id;
    if (p.track_inventory && opening.qty && Number(opening.qty) > 0) {
      const o = await run(() => sb.rpc("inventory_set_opening_stock", {
        p_product_id: id, p_quantity: Number(opening.qty), ...(canSetCost && opening.cost ? { p_unit_cost: Number(opening.cost) } : {}),
      }), { refresh: false });
      if (!o.ok) toast.error("Product saved, but the opening stock was not recorded. Set it from the product menu.");
    }
    toast.success("Product added");
    router.refresh();
    onDone();
  }

  return (
    <form className="space-y-4" onSubmit={save}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" htmlFor="pn" className="sm:col-span-2"><Input id="pn" required maxLength={200} value={p.name} onChange={(e) => set({ name: e.target.value })} /></Field>
        <Field label="SKU" htmlFor="ps"><Input id="ps" required maxLength={40} value={p.sku} onChange={(e) => set({ sku: e.target.value.toUpperCase() })} /></Field>
        <Field label="Barcode (optional)" htmlFor="pb" hint="Scan into this field"><Input id="pb" maxLength={48} value={p.barcode} onChange={(e) => set({ barcode: e.target.value.trim() })} /></Field>
        <Field label="Category" htmlFor="pc">
          <Select id="pc" value={p.category_id} onChange={(e) => set({ category_id: e.target.value })}>
            <option value="">No category</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        <Field label="Brand (optional)" htmlFor="pbr"><Input id="pbr" maxLength={80} value={p.brand} onChange={(e) => set({ brand: e.target.value })} /></Field>
        <Field label="Selling price (₹)" htmlFor="pp"><Input id="pp" className="num" inputMode="decimal" required value={p.selling_price} onChange={(e) => MONEY.test(e.target.value) && set({ selling_price: e.target.value })} /></Field>
        <Field label="Price is" htmlFor="pit">
          <Select id="pit" value={p.price_includes_tax ? "incl" : "excl"} onChange={(e) => set({ price_includes_tax: e.target.value === "incl" })}>
            <option value="incl">Inclusive of GST</option>
            <option value="excl">Exclusive of GST (GST added)</option>
          </Select>
        </Field>
        <Field label="GST rate" htmlFor="pg">
          <Select id="pg" value={GST_RATES.includes(p.gst_rate) ? p.gst_rate : "custom"} onChange={(e) => e.target.value !== "custom" && set({ gst_rate: e.target.value })}>
            {GST_RATES.map((r) => <option key={r} value={r}>{r}%</option>)}
            {!GST_RATES.includes(p.gst_rate) ? <option value="custom">{p.gst_rate}%</option> : null}
          </Select>
        </Field>
        <Field label="HSN / SAC code" htmlFor="ph" hint="4–8 digits; printed on GST invoices"><Input id="ph" inputMode="numeric" maxLength={8} value={p.hsn_sac} onChange={(e) => /^\d{0,8}$/.test(e.target.value) && set({ hsn_sac: e.target.value })} /></Field>
        <Field label="Unit" htmlFor="pu">
          <Select id="pu" value={p.unit} onChange={(e) => set({ unit: e.target.value, allow_fractional_qty: FRACTIONAL_UNITS.has(e.target.value) ? p.allow_fractional_qty : false })}>
            {UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
          </Select>
        </Field>
        <label className="flex items-center gap-2 self-end pb-2 text-sm">
          <input type="checkbox" className="size-4" checked={p.allow_fractional_qty} disabled={!FRACTIONAL_UNITS.has(p.unit)} onChange={(e) => set({ allow_fractional_qty: e.target.checked })} />
          Sell fractional quantities (e.g. 1.25 kg)
        </label>
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" className="size-4" checked={p.track_inventory} onChange={(e) => set({ track_inventory: e.target.checked })} />
          Track stock for this product (turn off for services)
        </label>
        {p.track_inventory ? (
          <>
            <Field label="Low-stock alert at" htmlFor="pm"><Input id="pm" className="num" inputMode="decimal" value={p.min_stock_level} onChange={(e) => QTY.test(e.target.value) && set({ min_stock_level: e.target.value })} /></Field>
            <Field label="Reorder quantity" htmlFor="pr"><Input id="pr" className="num" inputMode="decimal" value={p.reorder_quantity} onChange={(e) => QTY.test(e.target.value) && set({ reorder_quantity: e.target.value })} /></Field>
          </>
        ) : null}
        {!editing && p.track_inventory ? (
          <>
            <Field label="Opening stock (optional)" htmlFor="poq" hint="Units on hand today"><Input id="poq" className="num" inputMode="decimal" value={opening.qty} onChange={(e) => QTY.test(e.target.value) && setOpening({ ...opening, qty: e.target.value })} /></Field>
            {canSetCost ? <Field label="Cost per unit (optional)" htmlFor="poc" hint="Used for stock valuation and profit"><Input id="poc" className="num" inputMode="decimal" value={opening.cost} onChange={(e) => MONEY.test(e.target.value) && setOpening({ ...opening, cost: e.target.value })} /></Field> : null}
          </>
        ) : null}
        <Field label="Description (optional)" htmlFor="pd" className="sm:col-span-2"><Textarea id="pd" maxLength={2000} value={p.description} onChange={(e) => set({ description: e.target.value })} /></Field>
        <Field label={p.image_path ? "Replace image" : "Image (optional)"} htmlFor="pi" hint="JPG, PNG or WEBP, up to 2 MB">
          <Input id="pi" type="file" accept={IMAGE_TYPES.join(",")} className="h-auto py-1.5" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </Field>
        {editing ? (
          <Field label="Status" htmlFor="pst">
            <Select id="pst" value={p.status} onChange={(e) => set({ status: e.target.value })}>
              <option value="active">Active (can be sold)</option>
              <option value="archived">Archived (hidden from billing)</option>
            </Select>
          </Field>
        ) : null}
      </div>
      {editing && initial.selling_price !== p.selling_price ? <Notice tone="info">The new price applies to future bills only; past invoices keep their price.</Notice> : null}
      <DialogFooter>
        <Button type="button" variant="secondary" onClick={onDone}>Cancel</Button>
        <Button type="submit" disabled={pending || !!err}>{editing ? "Save changes" : "Add product"}</Button>
      </DialogFooter>
    </form>
  );
}

export function NewProductButton({ categories, tenantId, canSetCost }: { categories: { id: string; name: string }[]; tenantId: string; canSetCost: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Add product</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent wide title="Add product">
          {open ? <ProductForm initial={EMPTY} categories={categories} tenantId={tenantId} onDone={() => setOpen(false)} canSetCost={canSetCost} /> : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

export function ProductRowActions({ product, categories, tenantId, canSetCost, canOpeningStock, suppliers, links }: {
  product: ProductInput; categories: { id: string; name: string }[]; tenantId: string; canSetCost: boolean; canOpeningStock: boolean;
  suppliers: { id: string; name: string }[] | null; links: SupplierLink[];
}) {
  const [mode, setMode] = useState<"edit" | "cost" | "opening" | "suppliers" | null>(null);
  return (
    <>
      <ActionMenu label={`Actions for ${product.name}`}>
        <MenuItem onSelect={() => setMode("edit")}>Edit</MenuItem>
        {suppliers ? <MenuItem onSelect={() => setMode("suppliers")}>Suppliers</MenuItem> : null}
        {canSetCost ? <MenuItem onSelect={() => setMode("cost")}>Change average cost</MenuItem> : null}
        {canOpeningStock ? <MenuItem onSelect={() => setMode("opening")}>Set opening stock</MenuItem> : null}
      </ActionMenu>
      <Dialog open={mode === "edit"} onOpenChange={(o) => !o && setMode(null)}>
        <DialogContent wide title={`Edit ${product.name}`}>
          {mode === "edit" ? <ProductForm initial={product} categories={categories} tenantId={tenantId} onDone={() => setMode(null)} canSetCost={canSetCost} /> : null}
        </DialogContent>
      </Dialog>
      {mode === "cost" ? <CostDialog product={product} onClose={() => setMode(null)} /> : null}
      {mode === "opening" ? <OpeningDialog product={product} canSetCost={canSetCost} onClose={() => setMode(null)} /> : null}
      {mode === "suppliers" && suppliers ? <SupplierLinksDialog product={product} suppliers={suppliers} links={links} onClose={() => setMode(null)} /> : null}
    </>
  );
}

function CostDialog({ product, onClose }: { product: ProductInput; onClose: () => void }) {
  const [cost, setCost] = useState("");
  const [reason, setReason] = useState("");
  const { run, pending } = useAction();
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`Change average cost · ${product.name}`} description="Corrects the weighted average cost used for stock value. Goods received later update it automatically. Depending on settings this needs approval; the change is kept in the cost history.">
        <form className="space-y-4" onSubmit={async (e) => {
          e.preventDefault();
          const r = await run(() => supabaseBrowser().rpc("product_cost_change", { p_product_id: product.id!, p_cost: Number(cost), p_reason: reason.trim() }));
          if (r.ok) {
            const res = r.data as unknown as { applied: boolean };
            toast.success(res.applied ? "Average cost updated" : "Sent for approval. The cost changes when it is approved.");
            onClose();
          }
        }}>
          <Field label="Cost per unit (₹)" htmlFor="cc"><Input id="cc" className="num" inputMode="decimal" required value={cost} onChange={(e) => MONEY.test(e.target.value) && setCost(e.target.value)} /></Field>
          <Field label="Reason" htmlFor="cr"><Input id="cr" required minLength={3} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={pending || cost === "" || reason.trim().length < 3}>Save cost</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function OpeningDialog({ product, canSetCost, onClose }: { product: ProductInput; canSetCost: boolean; onClose: () => void }) {
  const [qty, setQty] = useState("");
  const [cost, setCost] = useState("");
  const { run, pending } = useAction();
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`Opening stock · ${product.name}`} description="Only for a product with no stock history yet. Later changes go through stock adjustments.">
        <form className="space-y-4" onSubmit={async (e) => {
          e.preventDefault();
          const r = await run(() => supabaseBrowser().rpc("inventory_set_opening_stock", {
            p_product_id: product.id!, p_quantity: Number(qty), ...(canSetCost && cost ? { p_unit_cost: Number(cost) } : {}),
          }), { success: "Opening stock recorded" });
          if (r.ok) onClose();
        }}>
          <Field label={`Quantity (${product.unit})`} htmlFor="oq"><Input id="oq" className="num" inputMode="decimal" required value={qty} onChange={(e) => QTY.test(e.target.value) && setQty(e.target.value)} /></Field>
          {canSetCost ? <Field label="Cost per unit (optional)" htmlFor="oc"><Input id="oc" className="num" inputMode="decimal" value={cost} onChange={(e) => MONEY.test(e.target.value) && setCost(e.target.value)} /></Field> : null}
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={pending || !qty || Number(qty) <= 0}>Record</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export interface SupplierLink { supplier_id: string; supplier_sku: string; is_preferred: boolean }

function SupplierLinksDialog({ product, suppliers, links, onClose }: {
  product: ProductInput; suppliers: { id: string; name: string }[]; links: SupplierLink[]; onClose: () => void;
}) {
  const [rows, setRows] = useState<SupplierLink[]>(links);
  const [add, setAdd] = useState("");
  const { run, pending } = useAction();
  const name = (id: string) => suppliers.find((x) => x.id === id)?.name ?? "Archived supplier";
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`Suppliers · ${product.name}`} description="Who you buy this product from. The preferred supplier is suggested on purchase orders.">
        <form className="space-y-4" onSubmit={async (e) => {
          e.preventDefault();
          const r = await run(() => supabaseBrowser().rpc("product_suppliers_set", { p_product_id: product.id!, p_links: rows as never }), { success: "Suppliers saved" });
          if (r.ok) onClose();
        }}>
          {rows.length === 0 ? <p className="text-sm text-muted">No suppliers linked.</p> : null}
          <ul className="space-y-2">
            {rows.map((r, i) => (
              <li key={r.supplier_id} className="flex flex-wrap items-center gap-2 rounded-md border border-line p-2">
                <span className="min-w-40 flex-1 text-sm font-medium">{name(r.supplier_id)}</span>
                <Input className="h-8 w-36" placeholder="Supplier's code" aria-label="Supplier product code" maxLength={60} value={r.supplier_sku}
                  onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, supplier_sku: e.target.value } : x)))} />
                <label className="flex items-center gap-1 text-sm">
                  <input type="radio" name="preferred" checked={r.is_preferred} onChange={() => setRows(rows.map((x, j) => ({ ...x, is_preferred: j === i })))} /> Preferred
                </label>
                <Button type="button" size="sm" variant="ghost" onClick={() => setRows(rows.filter((_, j) => j !== i))}>Remove</Button>
              </li>
            ))}
          </ul>
          <div className="flex gap-2">
            <Select aria-label="Add supplier" value={add} onChange={(e) => setAdd(e.target.value)}>
              <option value="">Add a supplier…</option>
              {suppliers.filter((x) => !rows.some((r) => r.supplier_id === x.id)).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </Select>
            <Button type="button" variant="secondary" disabled={!add} onClick={() => { setRows([...rows, { supplier_id: add, supplier_sku: "", is_preferred: rows.length === 0 }]); setAdd(""); }}>Add</Button>
          </div>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={pending}>Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
