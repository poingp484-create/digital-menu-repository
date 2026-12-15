// Report exporters: CSV, Excel (.xlsx, Office Open XML) and PDF. No third-party libraries.
import zlib from 'node:zlib';

export type Cell = string | number | null;

export interface Column {
  key: string;
  label: string;
  type?: 'text' | 'money' | 'number' | 'qty' | 'date' | 'datetime' | 'percent';
}

export interface Report {
  title: string;
  subtitle: string;
  columns: Column[];
  rows: Record<string, Cell>[];
  summary: { label: string; value: Cell; type?: Column['type'] }[];
}

/** Converts a raw cell to its display/export value. Money is paise → rupees. */
export function exportValue(v: Cell, type: Column['type']): string | number {
  if (v === null || v === undefined) return '';
  if (type === 'money' && typeof v === 'number') return v / 100;
  if (type === 'qty' && typeof v === 'number') return v / 1000;
  if (type === 'percent' && typeof v === 'number') return Math.round(v * 100) / 100;
  return v;
}

function displayValue(v: Cell, type: Column['type']): string {
  const x = exportValue(v, type);
  if (typeof x === 'number' && type === 'money') return x.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (typeof x === 'number' && type === 'percent') return x.toFixed(2) + '%';
  if (type === 'datetime' && typeof x === 'string' && x) {
    const d = new Date(x);
    if (!Number.isNaN(d.getTime())) return d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
  }
  return String(x);
}

// ---------------------------------------------------------------- CSV

function csvEscape(s: string | number): string {
  let str = String(s);
  // Prevent spreadsheet formula injection from user-entered text.
  if (typeof s === 'string' && /^[=+\-@\t\r]/.test(str)) str = "'" + str;
  return /[",\n\r]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

export function toCsv(r: Report): Buffer {
  const lines = [r.columns.map((c) => csvEscape(c.label + (c.type === 'money' ? ' (Rs)' : ''))).join(',')];
  for (const row of r.rows) lines.push(r.columns.map((c) => csvEscape(exportValue(row[c.key], c.type))).join(','));
  if (r.summary.length) {
    lines.push('');
    for (const s of r.summary) lines.push(`${csvEscape(s.label)},${csvEscape(exportValue(s.value, s.type))}`);
  }
  return Buffer.from('﻿' + lines.join('\r\n') + '\r\n', 'utf8');
}

// ---------------------------------------------------------------- ZIP (for xlsx)

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function zip(files: { name: string; data: Buffer }[]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const compressed = zlib.deflateRawSync(f.data);
    const crc = crc32(f.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(f.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    parts.push(local, name, compressed);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(0x0800, 8);
    cen.writeUInt16LE(8, 10);
    cen.writeUInt16LE(0, 12);
    cen.writeUInt16LE(0x21, 14);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(compressed.length, 20);
    cen.writeUInt32LE(f.data.length, 24);
    cen.writeUInt16LE(name.length, 28);
    cen.writeUInt32LE(offset, 42);
    central.push(cen, name);
    offset += 30 + name.length + compressed.length;
  }
  const cenBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cenBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cenBuf, end]);
}

// ---------------------------------------------------------------- XLSX

function xmlEsc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
}

