"use client";
import { use, useEffect, useState } from "react";
import { formatDateTime, formatINR, formatQty, toFixed2 } from "@pos-suite/shared";
import { listQueue, type QueuedSale } from "@/lib/offline/db";
import { PrintToolbar } from "../../print-toolbar";

/** Receipt for a bill saved offline. Clearly marked: not a tax invoice, no invoice number yet. */
export default function ProvisionalReceiptPage({ params }: { params: Promise<{ txn: string }> }) {
  const { txn: fromServer } = use(params);
  const [item, setItem] = useState<QueuedSale | null | undefined>(undefined);
  useEffect(() => {
    // Offline, the service worker serves one cached copy of this page for every receipt,
    // so the transaction id is read from the address bar, not from the cached render.
    const txn = window.location.pathname.split("/").pop() || fromServer;
    listQueue().then((q) => setItem(q.find((i) => i.client_txn_id === txn) ?? null)).catch(() => setItem(null));
  }, [fromServer]);

  if (item === undefined) return <p className="p-6 text-sm">Loading…</p>;
  if (item === null || !item.preview.receipt) {
    return (
      <p className="p-6 text-sm">
        This bill is no longer pending on this device. If it was confirmed, print the invoice from Transactions.
      </p>
    );
  }
  const r = item.preview.receipt;
  return (
    <>
      <PrintToolbar />
      <style>{`@page { size: 80mm auto; margin: 3mm; }`}</style>
      <article className="mx-auto w-[74mm] py-3 font-mono text-[11px] leading-snug">
        <header className="text-center">
          <div className="text-[13px] font-bold">{r.business_name}</div>
          <div className="mt-1 border-2 border-black px-1 py-0.5 font-bold uppercase">Provisional receipt</div>
          <div className="mt-1">NOT A TAX INVOICE. Pending confirmation.</div>
        </header>
        <div className="mt-2 border-t border-dashed border-black pt-1">
          <div>Ref: {item.client_txn_id.slice(0, 8).toUpperCase()}</div>
          <div>Date: {formatDateTime(r.created_at)}</div>
          <div>Cashier: {r.cashier_name}</div>
          {r.customer_name ? <div>Customer: {r.customer_name}</div> : null}
          <div>Status: {item.status === "rejected" ? "REJECTED by server" : "waiting for confirmation"}</div>
        </div>
        <table className="mt-1 w-full border-t border-dashed border-black">
          <tbody>
            {r.lines.map((l, i) => (
              <tr key={i} className="align-top">
                <td className="py-0.5">{l.name}<div>{formatQty(l.quantity)} {l.unit} x {toFixed2(l.unit_price)}</div></td>
                <td className="py-0.5 text-right">{toFixed2(l.line_total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <dl className="mt-1 border-t border-dashed border-black pt-1">
          {Number(r.discount_total) > 0 ? <Row l="Discount" v={`-${toFixed2(r.discount_total)}`} /> : null}
          {Number(r.tax_total) > 0 ? <Row l="GST" v={toFixed2(r.tax_total)} /> : null}
          {Number(r.round_off) !== 0 ? <Row l="Round off" v={toFixed2(r.round_off)} /> : null}
          <div className="flex justify-between border-t border-black pt-0.5 text-[13px] font-bold"><dt>TOTAL</dt><dd>{formatINR(r.grand_total)}</dd></div>
          {r.payments.map((p, i) => <Row key={i} l={p.method} v={toFixed2(p.tendered ?? p.amount)} />)}
        </dl>
        <p className="mt-2 border-t border-dashed border-black pt-1 text-center">
          The final invoice will be issued once this bill is confirmed. Prices and stock are confirmed by the server.
        </p>
      </article>
    </>
  );
}

function Row({ l, v }: { l: string; v: string }) {
  return <div className="flex justify-between"><dt>{l}</dt><dd>{v}</dd></div>;
}
