import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";
import { errorResponse } from "@/lib/api";
import { renderInvoicePdf } from "@/lib/invoice-pdf";
import type { SaleDoc } from "@/lib/invoice";

/** Invoice as PDF. Access is decided by sale_document() (same rule as viewing the sale). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: { code: "NOT_FOUND", message: "Not found." } }, { status: 404 });
  const supabase = await supabaseServer();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: { code: "NOT_AUTHENTICATED", message: "Sign in again." } }, { status: 401 });
  const [{ data, error }, { data: methods }] = await Promise.all([
    supabase.rpc("sale_document", { p_sale_id: id }),
    supabase.from("payment_methods").select("code, name"),
  ]);
  if (error) return errorResponse(error);
  if (!data) return NextResponse.json({ error: { code: "NOT_FOUND", message: "Not found." } }, { status: 404 });
  const doc = data as unknown as SaleDoc;
  const bytes = await renderInvoicePdf(doc, (c) => methods?.find((m) => m.code === c)?.name ?? c);
  return new NextResponse(Buffer.from(bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${doc.sale.invoice_number.replace(/[^A-Za-z0-9_-]/g, "_")}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}
