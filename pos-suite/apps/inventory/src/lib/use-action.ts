"use client";
import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { toApiError, type ApiErrorShape } from "@pos-suite/shared";

type Result<T> = { ok: true; data: T } | { ok: false; error: ApiErrorShape };

/**
 * Runs a Supabase call from a client component: shows a readable error toast,
 * a success toast, and refreshes the server-rendered page on success.
 */
export function useAction() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const run = useCallback(async <T,>(
    fn: () => PromiseLike<{ data: T | null; error: { message?: string; details?: string | null; code?: string } | null }>,
    opts: { success?: string; refresh?: boolean; quietCodes?: string[] } = {},
  ): Promise<Result<T>> => {
    setPending(true);
    try {
      const { data, error } = await fn();
      if (error) {
        const e = toApiError(error);
        if (!opts.quietCodes?.includes(e.code)) toast.error(e.message);
        return { ok: false, error: e };
      }
      if (opts.success) toast.success(opts.success);
      if (opts.refresh !== false) router.refresh();
      return { ok: true, data: data as T };
    } catch {
      toast.error("Could not reach the server. Check the connection and try again.");
      return { ok: false, error: { code: "NETWORK", message: "Network error" } };
    } finally {
      setPending(false);
    }
  }, [router]);
  return { run, pending };
}
