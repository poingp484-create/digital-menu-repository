import { notFound } from "next/navigation";
import { formatDateTime, formatQty, toFixed2 } from "@pos-suite/shared";
import { supabaseServer } from "@/lib/supabase/server";
import { amountInWords, businessAddress, documentTitle, placeOfSupplyLabel, taxSummary, type SaleDoc } from "@/lib/invoice";
import { PrintToolbar } from "../../print-toolbar";

export const metadata = { title: "Invoice" };

const n2 = (v: number | string) => toFixed2(v);

export default async function InvoicePrintPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ size?: string; auto?: string }>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await supabaseServer();
  const [{ data, error }, { data: methods }] = await Promise.all([
    supabase.rpc("sale_document", { p_sale_id: id }),
    supabase.from("payment_methods").select("code, name"),
  ]);
  if (error || !data) notFound();
  const doc = data as unknown as SaleDoc;
  const methodName = (code: string) => methods?.find((m) => m.code === code)?.name ?? code;
  const thermal = sp.size === "thermal";
  const s = doc.sale;
  const b = doc.business;
  const gst = s.document_type === "tax_invoice";
  const summary = gst ? taxSummary(doc) : [];
  const base = `/print/invoice/${id}`;

  const toolbar = (
    <PrintToolbar
      autoPrint={sp.auto === "1"}
      sizeLinks={[
        { href: base, label: "A4", active: !thermal },
        { href: `${base}?size=thermal`, label: "80 mm receipt", active: thermal },
      ]}
      extra={<a className="text-[13px] text-accent underline" href={`/api/invoices/${id}/pdf`}>Download PDF</a>}
    />
  );

  const status = s.status !== "completed" ? (
    <div className="my-2 border-2 border-black px-2 py-1 text-center text-sm font-bold uppercase tracking-widest">
      {s.status === "cancelled" ? "Cancelled" : s.status === "refunded" ? "Fully refunded" : "Partially refunded"}
    </div>
  ) : null;

  if (thermal) {
    return (
      <>
        {toolbar}
        <style>{`@page { size: 80mm auto; margin: 3mm; }`}</style>
        <article className="mx-auto w-[74mm] py-3 font-mono text-[11px] leading-snug">
          <header className="text-center">
            <div className="text-[13px] font-bold">{b.display_name}</div>
            {b.legal_name !== b.display_name ? <div>{b.legal_name}</div> : null}
            {businessAddress(b).map((l) => <div key={l}>{l}</div>)}
            {b.gstin ? <div>GSTIN: {b.gstin}</div> : null}
            <div className="mt-1 font-bold uppercase">{documentTitle(doc)}</div>
          </header>
          {status}
          <div className="mt-2 border-t border-dashed border-black pt-1">
            <div>No: {s.invoice_number}</div>
            <div>Date: {formatDateTime(s.sold_at)}</div>
            <div>Cashier: {doc.cashier?.full_name ?? ""}</div>
            {s.customer_name ? <div>Customer: {s.customer_name}</div> : null}
            {s.customer_gstin ? <div>Cust. GSTIN: {s.customer_gstin}</div> : null}
          </div>
          <table className="mt-1 w-full border-t border-dashed border-black">
            <tbody>
              {doc.items.map((i) => (
                <tr key={i.line_no} className="align-top">
                  <td className="py-0.5">
                    {i.product_name}
                    <div>{formatQty(i.quantity)} x {n2(i.unit_price)}{gst ? ` @${Number(i.gst_rate)}%` : ""}</div>
                  </td>
                  <td className="py-0.5 text-right">{n2(i.line_total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <dl className="mt-1 border-t border-dashed border-black pt-1">
            {Number(s.discount_total) > 0 ? <TR l="Discount" v={`-${n2(s.discount_total)}`} /> : null}
            {gst ? <TR l="Taxable" v={n2(s.taxable_total)} /> : null}
            {gst && !s.is_inter_state ? <><TR l="CGST" v={n2(s.cgst_total)} /><TR l="SGST" v={n2(s.sgst_total)} /></> : null}
            {gst && s.is_inter_state ? <TR l="IGST" v={n2(s.igst_total)} /> : null}
            {Number(s.round_off) !== 0 ? <TR l="Round off" v={n2(s.round_off)} /> : null}
            <div className="flex justify-between border-t border-black pt-0.5 text-[13px] font-bold"><dt>TOTAL Rs.</dt><dd>{n2(s.grand_total)}</dd></div>
            {doc.payments.map((p, i) => <TR key={i} l={methodName(p.method_code)} v={n2(p.tendered ?? p.amount)} />)}
            {Number(s.change_given) > 0 ? <TR l="Change" v={n2(s.change_given)} /> : null}
          </dl>
          {b.invoice_footer ? <p className="mt-2 border-t border-dashed border-black pt-1 text-center">{b.invoice_footer}</p> : null}
        </article>
      </>
    );
  }

  return (
    <>
      {toolbar}
      <style>{`@page { size: A4; margin: 12mm; }`}</style>
      <article className="mx-auto max-w-[190mm] px-2 py-6 text-[12px] leading-snug">
        <header className="flex items-start justify-between gap-6 border-b border-black pb-3">
          <div>
            <div className="text-lg font-bold">{b.display_name}</div>
            {b.legal_name !== b.display_name ? <div>{b.legal_name}</div> : null}
            {businessAddress(b).map((l) => <div key={l}>{l}</div>)}
            {b.gstin ? <div className="font-medium">GSTIN: {b.gstin}</div> : null}
          </div>
          <div className="text-right">
            <div className="text-base font-bold uppercase tracking-wide">{documentTitle(doc)}</div>
            <div>No. <span className="font-medium">{s.invoice_number}</span></div>
            <div>Date {formatDateTime(s.sold_at)}</div>
            {gst ? <div>Place of supply: {placeOfSupplyLabel(s.place_of_supply)}</div> : null}
            {s.source === "offline" ? <div className="text-[11px]">Billed offline, confirmed {formatDateTime(s.created_at)}</div> : null}
          </div>
        </header>
        {status}
        <section className="grid grid-cols-2 gap-4 border-b border-black py-2">
          <div>
            <div className="text-[11px] uppercase text-neutral-600">Billed to</div>
            <div>{s.customer_name || "Walk-in customer"}</div>
            {s.customer_phone ? <div>{s.customer_phone}</div> : null}
            {s.customer_gstin ? <div>GSTIN: {s.customer_gstin}</div> : null}
          </div>
          <div className="text-right">
            <div className="text-[11px] uppercase text-neutral-600">Cashier</div>
            <div>{doc.cashier ? `${doc.cashier.full_name} (${doc.cashier.employee_code})` : ""}</div>
          </div>
        </section>

        <table className="mt-2 w-full border-collapse">
          <thead>
            <tr className="border-b border-black text-left text-[11px] uppercase">
              <th className="py-1 pr-1">#</th>
              <th className="py-1 pr-1">Item</th>
              {gst ? <th className="py-1 pr-1">HSN/SAC</th> : null}
              <th className="py-1 pr-1 text-right">Qty</th>
              <th className="py-1 pr-1 text-right">Rate</th>
              <th className="py-1 pr-1 text-right">Disc.</th>
              {gst ? <th className="py-1 pr-1 text-right">Taxable</th> : null}
              {gst ? <th className="py-1 pr-1 text-right">GST</th> : null}
              <th className="py-1 text-right">Amount</th>
            </tr>
          </thead>
          <tbody>
            {doc.items.map((i) => (
              <tr key={i.line_no} className="border-b border-neutral-300 align-top">
                <td className="py-1 pr-1">{i.line_no}</td>
                <td className="py-1 pr-1">{i.product_name}<div className="text-[10.5px] text-neutral-600">{i.sku}{i.price_includes_tax && gst ? " · price incl. GST" : ""}</div></td>
                {gst ? <td className="py-1 pr-1">{i.hsn_sac ?? ""}</td> : null}
                <td className="py-1 pr-1 text-right">{formatQty(i.quantity)} {i.unit}</td>
                <td className="py-1 pr-1 text-right">{n2(i.unit_price)}</td>
                <td className="py-1 pr-1 text-right">{Number(i.line_discount) + Number(i.bill_discount_share) > 0 ? n2(Number(i.line_discount) + Number(i.bill_discount_share)) : ""}</td>
                {gst ? <td className="py-1 pr-1 text-right">{n2(i.taxable_value)}</td> : null}
                {gst ? <td className="py-1 pr-1 text-right">{Number(i.gst_rate)}%<div className="text-[10.5px]">{n2(i.tax_amount)}</div></td> : null}
                <td className="py-1 text-right">{n2(i.line_total)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <section className="mt-3 flex justify-between gap-6">
          <div className="flex-1">
            {gst ? (
              <table className="w-full border-collapse text-[11px]">
                <thead>
                  <tr className="border-b border-black text-left">
                    <th className="py-0.5">HSN/SAC</th><th className="text-right">Rate</th><th className="text-right">Taxable</th>
                    {s.is_inter_state ? <th className="text-right">IGST</th> : <><th className="text-right">CGST</th><th className="text-right">SGST</th></>}
                    <th className="text-right">Total tax</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.map((r) => (
                    <tr key={`${r.hsn}${r.rate}`} className="border-b border-neutral-300">
                      <td className="py-0.5">{r.hsn}</td><td className="text-right">{r.rate}%</td><td className="text-right">{r.taxable}</td>
                      {s.is_inter_state ? <td className="text-right">{r.igst}</td> : <><td className="text-right">{r.cgst}</td><td className="text-right">{r.sgst}</td></>}
                      <td className="text-right">{r.tax}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
            <p className="mt-3"><span className="text-[11px] uppercase text-neutral-600">Amount in words: </span>{amountInWords(s.grand_total)}</p>
            <p className="mt-2 text-[11px]">
              Paid: {doc.payments.map((p) => `${methodName(p.method_code)} Rs. ${n2(p.amount)}${p.reference ? ` (${p.reference})` : ""}`).join(", ")}
              {Number(s.change_given) > 0 ? ` · Change returned Rs. ${n2(s.change_given)}` : ""}
            </p>
          </div>
          <dl className="w-64 shrink-0 space-y-0.5">
            <TR l="Subtotal" v={n2(s.gross_total)} />
            {Number(s.discount_total) > 0 ? <TR l="Discount" v={`- ${n2(s.discount_total)}`} /> : null}
            {gst ? <TR l="Taxable value" v={n2(s.taxable_total)} /> : null}
            {gst && !s.is_inter_state ? <><TR l="CGST" v={n2(s.cgst_total)} /><TR l="SGST" v={n2(s.sgst_total)} /></> : null}
            {gst && s.is_inter_state ? <TR l="IGST" v={n2(s.igst_total)} /> : null}
            {Number(s.round_off) !== 0 ? <TR l="Round off" v={n2(s.round_off)} /> : null}
            <div className="flex justify-between border-t border-black pt-1 text-sm font-bold"><dt>Total (Rs.)</dt><dd>{n2(s.grand_total)}</dd></div>
            {Number(s.refunded_total) > 0 ? <TR l="Refunded" v={n2(s.refunded_total)} /> : null}
          </dl>
        </section>
        <footer className="mt-8 flex items-end justify-between border-t border-black pt-2 text-[11px]">
          <div>{b.invoice_footer}</div>
          <div className="text-right">For {b.legal_name}<div className="mt-8">Authorised signatory</div></div>
        </footer>
      </article>
    </>
  );
}

function TR({ l, v }: { l: string; v: string }) {
  return <div className="flex justify-between"><dt>{l}</dt><dd className="tabular-nums">{v}</dd></div>;
}
