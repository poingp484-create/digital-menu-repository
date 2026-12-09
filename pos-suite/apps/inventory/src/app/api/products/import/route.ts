import { NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { getSession } from "@/lib/session";
import { MAX_IMPORT_ROWS, parseCsv, rowsToImport, TEMPLATE_CSV } from "@/lib/import-parse";
import { fileResponse } from "@/lib/export";

const MAX_BYTES = 2 * 1024 * 1024;

/** GET: the CSV template. */
export async function GET() {
  const s = await getSession();
  if (!s) return NextResponse.json({ error: { code: "NOT_AUTHENTICATED", message: "Sign in again." } }, { status: 401 });
  return fileResponse(TEMPLATE_CSV, "product-import-template.csv", "csv");
}

/**
 * POST a CSV or Excel file; returns the rows it contains. Nothing is saved here:
 * the browser then asks the database to validate (and later commit) them.
 */
export async function POST(req: Request) {
  const s = await getSession();
  if (!s) return NextResponse.json({ error: { code: "NOT_AUTHENTICATED", message: "Sign in again." } }, { status: 401 });
  if (!s.perms.has("products.manage")) return NextResponse.json({ error: { code: "PERMISSION_DENIED", message: "You do not have permission to import products." } }, { status: 403 });
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: { code: "BAD_REQUEST", message: "Choose a CSV or Excel file." } }, { status: 400 });
  if (file.size > MAX_BYTES) return NextResponse.json({ error: { code: "BAD_REQUEST", message: "The file is larger than 2 MB." } }, { status: 400 });

  let table: string[][];
  const name = file.name.toLowerCase();
  try {
    if (name.endsWith(".xlsx")) {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(await file.arrayBuffer());
      const ws = wb.worksheets[0];
      if (!ws) throw new Error("empty");
      table = [];
      ws.eachRow({ includeEmpty: false }, (row) => {
        const cells: string[] = [];
        for (let i = 1; i <= Math.min(row.cellCount, 40); i++) {
          const v = row.getCell(i).value;
          cells.push(v === null || v === undefined ? "" : typeof v === "object" && "text" in v ? String(v.text)
            : typeof v === "object" && "result" in v ? String(v.result ?? "") : v instanceof Date ? v.toISOString().slice(0, 10) : String(v));
        }
        table.push(cells);
      });
    } else if (name.endsWith(".csv") || file.type === "text/csv") {
      table = parseCsv(await file.text());
    } else {
      return NextResponse.json({ error: { code: "BAD_REQUEST", message: "Use a .csv or .xlsx file." } }, { status: 400 });
    }
  } catch {
    return NextResponse.json({ error: { code: "BAD_REQUEST", message: "The file could not be read. Save it as CSV or .xlsx and try again." } }, { status: 400 });
  }
  const parsed = rowsToImport(table);
  if (parsed.missing.length) {
    return NextResponse.json({ error: { code: "BAD_REQUEST", message: `Missing column(s): ${parsed.missing.join(", ")}. Download the template for the expected headers.` } }, { status: 400 });
  }
  if (parsed.rows.length === 0) return NextResponse.json({ error: { code: "BAD_REQUEST", message: "The file has no product rows." } }, { status: 400 });
  if (parsed.rows.length > MAX_IMPORT_ROWS) {
    return NextResponse.json({ error: { code: "BAD_REQUEST", message: `At most ${MAX_IMPORT_ROWS} products per file; this file has ${parsed.rows.length}. Split it.` } }, { status: 400 });
  }
  return NextResponse.json({ rows: parsed.rows, unknown_columns: parsed.unknown });
}
