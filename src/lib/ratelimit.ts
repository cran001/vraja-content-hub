interface RateLimitResult {
  success: boolean;
  limit: number;
  remaining: number;
  reset: number; // epoch ms
}

interface BucketEntry {
  count: number;
  resetAt: number;
}

const memoryBuckets = new Map<string, BucketEntry>();
let lastPruneAt = Date.now();
const PRUNE_INTERVAL_MS = 60_000;

function pruneExpired(now: number) {
  if (now - lastPruneAt < PRUNE_INTERVAL_MS) return;
  lastPruneAt = now;
  for (const [key, entry] of memoryBuckets.entries()) {
    if (now >= entry.resetAt) memoryBuckets.delete(key);
  }
}

export function getClientIP(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  const realIp = request.headers.get('x-real-ip');

  // Only trust x-forwarded-for when the immediate peer is a known CDN/proxy.
  // In that case the header is set/overwritten by the proxy and the client cannot forge it.
  // When the peer is the client directly, the header is client-supplied and must be ignored.
  const isTrustedProxy =
    request.headers.get('cf-connecting-ip') !== null ||
    request.headers.get('cf-pseudo-ipv4') !== null ||
    process.env.TRUSTED_PROXY_IPS?.split(',').map((s) => s.trim()).filter(Boolean).some(
      (ip) => request.headers.get('x-forwarded-host')?.includes(ip) ?? false
    );

  if (isTrustedProxy && forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  if (realIp) return realIp.trim();
  return 'unknown';
}

async function checkUpstashRateLimit(
  bucket: string,
  key: string,
  limit: number,
  windowMs: number,
): Promise<RateLimitResult | null> {
  const baseUrl = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (!baseUrl || !token) return null;

  const windowSec = Math.max(1, Math.ceil(windowMs / 1000));
  const windowSlot = Math.floor(Date.now() / windowMs);
  const redisKey = `ratelimit:${bucket}:${key}:${windowSlot}`;

  try {
    const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/pipeline`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify([
        ['INCR', redisKey],
        ['EXPIRE', redisKey, String(windowSec), 'NX'],
      ]),
      signal: AbortSignal.timeout(2_000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Array<{ result?: number }>;
    const count = Number(data?.[0]?.result ?? 1);
    const reset = (windowSlot + 1) * windowMs;
    return {
      success: count <= limit,
      limit,
      remaining: Math.max(0, limit - count),
      reset,
    };
  } catch {
    return null;
  }
}

/**
 * Sliding/fixed-window rate limiter.
 * Uses Upstash Redis REST API when UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN
 * are configured; in production this is mandatory — a missing or failing Redis instance
 * logs a warning and fails open so legitimate users are not locked out. In non-production
 * environments the in-memory per-instance fallback is used.
 */
export async function checkRateLimit(
  bucket: string,
  key: string,
  limit: number,
  windowMs: number,
): Promise<RateLimitResult> {
  if (process.env.NODE_ENV === 'test' && process.env.ENABLE_TEST_RATE_LIMIT !== '1') {
    return { success: true, limit, remaining: limit, reset: Date.now() + windowMs };
  }

  const upstash = await checkUpstashRateLimit(bucket, key, limit, windowMs);
  if (upstash) return upstash;

  // In production, Upstash is the only enforcement mechanism. An in-memory fallback
  // is per-instance and does not coordinate across Vercel serverless functions.
  if (process.env.NODE_ENV === 'production') {
    console.warn(
      JSON.stringify({
        level: 'warn',
        event: 'rate_limit_upstash_unavailable',
        bucket,
        key,
        at: new Date().toISOString(),
      }),
    );
    return { success: true, limit, remaining: limit, reset: Date.now() + windowMs };
  }

  const now = Date.now();
  pruneExpired(now);
  const compositeKey = `${bucket}:${key}`;
  const current = memoryBuckets.get(compositeKey);

  if (!current || now >= current.resetAt) {
    const resetAt = now + windowMs;
    memoryBuckets.set(compositeKey, { count: 1, resetAt });
    return { success: true, limit, remaining: Math.max(0, limit - 1), reset: resetAt };
  }

  current.count += 1;
  return {
    success: current.count <= limit,
    limit,
    remaining: Math.max(0, limit - current.count),
    reset: current.resetAt,
  };
}

export function rateLimitHeaders(result: RateLimitResult): Record<string, string> {
  return {
    'X-RateLimit-Limit': String(result.limit),
    'X-RateLimit-Remaining': String(result.remaining),
    'X-RateLimit-Reset': String(result.reset),
    'Retry-After': String(Math.max(1, Math.ceil((result.reset - Date.now()) / 1000))),
  };
}
