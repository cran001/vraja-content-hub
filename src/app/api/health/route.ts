import { NextResponse } from 'next/server';
import { getPoolStats, pool } from '@/lib/db';
import { getMetrics, observeDbOk, observeRouteTiming } from '@/lib/metrics';
import { capabilities, CAPABILITIES } from '@/lib/readiness';

/**
 * GET /api/health — lightweight liveness + DB connectivity probe.
 *
 * 200: process is up and (when `?deep=1`) the database is reachable.
 * 503: the database connectivity check failed.
 *
 * `?deep=1` runs the schema-readiness probe (same check the admin readiness route uses);
 * a bare /api/health is fast enough to poll on a short interval.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const deep = url.searchParams.get('deep') === '1';
  const started = Date.now();

  let dbOk: boolean;
  try {
    await pool.query('SELECT 1');
    dbOk = true;
    observeDbOk();
  } catch {
    dbOk = false;
  }

  let readiness: Awaited<ReturnType<typeof capabilities>> | null = null;
  if (deep) {
    try { readiness = await capabilities(); }
    catch { readiness = null; }
  }

  const status = dbOk ? 200 : 503;
  const ms = Date.now() - started;
  observeRouteTiming('/api/health', status, ms);
  const metrics = getMetrics();

  return NextResponse.json(
    {
      status: dbOk ? 'ok' : 'degraded',
      db: dbOk ? 'connected' : 'unavailable',
      dbPool: getPoolStats(),
      process: {
        uptimeSec: Math.round(process.uptime()),
        node: process.version,
        now: new Date().toISOString(),
      },
      ...(deep ? {
        schema: readiness?.schemaReady ? 'ready' : 'incomplete',
        capabilities: readiness?.schemaReady ? CAPABILITIES : [],
        apiVersion: readiness?.apiVersion ?? 'unknown',
        revision: readiness?.revision ?? 'unknown',
        panchangService: readiness?.panchangService ?? { configured: false },
      } : {}),
      metrics: {
        requests: metrics.requests,
        errors: metrics.errors,
        rateLimited: metrics.rateLimited,
        errorRate: Number(metrics.errors ? (metrics.errors / metrics.requests).toFixed(4) : 0),
        dbLastCheckedAt: metrics.dbCheckedAt,
      },
      ms,
    },
    { status, headers: { 'Cache-Control': 'no-store' } },
  );
}
