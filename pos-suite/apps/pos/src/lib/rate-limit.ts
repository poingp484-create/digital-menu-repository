import "server-only";

/**
 * Sliding-window rate limiter kept in server memory. On a serverless host each
 * instance has its own window, so limits are per instance (documented in
 * docs/SECURITY.md). Supabase Auth applies its own login rate limits as well.
 */
const buckets = new Map<string, number[]>();

export function rateLimit(key: string, limit: number, windowMs: number): { ok: boolean; retryAfterMs: number } {
  const now = Date.now();
  const hits = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (hits.length >= limit) {
    buckets.set(key, hits);
    return { ok: false, retryAfterMs: windowMs - (now - hits[0]!) };
  }
  hits.push(now);
  buckets.set(key, hits);
  if (buckets.size > 10_000) {
    for (const [k, v] of buckets) if (v.every((t) => now - t >= windowMs)) buckets.delete(k);
  }
  return { ok: true, retryAfterMs: 0 };
}

/** Forget a key's attempts (e.g. after a successful login, so only failures count). */
export function resetRateLimit(key: string) {
  buckets.delete(key);
}
