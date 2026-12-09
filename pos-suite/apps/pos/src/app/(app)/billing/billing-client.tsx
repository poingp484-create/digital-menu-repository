"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { toast } from "sonner";
import { Minus, Plus, Search, Trash2, UserRound, CloudOff, Percent, ChevronDown, ChevronUp, Clock } from "lucide-react";
import {
  BillError, calcBill, dec, discountPercent, formatINR, formatQty, GST_STATES, GSTIN_PATTERN, isInterState, type BillResult,
} from "@pos-suite/shared";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Notice } from "@/components/ui/page";
import { cn } from "@/lib/utils";
import { useSession } from "@/components/shell/session-context";
import { useOnline, useQueue } from "@/lib/offline/hooks";
import type { CatalogProduct } from "@/lib/offline/db";
import { useCatalog } from "./use-catalog";
import { PaymentDialog, type PaymentLine } from "./payment-dialog";
import { ResultDialog, type SaleOutcome } from "./result-dialog";
import { PendingPanel } from "./pending-panel";
import { DiscountApproval } from "./discount-approval";
import { submitSale } from "@/lib/offline/sync";

export interface CartLine {
  key: string;
  product: CatalogProduct;
  quantity: string;
  discountType: "amount" | "percent";
  discountValue: string;
}

function deviceId(): string {
  const k = "pos-device-id";
  let id = localStorage.getItem(k);
  if (!id) {
    id = `dev-${crypto.randomUUID().slice(0, 8)}`;
    localStorage.setItem(k, id);
  }
  return id;
}

