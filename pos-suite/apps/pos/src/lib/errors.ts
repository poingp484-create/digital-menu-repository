import { toApiError } from "@pos-suite/shared";

/** A person-readable message for a Supabase/PostgREST error (client or server). */
export function messageFor(err: { message?: string; details?: string | null; code?: string } | null | undefined): string {
  return toApiError(err).message;
}
