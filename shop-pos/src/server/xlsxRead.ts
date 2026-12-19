// Reads the worksheets of an Excel .xlsx file into rows of text cells.
// An .xlsx file is a ZIP archive of XML files; only Node's built-in zlib is used.
import zlib from 'node:zlib';
import { ApiError } from './http';

const MAX_UNZIPPED = 60 * 1024 * 1024;

function unzip(buf: Buffer): Map<string, Buffer> {
  // End of central directory record: search backwards (it may be followed by a comment).
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new ApiError(400, 'This is not an Excel (.xlsx) file. In Excel use File → Save As → Excel Workbook, or save as CSV.');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files = new Map<string, Buffer>();
  let total = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new ApiError(400, 'The Excel file is damaged');
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;
    if (!/^(xl\/(workbook\.xml|sharedStrings\.xml|worksheets\/[^/]+\.xml|_rels\/workbook\.xml\.rels))$/.test(name)) continue;
    if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50) throw new ApiError(400, 'The Excel file is damaged');
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + csize);
    let out: Buffer;
    if (method === 0) out = Buffer.from(data);
    else if (method === 8) {
      try { out = zlib.inflateRawSync(data, { maxOutputLength: MAX_UNZIPPED }); } catch { throw new ApiError(400, 'The Excel file is damaged or too large'); }
    } else throw new ApiError(400, 'This Excel file uses an unsupported compression. Save it again in Excel, or save as CSV.');
    total += out.length;
    if (total > MAX_UNZIPPED) throw new ApiError(400, 'The Excel file is too large');
    files.set(name, out);
  }
  return files;
}

function xmlText(s: string): string {
  return s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (_, e: string) => {
    const l = e.toLowerCase();
    if (l === 'lt') return '<';
    if (l === 'gt') return '>';
    if (l === 'amp') return '&';
    if (l === 'quot') return '"';
    if (l === 'apos') return "'";
    const code = l.startsWith('#x') ? parseInt(l.slice(2), 16) : parseInt(l.slice(1), 10);
    return Number.isFinite(code) ? String.fromCodePoint(code) : '';
  });
}

/** Text of all <t> elements inside an XML fragment (handles rich-text runs). */
function texts(fragment: string): string {
  let out = '';
  for (const m of fragment.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) out += xmlText(m[1]);
  return out;
}

function colIndex(ref: string): number {
  const letters = /^[A-Z]+/.exec(ref)?.[0] ?? 'A';
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** Numbers as Excel shows them in a cell: 52.5 stays 52.5, floating noise like 52.50000000001 is removed. */
function numText(v: string): string {
  const n = Number(v);
  if (!Number.isFinite(n)) return v;
  return String(Math.round(n * 1000) / 1000);
}

/** First worksheet only. */
export function readXlsx(buf: Buffer, maxRows = 20_000): string[][] {
  return readXlsxSheets(buf, maxRows)[0].rows;
}

/** Every worksheet (in the order shown in Excel), with its name, e.g. a product list split over "Page 1", "Page 2"… */
export function readXlsxSheets(buf: Buffer, maxRows = 20_000): { name: string; rows: string[][] }[] {
  const files = unzip(buf);
  const wb = files.get('xl/workbook.xml')?.toString('utf8') ?? '';
  const rels = files.get('xl/_rels/workbook.xml.rels')?.toString('utf8') ?? '';
  const shared: string[] = [];
  const ss = files.get('xl/sharedStrings.xml')?.toString('utf8');
  if (ss) for (const m of ss.matchAll(/<si>([\s\S]*?)<\/si>/g)) shared.push(texts(m[1]));
  const paths: { name: string; path: string }[] = [];
  for (const m of wb.matchAll(/<sheet\b([^>]*)\/?>/g)) {
    const name = xmlText(/\bname="([^"]*)"/.exec(m[1])?.[1] ?? '');
    const rid = /\br:id="([^"]+)"/.exec(m[1])?.[1];
    const rel = rid ? new RegExp(`<Relationship\\b[^>]*\\bId="${rid.replace(/[^\w]/g, '')}"[^>]*>`).exec(rels)?.[0] : undefined;
    const target = rel ? /\bTarget="([^"]+)"/.exec(rel)?.[1] : undefined;
    if (target) paths.push({ name, path: target.startsWith('/') ? target.slice(1) : 'xl/' + target.replace(/^\.\//, '') });
  }
  if (!paths.length) {
    for (const n of [...files.keys()].filter((n) => n.startsWith('xl/worksheets/')).sort()) paths.push({ name: n.replace(/^.*\/|\.xml$/g, ''), path: n });
  }
  const out = paths.filter((p) => files.has(p.path)).map((p) => ({ name: p.name, rows: readSheetRows(files.get(p.path)!.toString('utf8'), shared, maxRows) }));
  if (!out.length) throw new ApiError(400, 'No worksheet found in the Excel file');
  return out;
}

function readSheetRows(sheet: string, shared: string[], maxRows: number): string[][] {
  const rows: string[][] = [];
  for (const rm of sheet.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
    const rnum = Number(/\br="(\d+)"/.exec(rm[1])?.[1] ?? rows.length + 1);
    if (rnum > maxRows + 1) throw new ApiError(400, `The sheet has more than ${maxRows} rows`);
    const row: string[] = [];
    for (const cm of rm[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1];
      const inner = cm[2] ?? '';
      const ref = /\br="([A-Z]+\d+)"/.exec(attrs)?.[1];
      const idx = ref ? colIndex(ref) : row.length;
      if (idx > 200) continue;
      const type = /\bt="(\w+)"/.exec(attrs)?.[1] ?? 'n';
      const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
      let value = '';
      if (type === 's') value = shared[Number(v)] ?? '';
      else if (type === 'inlineStr') value = texts(inner);
      else if (type === 'str') value = xmlText(v ?? '');
      else if (type === 'b') value = v === '1' ? 'TRUE' : 'FALSE';
      else if (v !== undefined) value = numText(v);
      while (row.length < idx) row.push('');
      row[idx] = value;
    }
    while (rows.length < rnum - 1) rows.push([]);
    rows.push(row);
  }
  return rows;
}