export function BillingClient({ defaultLocationId, registerId }: { defaultLocationId: string | null; registerId: string | null }) {
  const s = useSession();
  const router = useRouter();
  const params = useSearchParams();
  const online = useOnline();
  const catalog = useCatalog(defaultLocationId);
  const queue = useQueue(s.user.id);
  const searchRef = useRef<HTMLInputElement>(null);

  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string>("");
  const [lines, setLines] = useState<CartLine[]>([]);
  const [billDisc, setBillDisc] = useState<{ type: "amount" | "percent"; value: string }>({ type: "amount", value: "" });
  const [customerOpen, setCustomerOpen] = useState(false);
  const [customer, setCustomer] = useState({ name: "", phone: "", gstin: "", state_code: "" });
  const [payOpen, setPayOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [outcome, setOutcome] = useState<SaleOutcome | null>(null);
  const [approvalId, setApprovalId] = useState<string | null>(null);
  const [approvalNeeded, setApprovalNeeded] = useState(false);
  const [pendingOpen, setPendingOpen] = useState(params.get("panel") === "pending");
  // A transaction id per cart: created once, reused on every retry of the same bill.
  const [txnId, setTxnId] = useState<string>(() => crypto.randomUUID());

  const biz = s.business;
  const taxEnabled = biz.gst_registered;
  const placeOfSupply = customer.state_code || (customer.gstin && GSTIN_PATTERN.test(customer.gstin) ? customer.gstin.slice(0, 2) : "") || biz.state_code;
  const inter = isInterState(biz.state_code, placeOfSupply, taxEnabled);
  const shiftRequired = s.settings.require_shift_for_billing && !s.openShift;

  // Quantities already sold offline but not yet confirmed reduce what we may sell offline.
  const queuedQty = useMemo(() => {
    const m = new Map<string, number>();
    for (const q of queue.pending) for (const l of q.preview.lines) m.set(l.product_id, (m.get(l.product_id) ?? 0) + Number(l.quantity));
    return m;
  }, [queue.pending]);

  const availableFor = useCallback((p: CatalogProduct): number | null => {
    if (!p.track_inventory || p.qty_available === null) return null;
    return Number(p.qty_available) - (queuedQty.get(p.id) ?? 0);
  }, [queuedQty]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = catalog.products;
    if (category) list = list.filter((p) => p.category_id === category);
    if (q) list = list.filter((p) => p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q) || (p.barcode ?? "").toLowerCase() === q);
    return list.slice(0, 60);
  }, [catalog.products, query, category]);

  const bill = useMemo((): { result: BillResult | null; error: string | null } => {
    if (lines.length === 0) return { result: null, error: null };
    try {
      const result = calcBill(
        lines.map((l) => ({
          unit_price: l.product.selling_price,
          quantity: l.quantity || "0",
          price_includes_tax: l.product.price_includes_tax,
          gst_rate: l.product.gst_rate,
          discount_amount: l.discountType === "amount" ? l.discountValue || "0" : "0",
          discount_percent: l.discountType === "percent" && l.discountValue ? l.discountValue : null,
        })),
        billDisc.value ? { type: billDisc.type, value: billDisc.value } : null,
        { interState: inter, taxEnabled, roundToRupee: biz.round_to_rupee },
      );
      return { result, error: null };
    } catch (e) {
      return { result: null, error: e instanceof BillError ? e.message : "Check quantities and discounts." };
    }
  }, [lines, billDisc, inter, taxEnabled, biz.round_to_rupee]);

  const discPct = bill.result ? discountPercent(bill.result) : dec(0);
  const overThreshold = discPct.gt(s.settings.discount_approval_percent) && !s.perms.has("sales.discount_override");

  const stockProblems = useMemo(() => {
    const need = new Map<string, number>();
    for (const l of lines) need.set(l.product.id, (need.get(l.product.id) ?? 0) + Number(l.quantity || 0));
    const problems: string[] = [];
    for (const l of lines) {
      const avail = availableFor(l.product);
      if (avail !== null && need.get(l.product.id)! > avail && !problems.includes(l.product.name)) problems.push(l.product.name);
    }
    return problems;
  }, [lines, availableFor]);
  const offlineBlocksStock = !online && s.settings.offline_stock_policy === "known_stock_only" && stockProblems.length > 0;

  const addProduct = useCallback((p: CatalogProduct) => {
    setLines((prev) => {
      const i = prev.findIndex((l) => l.product.id === p.id && !l.discountValue);
      if (i >= 0) {
        const next = [...prev];
        next[i] = { ...next[i]!, quantity: String(dec(next[i]!.quantity || 0).plus(1)) };
        return next;
      }
      return [...prev, { key: crypto.randomUUID(), product: p, quantity: "1", discountType: "amount", discountValue: "" }];
    });
    setApprovalId(null);
  }, []);

  // Barcode scanners type the code and press Enter. Scans that arrive while the
  // catalogue is still loading are held and applied once it is ready (never dropped).
  const [heldScans, setHeldScans] = useState<string[]>([]);
  const resolveCode = useCallback((raw: string): boolean => {
    const q = raw.trim().toLowerCase();
    const exact = catalog.products.find((p) => (p.barcode ?? "").toLowerCase() === q || p.sku.toLowerCase() === q);
    const matches = exact ? [exact] : catalog.products.filter((p) => p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q));
    if (matches.length === 1) {
      addProduct(matches[0]!);
      return true;
    }
    toast.error(`No single product matches “${raw.trim()}”`);
    return false;
  }, [catalog.products, addProduct]);

  useEffect(() => {
    if (catalog.loading || heldScans.length === 0) return;
    heldScans.forEach(resolveCode);
    setHeldScans([]);
  }, [catalog.loading, heldScans, resolveCode]);

  const onSearchKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    const raw = query.trim();
    if (!raw) return;
    if (catalog.loading) {
      setHeldScans((h) => [...h, raw]);
      setQuery("");
      return;
    }
    if (resolveCode(raw)) setQuery("");
  };

  const updateLine = (key: string, patch: Partial<CartLine>) => {
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
    setApprovalId(null);
  };
  const removeLine = (key: string) => setLines((prev) => prev.filter((l) => l.key !== key));

  const resetBill = useCallback(() => {
    setLines([]);
    setBillDisc({ type: "amount", value: "" });
    setCustomer({ name: "", phone: "", gstin: "", state_code: "" });
    setApprovalId(null);
    setApprovalNeeded(false);
    setTxnId(crypto.randomUUID());
    setOutcome(null);
    setTimeout(() => searchRef.current?.focus(), 0);
  }, []);

  const canCharge = !!bill.result && !shiftRequired && !offlineBlocksStock && (!overThreshold || !!approvalId) && !submitting;

  // The shortcut handler reads the latest state through a ref, so a key pressed
  // right after a scan is judged against the bill as it is now.
  const keyState = useRef({ payOpen, outcome, canCharge });
  keyState.current = { payOpen, outcome, canCharge };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const { payOpen, outcome, canCharge } = keyState.current;
      if (payOpen || outcome) return;
      if (e.key === "F2" || (e.key === "/" && document.activeElement?.tagName !== "INPUT")) {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === "F9" && canCharge) {
        e.preventDefault();
        setPayOpen(true);
      } else if (e.key === "Escape" && document.activeElement === searchRef.current) {
        setQuery("");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  async function charge(payments: PaymentLine[]) {
    if (!bill.result) return;
    setSubmitting(true);
    const payload = {
      client_txn_id: txnId,
      register_id: registerId,
      items: lines.map((l) => ({
        product_id: l.product.id,
        quantity: l.quantity,
        unit_price: l.product.selling_price, // used by the server only for offline sales; online it recomputes from the catalogue
        ...(l.discountValue ? (l.discountType === "amount" ? { discount_amount: l.discountValue } : { discount_percent: Number(l.discountValue) }) : {}),
      })),
      bill_discount: billDisc.value ? { type: billDisc.type, value: billDisc.value } : null,
      payments: payments.map((p) => ({ method: p.method, amount: p.amount, ...(p.tendered ? { tendered: p.tendered } : {}), ...(p.reference ? { reference: p.reference } : {}) })),
      customer: {
        name: customer.name, phone: customer.phone,
        gstin: customer.gstin ? customer.gstin.toUpperCase() : null,
        state_code: customer.state_code || null,
      },
      discount_approval_id: approvalId,
    };
    try {
      const out = await submitSale({
        payload,
        userId: s.user.id,
        offlineAllowed: s.settings.offline_billing_enabled,
        shiftId: s.openShift?.id ?? null,
        deviceId: deviceId(),
        preview: {
          grand_total: bill.result.grand_total,
          item_count: lines.length,
          lines: lines.map((l) => ({ product_id: l.product.id, quantity: l.quantity })),
          receipt: {
            business_name: biz.display_name || biz.legal_name,
            cashier_name: s.user.full_name,
            created_at: new Date().toISOString(),
            lines: lines.map((l, i) => ({
              name: l.product.name, quantity: l.quantity, unit: l.product.unit,
              unit_price: l.product.selling_price, line_total: bill.result!.lines[i]!.line_total,
            })),
            discount_total: bill.result.discount_total,
            tax_total: bill.result.tax_total,
            round_off: bill.result.round_off,
            grand_total: bill.result.grand_total,
            payments: payments.map((p) => ({ method: p.method, amount: p.amount, ...(p.tendered ? { tendered: p.tendered } : {}) })),
            ...(customer.name ? { customer_name: customer.name } : {}),
          },
        },
      });
      if (out.kind === "confirmed") {
        catalog.applyStock(out.result.stock);
        setPayOpen(false);
        setOutcome({ kind: "confirmed", result: out.result });
      } else if (out.kind === "queued") {
        setPayOpen(false);
        setOutcome({ kind: "queued", txnId, grandTotal: bill.result.grand_total });
      } else if (out.error.code === "DISCOUNT_APPROVAL_REQUIRED") {
        setPayOpen(false);
        setApprovalNeeded(true);
        toast.error(out.error.message);
      } else {
        toast.error(out.error.message, { description: describeError(out.error) });
        if (out.error.code === "INSUFFICIENT_STOCK") void catalog.reload();
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex h-[calc(100vh-3.5rem)] flex-col lg:flex-row">
      {/* Products */}
      <section className="flex min-h-0 flex-1 flex-col border-line lg:border-r" aria-label="Products">
        <div className="space-y-2 border-b border-line bg-surface p-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
            <Input
              ref={searchRef}
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onSearchKey}
              placeholder="Search name or SKU, or scan a barcode  (F2)"
              className="h-11 pl-9 text-[15px]"
              aria-label="Search products"
              inputMode="search"
            />
          </div>
          <div className="flex gap-1.5 overflow-x-auto pb-0.5">
            <CategoryChip active={!category} onClick={() => setCategory("")}>All</CategoryChip>
            {catalog.categories.map((c) => (
              <CategoryChip key={c.id} active={category === c.id} onClick={() => setCategory(c.id)}>{c.name}</CategoryChip>
            ))}
          </div>
        </div>
        {catalog.source === "cache" ? (
          <Notice tone="warning" className="m-3 mb-0 flex items-center gap-2">
            <CloudOff className="size-4" /> Showing the catalogue saved {catalog.savedAt ? new Date(catalog.savedAt).toLocaleString("en-IN") : ""}. Stock shown is the last known level, not live.
          </Notice>
        ) : null}
        {shiftRequired ? (
          <Notice tone="warning" className="m-3 mb-0">
            Start a shift before billing. <Link className="font-medium underline" href="/my-shift">Go to My Shift</Link>
          </Notice>
        ) : null}
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {catalog.loading ? (
            <p className="p-6 text-center text-sm text-muted">Loading products…</p>
          ) : results.length === 0 ? (
            <p className="p-6 text-center text-sm text-muted">{catalog.products.length ? "No matching products." : "No products yet. Add products first."}</p>
          ) : (
            <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
              {results.map((p) => {
                const avail = availableFor(p);
                const out = avail !== null && avail <= 0;
                return (
                  <li key={p.id}>
                    <button
                      onClick={() => addProduct(p)}
                      className={cn("flex h-full w-full flex-col rounded-md border border-line bg-surface p-2.5 text-left hover:border-accent hover:bg-accent-soft/40", out && "opacity-60")}
                    >
                      <span className="line-clamp-2 text-[13.5px] font-medium leading-snug text-ink">{p.name}</span>
                      <span className="mt-0.5 text-[11.5px] text-muted">{p.sku}</span>
                      <span className="mt-auto flex items-end justify-between pt-2">
                        <span className="num text-[14px] font-semibold">{formatINR(p.selling_price)}</span>
                        <span className={cn("num text-[11.5px]", out ? "text-danger" : avail !== null && avail <= 5 ? "text-warning" : "text-muted")}>
                          {avail === null ? (p.track_inventory ? "—" : "service") : out ? "Out of stock" : `${formatQty(avail)} ${p.unit}`}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>

      {/* Cart */}
      <section className="flex min-h-0 w-full flex-col bg-surface lg:w-[430px] xl:w-[470px]" aria-label="Current bill">
        <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
          <h2 className="text-sm font-semibold">Current bill <span className="font-normal text-muted">· {lines.length} item{lines.length === 1 ? "" : "s"}</span></h2>
          <div className="flex gap-1">
            <Button variant="ghost" size="sm" onClick={() => setPendingOpen(true)}>
              <Clock /> Pending {queue.items.length ? `(${queue.items.length})` : ""}
            </Button>
            {lines.length ? <Button variant="ghost" size="sm" onClick={resetBill}>Clear</Button> : null}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {lines.length === 0 ? (
            <p className="px-4 py-10 text-center text-sm text-muted">Scan or tap a product to start a bill.</p>
          ) : (
            <ul className="divide-y divide-line">
              {lines.map((l, i) => {
                const lr = bill.result?.lines[i];
                return (
                  <li key={l.key} className="px-4 py-2.5">
                    <div className="flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13.5px] font-medium">{l.product.name}</div>
                        <div className="num text-[11.5px] text-muted">
                          {formatINR(l.product.selling_price)} / {l.product.unit} · GST {Number(l.product.gst_rate)}% {l.product.price_includes_tax ? "incl." : "extra"}
                        </div>
                      </div>
                      <div className="num text-right text-[14px] font-semibold">{lr ? formatINR(lr.line_total) : "—"}</div>
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      <div className="flex items-center rounded-md border border-line-strong">
                        <button className="grid size-9 place-items-center hover:bg-canvas" aria-label="Decrease" onClick={() => {
                          const q = dec(l.quantity || 0).minus(1);
                          if (q.lte(0)) removeLine(l.key); else updateLine(l.key, { quantity: q.toString() });
                        }}><Minus className="size-4" /></button>
                        <input
                          className="num h-9 w-16 border-x border-line-strong text-center text-sm focus:outline-none"
                          value={l.quantity}
                          inputMode="decimal"
                          aria-label={`Quantity of ${l.product.name}`}
                          onChange={(e) => {
                            const v = e.target.value;
                            const ok = l.product.allow_fractional_qty ? /^\d{0,7}(\.\d{0,3})?$/.test(v) : /^\d{0,7}$/.test(v);
                            if (ok) updateLine(l.key, { quantity: v });
                          }}
                        />
                        <button className="grid size-9 place-items-center hover:bg-canvas" aria-label="Increase" onClick={() => updateLine(l.key, { quantity: dec(l.quantity || 0).plus(1).toString() })}>
                          <Plus className="size-4" />
                        </button>
                      </div>
                      <div className="flex flex-1 items-center gap-1">
                        <Select className="h-9 w-14 px-1.5" value={l.discountType} aria-label="Discount type" onChange={(e) => updateLine(l.key, { discountType: e.target.value as "amount" | "percent" })}>
                          <option value="amount">₹</option>
                          <option value="percent">%</option>
                        </Select>
                        <Input className="num h-9" placeholder="Discount" inputMode="decimal" value={l.discountValue} aria-label="Line discount"
                          onChange={(e) => /^\d{0,9}(\.\d{0,2})?$/.test(e.target.value) && updateLine(l.key, { discountValue: e.target.value })} />
                      </div>
                      <button className="grid size-9 place-items-center rounded-md text-muted hover:bg-danger-soft hover:text-danger" aria-label={`Remove ${l.product.name}`} onClick={() => removeLine(l.key)}>
                        <Trash2 className="size-4" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="space-y-2 border-t border-line p-4">
          <button className="flex w-full items-center justify-between text-[13px] text-ink-2" onClick={() => setCustomerOpen((v) => !v)}>
            <span className="flex items-center gap-1.5"><UserRound className="size-4" /> Customer {customer.name || customer.gstin ? `· ${customer.name || customer.gstin}` : "(optional)"}</span>
            {customerOpen ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
          </button>
          {customerOpen ? (
            <div className="grid grid-cols-2 gap-2">
              <Input placeholder="Name" value={customer.name} onChange={(e) => setCustomer({ ...customer, name: e.target.value })} aria-label="Customer name" />
              <Input placeholder="Phone" inputMode="tel" value={customer.phone} onChange={(e) => setCustomer({ ...customer, phone: e.target.value })} aria-label="Customer phone" />
              <Input placeholder="GSTIN (B2B)" value={customer.gstin} aria-label="Customer GSTIN"
                aria-invalid={!!customer.gstin && !GSTIN_PATTERN.test(customer.gstin.toUpperCase())}
                onChange={(e) => setCustomer({ ...customer, gstin: e.target.value.toUpperCase().slice(0, 15) })} />
              <Select value={customer.state_code} onChange={(e) => setCustomer({ ...customer, state_code: e.target.value })} aria-label="Place of supply">
                <option value="">Place of supply: {biz.state_code} (shop)</option>
                {GST_STATES.map((st) => <option key={st.code} value={st.code}>{st.code} {st.name}</option>)}
              </Select>
            </div>
          ) : null}

          <div className="flex items-center gap-2">
            <Percent className="size-4 text-muted" />
            <span className="text-[13px] text-ink-2">Bill discount</span>
            <Select className="ml-auto h-8 w-16 px-1.5" value={billDisc.type} onChange={(e) => { setBillDisc({ ...billDisc, type: e.target.value as "amount" | "percent" }); setApprovalId(null); }} aria-label="Bill discount type">
              <option value="amount">₹</option>
              <option value="percent">%</option>
            </Select>
            <Input className="num h-8 w-28" inputMode="decimal" value={billDisc.value} placeholder="0" aria-label="Bill discount"
              onChange={(e) => { if (/^\d{0,9}(\.\d{0,2})?$/.test(e.target.value)) { setBillDisc({ ...billDisc, value: e.target.value }); setApprovalId(null); } }} />
          </div>

          {bill.error ? <Notice tone="danger">{bill.error}</Notice> : null}
          {offlineBlocksStock ? <Notice tone="danger">Offline: not enough known stock for {stockProblems.join(", ")}.</Notice> : null}
          {!offlineBlocksStock && stockProblems.length > 0 ? <Notice tone="warning">Stock may be insufficient for {stockProblems.join(", ")}. The server will check.</Notice> : null}
          {overThreshold && bill.result ? (
            <DiscountApproval
              discountTotal={bill.result.discount_total}
              percent={discPct.toFixed(1)}
              threshold={String(s.settings.discount_approval_percent)}
              approvalId={approvalId}
              onApproved={setApprovalId}
              highlight={approvalNeeded}
              online={online}
            />
          ) : null}

          {bill.result ? (
            <dl className="num space-y-0.5 text-[13px]">
              <Row label="Subtotal" value={formatINR(bill.result.gross_total)} />
              {dec(bill.result.discount_total).gt(0) ? <Row label="Discounts" value={`− ${formatINR(bill.result.discount_total)}`} /> : null}
              {taxEnabled ? <Row label="Taxable value" value={formatINR(bill.result.taxable_total)} /> : null}
              {taxEnabled && !inter ? <Row label="CGST" value={formatINR(bill.result.cgst_total)} /> : null}
              {taxEnabled && !inter ? <Row label="SGST" value={formatINR(bill.result.sgst_total)} /> : null}
              {taxEnabled && inter ? <Row label="IGST" value={formatINR(bill.result.igst_total)} /> : null}
              {dec(bill.result.round_off).isZero() ? null : <Row label="Round off" value={formatINR(bill.result.round_off)} />}
            </dl>
          ) : null}
          <Button size="xl" className="w-full justify-between" disabled={!canCharge} onClick={() => setPayOpen(true)}>
            <span>Charge <span className="text-xs font-normal opacity-80">(F9)</span></span>
            <span className="num text-lg">{bill.result ? formatINR(bill.result.grand_total) : formatINR(0)}</span>
          </Button>
          {!online ? <p className="text-center text-[12px] text-warning">Offline — bills will be saved on this device and confirmed when the connection returns.</p> : null}
        </div>
      </section>

      {bill.result ? (
        <PaymentDialog
          open={payOpen}
          onOpenChange={setPayOpen}
          total={bill.result.grand_total}
          methods={catalog.methods}
          submitting={submitting}
          onConfirm={charge}
        />
      ) : null}
      <ResultDialog outcome={outcome} onNewBill={resetBill} />
      <PendingPanel open={pendingOpen} onOpenChange={(o) => { setPendingOpen(o); if (!o && params.get("panel")) router.replace("/billing"); }} />
    </div>
  );
}

function describeError(e: { code: string; details?: unknown }): string | undefined {
  const d = e.details as Record<string, unknown> | undefined;
  if (e.code === "INSUFFICIENT_STOCK" && d && typeof d === "object") return `${d.sku ?? "Item"}: ${d.available} available, ${d.requested} requested.`;
  if (e.code === "PAYMENT_MISMATCH" && d && typeof d === "object") return `Payable ${d.payable}, paid ${d.paid}.`;
  return typeof e.details === "string" ? e.details : undefined;
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between">
      <dt className="text-muted">{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function CategoryChip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={cn("h-8 shrink-0 rounded-md border px-3 text-[13px]", active ? "border-accent bg-accent text-white" : "border-line bg-surface text-ink-2 hover:bg-canvas")}
    >
      {children}
    </button>
  );
}
