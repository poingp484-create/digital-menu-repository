"use client";
import { useEffect, useRef, useState } from "react";
import { Camera, Search, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { supabaseBrowser } from "@/lib/supabase/client";

export interface PickedProduct {
  id: string; sku: string; barcode: string | null; name: string; unit: string; allow_fractional_qty: boolean;
  gst_rate: number; track_inventory: boolean;
}

const COLS = "id, sku, barcode, name, unit, allow_fractional_qty, gst_rate, track_inventory";
const clean = (s: string) => s.replace(/[%_,()*"\\:]/g, "").trim();

/** Exact SKU or barcode lookup, used for scanners (which type the code and press Enter). */
export async function findByCode(code: string, opts: { trackedOnly?: boolean } = {}): Promise<PickedProduct | null> {
  const c = clean(code);
  if (!c) return null;
  let q = supabaseBrowser().from("products").select(COLS).eq("status", "active").or(`barcode.eq.${c},sku.ilike.${c}`).limit(2);
  if (opts.trackedOnly) q = q.eq("track_inventory", true);
  const { data } = await q;
  return data && data.length === 1 ? (data[0] as PickedProduct) : null;
}

/**
 * Search box for products by name, SKU or barcode. Enter on an exact code picks it at once,
 * so a keyboard-wedge barcode scanner works without extra steps.
 */
export function ProductPicker({ onPick, trackedOnly = true, restrictTo, placeholder = "Scan or search product (name, SKU, barcode)", autoFocus }: {
  onPick: (p: PickedProduct) => void; trackedOnly?: boolean; restrictTo?: Set<string>; placeholder?: string; autoFocus?: boolean;
}) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<PickedProduct[]>([]);
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    const term = clean(q);
    if (term.length < 2) { setResults([]); return; }
    const my = ++seq.current;
    const t = setTimeout(async () => {
      let query = supabaseBrowser().from("products").select(COLS).eq("status", "active")
        .or(`name.ilike.%${term}%,sku.ilike.%${term}%,barcode.ilike.%${term}%`).order("name").limit(restrictTo ? 200 : 12);
      if (trackedOnly) query = query.eq("track_inventory", true);
      const { data } = await query;
      if (my !== seq.current) return;
      const list = ((data ?? []) as PickedProduct[]).filter((p) => !restrictTo || restrictTo.has(p.id)).slice(0, 12);
      setResults(list);
      setActive(0);
      setOpen(true);
    }, 180);
    return () => clearTimeout(t);
  }, [q, trackedOnly, restrictTo]);

  const known = useRef(new Map<string, PickedProduct>());

  function choose(p: PickedProduct) {
    if (restrictTo && !restrictTo.has(p.id)) { toast.error(`${p.name} is not part of this list.`); return; }
    onPick(p);
  }
  function pick(p: PickedProduct) {
    choose(p);
    setQ(""); setResults([]); setOpen(false);
  }

  // A scanner types the next code while this lookup is still running, so the box is cleared
  // *before* the lookup and the code is kept here; clearing afterwards would erase the next scan.
  async function onEnter() {
    const code = clean(q);
    const fallback = results[active];
    setQ(""); setResults([]); setOpen(false);
    if (!code) return;
    let exact = known.current.get(code.toLowerCase()) ?? null;
    if (!exact) {
      exact = await findByCode(code, { trackedOnly });
      if (exact) known.current.set(code.toLowerCase(), exact);
    }
    if (exact) return choose(exact);
    if (fallback) return choose(fallback);
    toast.error(`No product matches ${code}.`);
  }

  return (
    <div className="relative flex w-full max-w-xl gap-2">
      <div className="relative flex-1">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
        <Input value={q} autoFocus={autoFocus} placeholder={placeholder} aria-label="Find product" className="pl-8"
          role="combobox" aria-expanded={open && results.length > 0} aria-controls="product-picker-list" autoComplete="off"
          onChange={(e) => setQ(e.target.value)} onBlur={() => setTimeout(() => setOpen(false), 150)} onFocus={() => results.length && setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "Enter") { e.preventDefault(); void onEnter(); }
            else if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, results.length - 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
            else if (e.key === "Escape") setOpen(false);
          }} />
        {open && results.length > 0 ? (
          <ul id="product-picker-list" role="listbox" className="absolute z-30 mt-1 max-h-72 w-full overflow-auto rounded-md border border-line bg-surface py-1 shadow-lg">
            {results.map((p, i) => (
              <li key={p.id} role="option" aria-selected={i === active}
                className={`cursor-pointer px-3 py-1.5 text-sm ${i === active ? "bg-accent-soft" : ""}`}
                onMouseDown={(e) => { e.preventDefault(); pick(p); }} onMouseEnter={() => setActive(i)}>
                <div className="font-medium">{p.name}</div>
                <div className="text-[12px] text-muted">{p.sku}{p.barcode ? ` · ${p.barcode}` : ""} · {p.unit}</div>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <CameraScan onCode={async (code) => {
        const p = await findByCode(code, { trackedOnly });
        if (p) pick(p); else toast.error(`No product with code ${code}.`);
      }} />
    </div>
  );
}

interface Detector { detect(src: CanvasImageSource): Promise<{ rawValue: string }[]> }
declare global { interface Window { BarcodeDetector?: new (o?: { formats?: string[] }) => Detector } }

/** Camera scanning where the browser has a built-in barcode detector (Chrome, Edge, Android). Hidden elsewhere. */
export function CameraScan({ onCode }: { onCode: (code: string) => void }) {
  const [supported, setSupported] = useState(false);
  const [open, setOpen] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const handler = useRef(onCode);
  handler.current = onCode;
  useEffect(() => { setSupported(typeof window !== "undefined" && !!window.BarcodeDetector && !!navigator.mediaDevices?.getUserMedia); }, []);

  useEffect(() => {
    if (!open) return;
    let stream: MediaStream | null = null;
    let stop = false;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        if (!video.current) return;
        video.current.srcObject = stream;
        await video.current.play();
        const det = new window.BarcodeDetector!({ formats: ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "qr_code"] });
        while (!stop) {
          const found = await det.detect(video.current).catch(() => []);
          if (found[0]?.rawValue) { handler.current(found[0].rawValue); setOpen(false); return; }
          await new Promise((r) => setTimeout(r, 250));
        }
      } catch {
        toast.error("Could not open the camera. Allow camera access or use a scanner.");
        setOpen(false);
      }
    })();
    return () => { stop = true; stream?.getTracks().forEach((t) => t.stop()); };
  }, [open]);

  if (!supported) return null;
  return (
    <>
      <Button type="button" variant="secondary" onClick={() => setOpen(true)} aria-label="Scan with camera"><Camera /></Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title="Scan barcode" description="Point the camera at the barcode.">
          <video ref={video} className="aspect-video w-full rounded-md bg-black" muted playsInline />
          <Button type="button" variant="secondary" className="mt-3" onClick={() => setOpen(false)}><X /> Cancel</Button>
        </DialogContent>
      </Dialog>
    </>
  );
}
