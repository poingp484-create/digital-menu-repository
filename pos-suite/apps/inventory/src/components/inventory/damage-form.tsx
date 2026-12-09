"use client";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ImagePlus, X } from "lucide-react";
import { formatQty, isValidQuantity } from "@pos-suite/shared";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useAction } from "@/lib/use-action";
import { useSession } from "@/components/shell/session-context";

const TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_FILES = 5;

export function DamageForm({ product, available, onDone }: {
  product: { id: string; name: string; unit: string; allow_fractional_qty: boolean }; available: number; onDone: () => void;
}) {
  const { user } = useSession();
  const [qty, setQty] = useState("");
  const [category, setCategory] = useState<"damaged" | "expired" | "lost">("damaged");
  const [description, setDescription] = useState("");
  const [responsible, setResponsible] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [staff, setStaff] = useState<{ id: string; full_name: string }[]>([]);
  const [uploading, setUploading] = useState(false);
  const { run, pending } = useAction();

  useEffect(() => {
    void supabaseBrowser().from("staff_directory").select("id, full_name").order("full_name").then(({ data }) => setStaff((data ?? []) as { id: string; full_name: string }[]));
  }, []);

  const qtyOk = isValidQuantity(qty, product.allow_fractional_qty) && Number(qty) > 0 && Number(qty) <= available;
  const valid = qtyOk && description.trim().length >= 3;

  function addFiles(list: FileList | null) {
    const next = [...files];
    for (const f of Array.from(list ?? [])) {
      if (!TYPES.includes(f.type)) { toast.error(`${f.name}: use a JPEG, PNG or WebP photo.`); continue; }
      if (f.size > MAX_BYTES) { toast.error(`${f.name} is larger than 5 MB.`); continue; }
      if (next.length >= MAX_FILES) { toast.error("At most 5 photos."); break; }
      next.push(f);
    }
    setFiles(next);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!valid) return;
    const sb = supabaseBrowser();
    const paths: string[] = [];
    setUploading(true);
    try {
      for (const f of files) {
        const ext = f.type === "image/png" ? "png" : f.type === "image/webp" ? "webp" : "jpg";
        const path = `${user.tenant_id}/${crypto.randomUUID()}.${ext}`;
        const { error } = await sb.storage.from("damage-photos").upload(path, f, { contentType: f.type, upsert: false });
        if (error) { toast.error(`Could not upload ${f.name}. Nothing was recorded.`); return; }
        paths.push(path);
      }
    } finally { setUploading(false); }
    const r = await run(() => sb.rpc("damage_report", { p: {
      product_id: product.id, quantity: Number(qty), category, description: description.trim(),
      image_paths: paths, responsible_user_id: responsible || null,
    } }));
    if (!r.ok) return;
    const d = r.data as unknown as { applied: boolean; damage_number: string };
    toast.success(d.applied ? `${d.damage_number} recorded. Units moved out of sellable stock.` : `${d.damage_number} sent for approval. Stock changes when it is approved.`);
    onDone();
  }

  return (
    <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
      <Field label="What happened" htmlFor="dmg-cat">
        <Select id="dmg-cat" value={category} onChange={(e) => setCategory(e.target.value as typeof category)}>
          <option value="damaged">Damaged (kept as damaged stock)</option>
          <option value="expired">Expired (kept as damaged stock)</option>
          <option value="lost">Lost (removed from stock)</option>
        </Select>
      </Field>
      <Field label={`Quantity (${product.unit})`} htmlFor="dmg-qty" error={qty && !qtyOk ? `Between 0 and ${formatQty(available)} sellable` : undefined} hint={`${formatQty(available)} sellable now`}>
        <Input id="dmg-qty" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value.trim())} className="w-32" autoFocus />
      </Field>
      <Field label="Description" htmlFor="dmg-desc" className="sm:col-span-2" hint="What you found and where. At least 3 characters.">
        <Textarea id="dmg-desc" rows={3} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} />
      </Field>
      <Field label="Responsible employee" htmlFor="dmg-resp" hint="Optional">
        <Select id="dmg-resp" value={responsible} onChange={(e) => setResponsible(e.target.value)}>
          <option value="">Not assigned</option>
          {staff.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
        </Select>
      </Field>
      <Field label="Photos" htmlFor="dmg-photos" hint="Optional: up to 5 JPEG, PNG or WebP, 5 MB each">
        <label className="inline-flex w-fit cursor-pointer items-center gap-2 rounded-md border border-line px-3 py-1.5 text-sm hover:bg-canvas">
          <ImagePlus className="size-4" /> Add photos
          <input id="dmg-photos" type="file" accept={TYPES.join(",")} capture="environment" multiple className="sr-only" onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
        </label>
      </Field>
      {files.length ? (
        <ul className="flex flex-wrap gap-2 sm:col-span-2">
          {files.map((f, i) => (
            <li key={i} className="flex items-center gap-1 rounded border border-line px-2 py-1 text-xs">
              {f.name}
              <button type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles((fs) => fs.filter((_, j) => j !== i))}><X className="size-3" /></button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="sm:col-span-2"><DialogFooter><Button type="submit" disabled={!valid || pending || uploading}>{uploading ? "Uploading…" : "Submit report"}</Button></DialogFooter></div>
    </form>
  );
}
