import "server-only";
import { NextResponse } from "next/server";
import { toApiError } from "@pos-suite/shared";

/** JSON error response from a Supabase/PostgREST error, with an HTTP status that fits the code. */
export function errorResponse(err: { message?: string; details?: string | null; code?: string } | null | undefined) {
  const e = toApiError(err);
  const status =
    e.code === "NOT_AUTHENTICATED" ? 401 :
    e.code === "PERMISSION_DENIED" || e.code === "OWNER_ONLY" || e.code === "SELF_APPROVAL_FORBIDDEN" ? 403 :
    e.code === "NOT_FOUND" ? 404 :
    e.code === "UNKNOWN" ? 500 : 409;
  return NextResponse.json({ error: e }, { status });
}

export function badRequest(message: string, details?: unknown) {
  return NextResponse.json({ error: { code: "BAD_REQUEST", message, details } }, { status: 400 });
}

export function clientIp(req: Request): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "unknown";
}
