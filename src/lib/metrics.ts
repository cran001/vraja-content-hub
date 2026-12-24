/**
 * FIX-017 — lightweight, dependency-free process metrics for the health endpoint.
 *
 * These are per-instance (per-server) counts. On a multi-instance host each instance
 * reports its own slice; a global SLO is computed by the alerting layer, not here.
 * Counts are intentionally never persisted or exported to any third party.
 */

export interface HubMetrics {
  requests: number;
  errors: number; // 5xx responses
  rateLimited: number; // 429 responses
  dbCheckedAt: string | null; // ISO timestamp of the last successful health DB check
}

const metrics: HubMetrics = { requests: 0, errors: 0, rateLimited: 0, dbCheckedAt: null };

export const SLOW_REQUEST_MS = 2000;

export function observeRequest(status: number): void {
  metrics.requests += 1;
  if (status >= 500) metrics.errors += 1;
  if (status === 429) metrics.rateLimited += 1;
}

/** Record response status and emit a structured JSON warning when latency meets/exceeds thresholdMs. */
export function observeRouteTiming(
  route: string,
  status: number,
  durationMs: number,
  thresholdMs = SLOW_REQUEST_MS,
): void {
  observeRequest(status);
  if (durationMs >= thresholdMs) {
    console.warn(
      JSON.stringify({
        level: 'warn',
        event: 'slow_request',
        route,
        status,
        ms: Math.round(durationMs),
        thresholdMs,
        at: new Date().toISOString(),
      }),
    );
  }
}

/** Measure a Next.js route handler, record status metrics, and log slow requests. */
export async function withRouteMetrics<T extends Response>(
  route: string,
  handler: () => Promise<T>,
  thresholdMs = SLOW_REQUEST_MS,
): Promise<T> {
  const started = Date.now();
  let status = 500;
  try {
    const res = await handler();
    status = res.status;
    return res;
  } finally {
    observeRouteTiming(route, status, Date.now() - started, thresholdMs);
  }
}

/** Call after a successful database health check. */
export function observeDbOk(): void {
  metrics.dbCheckedAt = new Date().toISOString();
}

export function errorRate(): number {
  return metrics.requests ? metrics.errors / metrics.requests : 0;
}

/** Reset bookkeeping so tests start clean; not intended for runtime use. */
export function resetMetrics(): void {
  metrics.requests = 0;
  metrics.errors = 0;
  metrics.rateLimited = 0;
  metrics.dbCheckedAt = null;
}

export function getMetrics(): HubMetrics {
  return { ...metrics, requests: metrics.requests, errors: metrics.errors, rateLimited: metrics.rateLimited, dbCheckedAt: metrics.dbCheckedAt };
}
