"use client";
import { useCallback, useEffect, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { authorizeRealtime, supabaseBrowser } from "@/lib/supabase/client";
import { getCatalog, getMeta, replaceCatalog, setMeta, updateCatalogStock, type CatalogProduct } from "@/lib/offline/db";

export interface PaymentMethod { code: string; name: string; kind: string; requires_reference: boolean }
export interface Category { id: string; name: string }

interface CatalogState {
  products: CatalogProduct[];
  categories: Category[];
  methods: PaymentMethod[];
  source: "network" | "cache" | "none";
  savedAt: string | null;
  loading: boolean;
  error: string | null;
}

const PAGE = 1000;

/**
 * Loads products, stock, categories and payment methods from the database and
 * keeps a copy in IndexedDB. When the network is unavailable, the cached copy is
 * used and labelled as such (stock shown offline is "last known", not live).
 */
export function useCatalog(locationId: string | null) {
  const [st, setSt] = useState<CatalogState>({ products: [], categories: [], methods: [], source: "none", savedAt: null, loading: true, error: null });

  // `final`: the network attempt is over, so an empty cache really means "no catalogue".
  // Before that, an empty cache keeps `loading` true so early scans are held, not rejected.
  const loadCache = useCallback(async (final = false) => {
    const [products, cats, methods] = await Promise.all([getCatalog(), getMeta<Category[]>("categories"), getMeta<PaymentMethod[]>("payment_methods")]);
    const savedAt = (await getMeta<string>("catalog_saved_at"))?.value ?? null;
    setSt({ products, categories: cats?.value ?? [], methods: methods?.value ?? [], source: products.length ? "cache" : "none", savedAt, loading: !final && products.length === 0, error: null });
  }, []);

  const loadNetwork = useCallback(async () => {
    const sb = supabaseBrowser();
    const products: CatalogProduct[] = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await sb
        .from("products")
        .select("id, sku, barcode, name, category_id, unit, allow_fractional_qty, selling_price, price_includes_tax, gst_rate, hsn_sac, track_inventory, status, inventory(qty_available, location_id)")
        .eq("status", "active")
        .order("name")
        .range(from, from + PAGE - 1);
      if (error) throw error;
      for (const p of data ?? []) {
        const inv = (p.inventory as { qty_available: number; location_id: string }[] | null)?.find((i) => !locationId || i.location_id === locationId);
        products.push({
          id: p.id, sku: p.sku, barcode: p.barcode, name: p.name, category_id: p.category_id, unit: p.unit,
          allow_fractional_qty: p.allow_fractional_qty, selling_price: String(p.selling_price), price_includes_tax: p.price_includes_tax,
          gst_rate: String(p.gst_rate), hsn_sac: p.hsn_sac, track_inventory: p.track_inventory, status: p.status,
          qty_available: inv ? String(inv.qty_available) : null,
        });
      }
      if (!data || data.length < PAGE) break;
    }
    const [{ data: cats, error: e1 }, { data: methods, error: e2 }] = await Promise.all([
      sb.from("product_categories").select("id, name").eq("active", true).order("sort_order").order("name"),
      sb.from("payment_methods").select("code, name, kind, requires_reference").eq("active", true).order("sort_order"),
    ]);
    if (e1 || e2) throw e1 ?? e2;
    const savedAt = new Date().toISOString();
    await replaceCatalog(products);
    await Promise.all([setMeta("categories", cats ?? []), setMeta("payment_methods", methods ?? []), setMeta("catalog_saved_at", savedAt)]);
    setSt({ products, categories: cats ?? [], methods: methods ?? [], source: "network", savedAt, loading: false, error: null });
  }, [locationId]);

  const reload = useCallback(async () => {
    try {
      if (!navigator.onLine) throw new Error("offline");
      await loadNetwork();
    } catch (e) {
      await loadCache(true);
      if (navigator.onLine) setSt((s) => ({ ...s, error: (e as Error).message }));
    }
  }, [loadCache, loadNetwork]);

  useEffect(() => {
    void loadCache().then(() => reload());
  }, [loadCache, reload]);

  // Realtime: a stock or product change anywhere (other tills, Inventory app) → refresh that row.
  useEffect(() => {
    const sb = supabaseBrowser();
    let ch: RealtimeChannel | null = null;
    let cancelled = false;
    void authorizeRealtime(sb).catch(() => undefined).then(() => {
      if (cancelled) return;
      ch = sb
      .channel("billing-stock")
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "inventory" }, (payload) => {
        const row = payload.new as { product_id: string; qty_available: number; location_id: string };
        if (locationId && row.location_id !== locationId) return;
        void updateCatalogStock([{ product_id: row.product_id, qty_available: row.qty_available }]);
        setSt((s) => ({ ...s, products: s.products.map((p) => (p.id === row.product_id ? { ...p, qty_available: String(row.qty_available) } : p)) }));
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "products" }, () => void reload())
      .subscribe();
    });
    return () => { cancelled = true; if (ch) void sb.removeChannel(ch); };
  }, [locationId, reload]);

  const applyStock = useCallback((updates: { product_id: string; qty_available: number }[]) => {
    const m = new Map(updates.map((u) => [u.product_id, String(u.qty_available)]));
    setSt((s) => ({ ...s, products: s.products.map((p) => (m.has(p.id) ? { ...p, qty_available: m.get(p.id)! } : p)) }));
  }, []);

  return { ...st, reload, applyStock };
}
