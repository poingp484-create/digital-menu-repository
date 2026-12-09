import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";
import { rateLimit } from "@/lib/rate-limit";
import { badRequest, errorResponse } from "@/lib/api";
import { salePayloadSchema } from "@/lib/schemas";

/** Creates a bill. Idempotent: resubmitting the same client_txn_id returns the same sale. */
export async function POST(req: Request) {
  const supabase = await supabaseServer();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: { code: "NOT_AUTHENTICATED", message: "Sign in again." } }, { status: 401 });

  const limit = rateLimit(`sale:${auth.user.id}`, 240, 60_000);
  if (!limit.ok) return NextResponse.json({ error: { code: "RATE_LIMITED", message: "Too many requests." } }, { status: 429 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return badRequest("Invalid JSON");
  }
  const parsed = salePayloadSchema.safeParse(body);
  if (!parsed.success) return badRequest("Invalid sale", parsed.error.issues.slice(0, 5));

  const { data, error } = await supabase.rpc("pos_create_sale", { p_payload: parsed.data as never });
  if (error) return errorResponse(error);
  return NextResponse.json(data, { status: (data as { replayed: boolean }).replayed ? 200 : 201 });
}
