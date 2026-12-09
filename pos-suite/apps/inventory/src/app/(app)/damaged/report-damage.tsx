"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { ProductPicker, type PickedProduct } from "@/components/inventory/product-picker";
import { DamageForm } from "@/components/inventory/damage-form";
import { supabaseBrowser } from "@/lib/supabase/client";

export function ReportDamageButton() {
  const [open, setOpen] = useState(false);
  const [product, setProduct] = useState<(PickedProduct & { available: number }) | null>(null);
  async function pick(p: PickedProduct) {
    const { data } = await supabaseBrowser().from("inventory").select("qty_available").eq("product_id", p.id);
    setProduct({ ...p, available: (data ?? []).reduce((t, r) => t + Number(r.qty_available), 0) });
  }
  return (
    <>
      <Button onClick={() => { setProduct(null); setOpen(true); }}>Report damage or loss</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title={product ? `Report: ${product.name}` : "Report damaged, expired or lost goods"} wide>
          {product
            ? <DamageForm product={product} available={product.available} onDone={() => setOpen(false)} />
            : <div className="space-y-2"><p className="text-sm text-ink-2">Which product?</p><ProductPicker onPick={pick} autoFocus /></div>}
        </DialogContent>
      </Dialog>
    </>
  );
}
