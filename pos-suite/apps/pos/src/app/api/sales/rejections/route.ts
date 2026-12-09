import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseServer } from "@/lib/supabase/server";
import { badRequest, errorResponse } from "@/lib/api";
import { salePayloadSchema } from "@/lib/schemas";

const schema = z.object({
  payload: salePayloadSchema,
  error: z.object({ code: z.string().max(60), message: z.string().max(500), details: z.unknown().optional() }),
});

/** Records an offline sale the server refused, so it is reviewed instead of lost. */
export async function POST(req: Request) {
  const supabase = await supabaseServer();
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest("Invalid rejection report");
  const detail = typeof parsed.data.error.details === "string" ? parsed.data.error.details : JSON.stringify(parsed.data.error.details ?? parsed.data.error.message);
  const { error } = await supabase.rpc("pos_record_offline_rejection", {
    p_payload: parsed.data.payload as never, p_error_code: parsed.data.error.code, p_error_detail: detail,
  });
  if (error && error.message !== "ALREADY_SYNCED") return errorResponse(error);
  return NextResponse.json({ ok: true });
}
