import "server-only";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { formatDateTime, formatQty, toFixed2 } from "@pos-suite/shared";
import { amountInWords, businessAddress, documentTitle, placeOfSupplyLabel, taxSummary, type SaleDoc } from "./invoice";

/**
 * A4 invoice PDF. Uses the standard Helvetica font, which cannot draw the rupee
 * sign, so amounts are labelled "Rs.". Characters outside the font's character
 * set (e.g. Devanagari product names) are replaced with "?" rather than failing.
 */
const A4: [number, number] = [595.28, 841.89];
const M = 36; // margin
const BLACK = rgb(0, 0, 0);
const GREY = rgb(0.4, 0.4, 0.4);
const RULE = rgb(0.75, 0.75, 0.75);

export function safe(text: string): string {
  // WinAnsi covers Latin-1 plus a few typographic characters.
  return text.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/₹/g, "Rs.")
    .replace(/[^\x20-\x7e\xa0-\xff]/g, "?");
}

export function fit(font: PDFFont, text: string, size: number, width: number): string {
  let t = safe(text);
  if (font.widthOfTextAtSize(t, size) <= width) return t;
  while (t.length > 1 && font.widthOfTextAtSize(`${t}...`, size) > width) t = t.slice(0, -1);
  return `${t}...`;
}

export function wrap(font: PDFFont, text: string, size: number, width: number): string[] {
  const words = safe(text).split(/\s+/);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (font.widthOfTextAtSize(next, size) > width && cur) {
      lines.push(cur);
      cur = w;
    } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines;
}