function colName(i: number): string {
  let s = '';
  i++;
  while (i > 0) {
    const m = (i - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    i = Math.floor((i - 1) / 26);
  }
  return s;
}

export function toXlsx(r: Report): Buffer {
  // styles: 0 default, 1 bold header, 2 money (#,##0.00), 3 bold title
  const cellXml = (ref: string, v: string | number, style: number) =>
    typeof v === 'number'
      ? `<c r="${ref}" s="${style}"><v>${v}</v></c>`
      : `<c r="${ref}" t="inlineStr" s="${style}"><is><t xml:space="preserve">${xmlEsc(v)}</t></is></c>`;
  const rows: string[] = [];
  let rn = 1;
  rows.push(`<row r="${rn}">${cellXml('A' + rn, r.title, 3)}</row>`);
  rn++;
  rows.push(`<row r="${rn}">${cellXml('A' + rn, r.subtitle, 0)}</row>`);
  rn += 2;
  rows.push(`<row r="${rn}">${r.columns.map((c, i) => cellXml(colName(i) + rn, c.label + (c.type === 'money' ? ' (Rs)' : ''), 1)).join('')}</row>`);
  for (const row of r.rows) {
    rn++;
    rows.push(`<row r="${rn}">${r.columns.map((c, i) => {
      const v = exportValue(row[c.key], c.type);
      return cellXml(colName(i) + rn, v, typeof v === 'number' && c.type === 'money' ? 2 : 0);
    }).join('')}</row>`);
  }
  if (r.summary.length) {
    rn++;
    for (const s of r.summary) {
      rn++;
      const v = exportValue(s.value, s.type);
      rows.push(`<row r="${rn}">${cellXml('A' + rn, s.label, 1)}${cellXml('B' + rn, v, typeof v === 'number' && s.type === 'money' ? 2 : 0)}</row>`);
    }
  }
  const cols = r.columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.min(45, Math.max(12, c.label.length + 4))}" customWidth="1"/>`).join('');
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols>${cols}</cols><sheetData>${rows.join('')}</sheetData></worksheet>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00"/></numFmts>
<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font></fonts>
<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>
</styleSheet>`;
  const sheetName = xmlEsc(r.title.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31));
  const files = [
    { name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>` },
    { name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${sheetName || 'Report'}" sheetId="1" r:id="rId1"/></sheets></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
    { name: 'xl/styles.xml', data: styles },
    { name: 'xl/worksheets/sheet1.xml', data: sheet },
  ];
  return zip(files.map((f) => ({ name: f.name, data: Buffer.from(f.data, 'utf8') })));
}

// ---------------------------------------------------------------- PDF

