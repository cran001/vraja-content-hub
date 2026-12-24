/**
 * FIX-013 — CORS policy for browser-based consumers of the public API.
 *
 * The Hub's primary consumer is the native Android app (no CORS applies) and the
 * same-origin dashboard. Cross-origin browser access is OFF BY DEFAULT.
 *
 * To allow a specific web property, set CORS_ORIGINS to a comma-separated list of
 * exact origins, e.g. `https://devotional.example.com`. Use `*` only for the public,
 * credential-less v1 data routes and never for `/api/admin/*` (Bearer tokens, no
 * credentials, must stay same-origin).
 *
 * This module is read at module load. It is intentionally side-effect free and
 * testable: pass the origin you received on the request and get back either the
 * response headers to attach, or null when no cross-origin access is permitted.
 */

const RAW = (process.env.CORS_ORIGINS ?? '')
  .split(',')
  .map(origin => origin.trim())
  .filter(origin => origin.length > 0);

const ALLOW_ANY = RAW.includes('*');
const ALLOWED = new Set(RAW.filter(origin => origin !== '*'));
const MAX_AGE_SECONDS = 86_400;

export function isCorsEnabled(): boolean {
  return ALLOW_ANY || ALLOWED.size > 0;
}

/** The exact `Access-Control-Allow-Origin` value for a request origin, or null to deny. */
export function corsAllowOrigin(origin: string | null): string | null {
  if (!origin) return null;
  if (ALLOW_ANY) return '*';
  if (ALLOWED.has(origin)) return origin;
  return null;
}

/**
 * Response headers to attach when the origin is allowed, or null when it is not.
 * `Vary: Origin` keeps a shared CDN from serving one origin's allow header to another.
 */
export function corsHeadersFor(origin: string | null): Record<string, string> | null {
  const allowOrigin = corsAllowOrigin(origin);
  if (!allowOrigin) return null;
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': '*',
    'Access-Control-Max-Age': String(MAX_AGE_SECONDS),
    Vary: 'Origin',
  };
}
