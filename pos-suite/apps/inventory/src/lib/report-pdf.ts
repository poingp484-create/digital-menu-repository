import "server-only";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { formatDateTime } from "@pos-suite/shared";
import { displayCell, isNumeric, type Report } from "./report-types";

/** Landscape A4 PDF: every section as a table, headers repeated on each page. */
const PAGE: [number, number] = [841.89, 595.28];
const M = 32;
const ROW = 15;
const INK = rgb(0.07, 0.09, 0.15);
const MUTED = rgb(0.42, 0.45, 0.5);
const RULE = rgb(0.85, 0.87, 0.9);
const BAND = rgb(0.96, 0.965, 0.975);

/** Standard PDF fonts cover WinAnsi only. */
export function safe(text: string): string {
  return text.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/₹/g, "Rs.").replace(/[×]/g, "x")
    .replace(/[≤]/g, "<=").replace(/[÷]/g, "/").replace(/[→]/g, "->").replace(/[^\x20-\x7e\xa0-\xff]/g, "?");
}
function fit(font: PDFFont, text: string, size: number, width: number): string {
  let t = safe(text);
  if (font.widthOfTextAtSize(t, size) <= width) return t;
  while (t.length > 1 && font.widthOfTextAtSize(`${t}...`, size) > width) t = t.slice(0, -1);
  return `${t}...`;
}
function wrap(font: PDFFont, text: string, size: number, width: number): string[] {
  const lines: string[] = [];
  let cur = "";
  for (const w of safe(text).split(/\s+/)) {
    const next = cur ? `${cur} ${w}` : w;
    if (font.widthOfTextAtSize(next, size) > width && cur) { lines.push(cur); cur = w; } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines;
}

export async function renderReportPdf(report: Report, meta: { business: string; generatedBy: string }): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`${report.title}${report.period ? ` - ${report.period}` : ""}`);
  pdf.setProducer("POS Suite Inventory");
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const W = PAGE[0] - 2 * M;
  let page!: PDFPage;
  let y = 0;
  const text = (s: string, x: number, yy: number, size: number, f: PDFFont = font, color = INK) => page.drawText(safe(s), { x, y: yy, size, font: f, color });

  const newPage = () => {
    page = pdf.addPage(PAGE);
    y = PAGE[1] - M;
    text(meta.business, M, y - 12, 13, bold);
    const right = `${report.title}${report.period ? ` · ${report.period}` : ""}`;
    text(right, PAGE[0] - M - bold.widthOfTextAtSize(safe(right), 10), y - 11, 10, bold);
    y -= 26;
    page.drawLine({ start: { x: M, y }, end: { x: PAGE[0] - M, y }, thickness: 0.7, color: RULE });
    y -= 12;
  };
  const ensure = (h: number) => { if (y - h < M + 16) { newPage(); return true; } return false; };

  newPage();
  for (const note of report.notes ?? []) {
    for (const line of wrap(font, note, 8, W)) { ensure(11); text(line, M, y - 8, 8, font, MUTED); y -= 11; }
    y -= 4;
  }
  for (const sec of report.sections) {
    const weights = sec.cols.map((c) => c.width ?? 12);
    const total = weights.reduce((a, b) => a + b, 0);
    const widths = weights.map((w) => (w / total) * W);
    const xs = widths.map((_, i) => M + widths.slice(0, i).reduce((a, b) => a + b, 0));
    const header = () => {
      page.drawRectangle({ x: M, y: y - ROW + 4, width: W, height: ROW, color: BAND });
      sec.cols.forEach((c, i) => {
        const label = fit(bold, c.header, 7.5, widths[i]! - 8);
        const x = isNumeric(c.kind) ? xs[i]! + widths[i]! - 4 - bold.widthOfTextAtSize(label, 7.5) : xs[i]! + 4;
        text(label, x, y - ROW + 8, 7.5, bold, MUTED);
      });
      y -= ROW + 2;
    };
    ensure(60);
    text(sec.title, M, y - 10, 11, bold);
    y -= 18;
    if (sec.note) {
      for (const line of wrap(font, sec.note, 8, W)) { text(line, M, y - 8, 8, font, MUTED); y -= 11; }
      y -= 6;
    }
    header();
    if (sec.rows.length === 0) { text("No data.", M + 4, y - 10, 9, font, MUTED); y -= ROW; }
    for (const row of sec.rows) {
      if (ensure(ROW)) header();
      sec.cols.forEach((c, i) => {
        const v = fit(font, displayCell(c.kind, c.value(row as never)), 8.5, widths[i]! - 8);
        const x = isNumeric(c.kind) ? xs[i]! + widths[i]! - 4 - font.widthOfTextAtSize(v, 8.5) : xs[i]! + 4;
        text(v, x, y - 10, 8.5);
      });
      y -= ROW;
      page.drawLine({ start: { x: M, y: y + 3 }, end: { x: PAGE[0] - M, y: y + 3 }, thickness: 0.4, color: RULE });
    }
    y -= 14;
  }
  const pages = pdf.getPages();
  const foot = `Generated ${formatDateTime(new Date())} by ${meta.generatedBy}`;
  pages.forEach((p, i) => {
    p.drawText(safe(foot), { x: M, y: M - 14, size: 7.5, font, color: MUTED });
    const pn = `Page ${i + 1} of ${pages.length}`;
    p.drawText(pn, { x: PAGE[0] - M - font.widthOfTextAtSize(pn, 7.5), y: M - 14, size: 7.5, font, color: MUTED });
  });
  return pdf.save();
}