/** Text-only PDF with a table, using the built-in Helvetica fonts (A4 landscape when wide). */
export function toPdf(r: Report, shopName: string): Buffer {
  const landscape = r.columns.length > 6;
  const W = landscape ? 842 : 595;
  const H = landscape ? 595 : 842;
  const M = 36;
  const fontSize = r.columns.length > 9 ? 7 : 8.5;
  const rowH = fontSize + 5;
  const usable = W - 2 * M;
  const weights = r.columns.map((c) => (c.type === 'money' || c.type === 'number' || c.type === 'qty' || c.type === 'percent' ? 1 : c.type === 'datetime' ? 1.5 : 1.8));
  const totalW = weights.reduce((a, b) => a + b, 0);
  const widths = weights.map((w) => (w / totalW) * usable);
  const charW = fontSize * 0.5;
  const pdfText = (s: string) => s.replace(/₹/g, 'Rs.').normalize('NFKD').replace(/[^\x20-\x7E]/g, '').replace(/([\\()])/g, '\\$1');
  const fit = (s: string, w: number) => {
    const max = Math.max(1, Math.floor((w - 4) / charW));
    return s.length > max ? s.slice(0, max - 1) + '~' : s;
  };
  const pages: string[] = [];
  let ops: string[] = [];
  let y = H - M;
  const text = (x: number, yy: number, s: string, bold = false, size = fontSize, alignRight = false, width = 0) => {
    const str = pdfText(s);
    const xx = alignRight ? x + width - 2 - str.length * size * 0.5 : x + 2;
    ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${xx.toFixed(2)} ${yy.toFixed(2)} Td (${str}) Tj ET`);
  };
  const header = () => {
    text(M, y - 14, r.title, true, 15);
    text(M, y - 30, `${shopName}  |  ${r.subtitle}`, false, 9);
    y -= 46;
    ops.push(`0.12 0.18 0.30 rg ${M} ${(y - rowH + 3).toFixed(2)} ${usable} ${rowH} re f 1 1 1 rg`);
    let x = M;
    r.columns.forEach((c, i) => {
      text(x, y - rowH + 7, fit(c.label, widths[i]), true, fontSize, false);
      x += widths[i];
    });
    ops.push('0 0 0 rg');
    y -= rowH;
  };
  const newPage = () => {
    if (ops.length) pages.push(ops.join('\n'));
    ops = [];
    y = H - M;
    header();
  };
  newPage();
  r.rows.forEach((row, idx) => {
    if (y - rowH < M + 20) newPage();
    if (idx % 2 === 1) ops.push(`0.95 0.96 0.97 rg ${M} ${(y - rowH + 3).toFixed(2)} ${usable} ${rowH} re f 0 0 0 rg`);
    let x = M;
    r.columns.forEach((c, i) => {
      const right = c.type === 'money' || c.type === 'number' || c.type === 'qty' || c.type === 'percent';
      text(x, y - rowH + 7, fit(displayValue(row[c.key], c.type), widths[i]), false, fontSize, right, widths[i]);
      x += widths[i];
    });
    y -= rowH;
  });
  if (r.rows.length === 0) {
    text(M, y - rowH, 'No records for this period.');
    y -= rowH * 2;
  }
  if (r.summary.length) {
    y -= 8;
    for (const s of r.summary) {
      if (y - rowH < M + 20) newPage();
      text(M, y - rowH + 7, s.label, true);
      text(M + 220, y - rowH + 7, displayValue(s.value, s.type));
      y -= rowH;
    }
  }
  pages.push(ops.join('\n'));

  // Assemble PDF objects.
  const objs: string[] = [];
  const add = (s: string) => { objs.push(s); return objs.length; };
  const catalogId = add('');
  const pagesId = add('');
  const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const pageIds: number[] = [];
  const generated = new Date().toLocaleString('en-IN');
  pages.forEach((content, i) => {
    const footer = `BT /F1 7 Tf ${M} 18 Td (${pdfText(`Generated ${generated} by ShopPOS  -  Page ${i + 1} of ${pages.length}`)}) Tj ET`;
    const stream = content + '\n' + footer;
    const cid = add(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`);
    pageIds.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${cid} 0 R >>`));
  });
  objs[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objs[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;
  let out = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

export function toPrintableHtml(r: Report, shopName: string): string {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
  const num = (t?: Column['type']) => t === 'money' || t === 'number' || t === 'qty' || t === 'percent';
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(r.title)}</title><style>
body{font-family:Segoe UI,Arial,sans-serif;color:#111;margin:24px;font-size:12px}
h1{font-size:18px;margin:0}p{color:#555;margin:4px 0 16px}
table{border-collapse:collapse;width:100%}th{background:#1f2e4d;color:#fff;text-align:left;padding:6px}
td{padding:5px 6px;border-bottom:1px solid #e3e6ea}td.n,th.n{text-align:right}
.sum{margin-top:16px}.sum div{display:flex;gap:24px}.sum b{min-width:220px}
@media print{body{margin:0}}
</style></head><body><h1>${esc(r.title)}</h1><p>${esc(shopName)} · ${esc(r.subtitle)}</p>
<table><thead><tr>${r.columns.map((c) => `<th class="${num(c.type) ? 'n' : ''}">${esc(c.label)}</th>`).join('')}</tr></thead><tbody>
${r.rows.map((row) => `<tr>${r.columns.map((c) => `<td class="${num(c.type) ? 'n' : ''}">${esc(displayValue(row[c.key], c.type))}</td>`).join('')}</tr>`).join('')}
</tbody></table>${r.rows.length === 0 ? '<p>No records for this period.</p>' : ''}
<div class="sum">${r.summary.map((s) => `<div><b>${esc(s.label)}</b><span>${esc(displayValue(s.value, s.type))}</span></div>`).join('')}</div>
<script>window.onload=()=>{window.print()}</script></body></html>`;
}