export async function renderInvoicePdf(doc: SaleDoc, methodName: (code: string) => string): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`${documentTitle(doc)} ${doc.sale.invoice_number}`);
  pdf.setProducer("POS Suite");
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const s = doc.sale;
  const b = doc.business;
  const gst = s.document_type === "tax_invoice";

  let page: PDFPage = pdf.addPage(A4);
  let y = A4[1] - M;
  const W = A4[0] - 2 * M;

  const text = (t: string, x: number, yy: number, size = 9, f: PDFFont = font, color = BLACK) =>
    page.drawText(safe(t), { x, y: yy, size, font: f, color });
  const right = (t: string, xRight: number, yy: number, size = 9, f: PDFFont = font) =>
    page.drawText(safe(t), { x: xRight - f.widthOfTextAtSize(safe(t), size), y: yy, size, font: f, color: BLACK });
  const rule = (yy: number, color = BLACK, thickness = 0.6) =>
    page.drawLine({ start: { x: M, y: yy }, end: { x: M + W, y: yy }, thickness, color });

  // Header
  text(b.display_name, M, y - 12, 15, bold);
  let ly = y - 26;
  const headLines = [
    ...(b.legal_name !== b.display_name ? [b.legal_name] : []),
    ...businessAddress(b),
    ...(b.gstin ? [`GSTIN: ${b.gstin}`] : []),
  ];
  for (const l of headLines) { text(fit(font, l, 9, W * 0.6), M, ly); ly -= 11; }
  right(documentTitle(doc).toUpperCase(), M + W, y - 12, 12, bold);
  right(`No. ${s.invoice_number}`, M + W, y - 26, 9.5, bold);
  right(`Date ${formatDateTime(s.sold_at)}`, M + W, y - 38);
  if (gst) right(`Place of supply: ${placeOfSupplyLabel(s.place_of_supply)}`, M + W, y - 50);
  if (s.source === "offline") right(`Billed offline, confirmed ${formatDateTime(s.created_at)}`, M + W, y - 62, 8);
  y = Math.min(ly, y - 70) - 4;
  rule(y);

  if (s.status !== "completed") {
    const label = s.status === "cancelled" ? "CANCELLED" : s.status === "refunded" ? "FULLY REFUNDED" : "PARTIALLY REFUNDED";
    y -= 16;
    text(label, M + W / 2 - bold.widthOfTextAtSize(label, 12) / 2, y, 12, bold);
    y -= 6;
    rule(y);
  }

  // Parties
  y -= 13;
  text("BILLED TO", M, y, 7.5, font, GREY);
  right("CASHIER", M + W, y, 7.5);
  y -= 11;
  text(fit(font, s.customer_name || "Walk-in customer", 9, W / 2), M, y);
  right(doc.cashier ? `${doc.cashier.full_name} (${doc.cashier.employee_code})` : "", M + W, y);
  if (s.customer_phone) { y -= 11; text(s.customer_phone, M, y); }
  if (s.customer_gstin) { y -= 11; text(`GSTIN: ${s.customer_gstin}`, M, y); }
  y -= 8;
  rule(y);

  // Items table
  type Col = { key: string; title: string; w: number; align: "l" | "r" };
  const cols: Col[] = gst
    ? [
        { key: "no", title: "#", w: 18, align: "l" }, { key: "item", title: "Item", w: 165, align: "l" },
        { key: "hsn", title: "HSN/SAC", w: 50, align: "l" }, { key: "qty", title: "Qty", w: 52, align: "r" },
        { key: "rate", title: "Rate", w: 52, align: "r" }, { key: "disc", title: "Disc.", w: 42, align: "r" },
        { key: "taxable", title: "Taxable", w: 56, align: "r" }, { key: "gst", title: "GST", w: 30, align: "r" },
        { key: "amt", title: "Amount", w: W - 465, align: "r" },
      ]
    : [
        { key: "no", title: "#", w: 22, align: "l" }, { key: "item", title: "Item", w: 250, align: "l" },
        { key: "qty", title: "Qty", w: 70, align: "r" }, { key: "rate", title: "Rate", w: 70, align: "r" },
        { key: "disc", title: "Disc.", w: 50, align: "r" }, { key: "amt", title: "Amount", w: W - 462, align: "r" },
      ];
  const drawRow = (vals: Record<string, string>, f: PDFFont, size: number) => {
    let x = M;
    for (const c of cols) {
      const v = fit(f, vals[c.key] ?? "", size, c.w - 4);
      if (c.align === "l") text(v, x, y, size, f); else right(v, x + c.w - 2, y, size, f);
      x += c.w;
    }
  };
  const header = () => {
    y -= 13;
    drawRow(Object.fromEntries(cols.map((c) => [c.key, c.title])), bold, 8);
    y -= 5;
    rule(y);
  };
  const ensure = (needed: number) => {
    if (y - needed < M + 20) {
      page = pdf.addPage(A4);
      y = A4[1] - M;
      text(`${documentTitle(doc)} ${s.invoice_number} (continued)`, M, y - 10, 9, bold);
      y -= 16;
      header();
    }
  };
  header();
  for (const i of doc.items) {
    ensure(26);
    y -= 12;
    const disc = Number(i.line_discount) + Number(i.bill_discount_share);
    drawRow({
      no: String(i.line_no), item: i.product_name, hsn: i.hsn_sac ?? "", qty: `${formatQty(i.quantity)} ${i.unit}`,
      rate: toFixed2(i.unit_price), disc: disc > 0 ? toFixed2(disc) : "", taxable: toFixed2(i.taxable_value),
      gst: `${Number(i.gst_rate)}%`, amt: toFixed2(i.line_total),
    }, font, 8.5);
    y -= 9;
    text(fit(font, `${i.sku}${i.price_includes_tax && gst ? " - price incl. GST" : ""}${gst ? ` - tax ${toFixed2(i.tax_amount)}` : ""}`, 7, 300), M + cols[0]!.w, y, 7, font, GREY);
    y -= 4;
    rule(y, RULE, 0.4);
  }

  // Totals block
  const totals: [string, string, boolean?][] = [["Subtotal", toFixed2(s.gross_total)]];
  if (Number(s.discount_total) > 0) totals.push(["Discount", `- ${toFixed2(s.discount_total)}`]);
  if (gst) totals.push(["Taxable value", toFixed2(s.taxable_total)]);
  if (gst && !s.is_inter_state) totals.push(["CGST", toFixed2(s.cgst_total)], ["SGST", toFixed2(s.sgst_total)]);
  if (gst && s.is_inter_state) totals.push(["IGST", toFixed2(s.igst_total)]);
  if (Number(s.round_off) !== 0) totals.push(["Round off", toFixed2(s.round_off)]);
  totals.push(["Total (Rs.)", toFixed2(s.grand_total), true]);
  if (Number(s.refunded_total) > 0) totals.push(["Refunded", toFixed2(s.refunded_total)]);

  const summary = gst ? taxSummary(doc) : [];
  ensure(Math.max(totals.length * 12, summary.length * 11 + 20) + 70);
  y -= 6;
  const top = y;
  const tx = M + W - 190;
  let ty = top;
  for (const [l, v, strong] of totals) {
    ty -= 12;
    if (strong) page.drawLine({ start: { x: tx, y: ty + 9 }, end: { x: M + W, y: ty + 9 }, thickness: 0.6, color: BLACK });
    text(l, tx, ty, strong ? 10 : 9, strong ? bold : font);
    right(v, M + W, ty, strong ? 10 : 9, strong ? bold : font);
  }

  let sy = top;
  if (gst) {
    const sc = s.is_inter_state ? [55, 35, 75, 75, 75] : [55, 35, 65, 50, 50, 60]; // ≤ 315pt: leaves a gap before the totals column
    const titles = s.is_inter_state ? ["HSN/SAC", "Rate", "Taxable", "IGST", "Total tax"] : ["HSN/SAC", "Rate", "Taxable", "CGST", "SGST", "Total tax"];
    const rowOut = (vals: string[], f: PDFFont) => {
      let x = M;
      vals.forEach((v, i) => {
        if (i === 0) text(fit(f, v, 7.5, sc[i]! - 4), x, sy, 7.5, f); else right(v, x + sc[i]!, sy, 7.5, f);
        x += sc[i]!;
      });
    };
    sy -= 11;
    rowOut(titles, bold);
    for (const r of summary) {
      sy -= 10;
      rowOut(s.is_inter_state ? [r.hsn, `${r.rate}%`, r.taxable, r.igst, r.tax] : [r.hsn, `${r.rate}%`, r.taxable, r.cgst, r.sgst, r.tax], font);
    }
  }
  y = Math.min(ty, sy) - 16;
  for (const l of wrap(font, `Amount in words: ${amountInWords(s.grand_total)}`, 8.5, W)) { text(l, M, y, 8.5); y -= 11; }
  const paid = doc.payments.map((p) => `${methodName(p.method_code)} Rs. ${toFixed2(p.amount)}${p.reference ? ` (${p.reference})` : ""}`).join(", ");
  for (const l of wrap(font, `Paid: ${paid}${Number(s.change_given) > 0 ? `; change returned Rs. ${toFixed2(s.change_given)}` : ""}`, 8.5, W)) { text(l, M, y, 8.5); y -= 11; }

  // Footer
  ensure(60);
  y -= 10;
  rule(y);
  y -= 12;
  right(`For ${b.legal_name}`, M + W, y, 8.5);
  right("Authorised signatory", M + W, y - 36, 8.5);
  for (const l of wrap(font, b.invoice_footer || "", 8, W * 0.6).slice(0, 4)) { text(l, M, y, 8); y -= 10; }
  text("This is a computer-generated document.", M, M + 4, 7, font, GREY);

  return pdf.save();
}
