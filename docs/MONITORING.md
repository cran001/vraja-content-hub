# MONITORING & ALERTING (FIX-017)

Minimal, dependency-free observability. No third-party state is written; all counters are
per-instance in-memory. Wire real alerting to `/api/health`.

## 1. The health endpoint

`GET /api/health` — fast liveness + DB probe (200 = up & DB reachable, 503 = DB down).
`GET /api/health?deep=1` — also runs the schema-readiness probe and returns capabilities,
apiVersion, revision and Panchang-service status (same check the admin readiness route uses).

Response includes `dbPool` (`primary: { total, idle, waiting }`, `readReplica: { configured, ... }`)
and a `metrics` block: `requests`, `errors` (5xx), `rateLimited` (429),
`errorRate`, and `dbLastCheckedAt`. Use this to build a dashboard or feed an APM.

```bash
curl -s https://YOUR_HUB/api/health
curl -s "https://YOUR_HUB/api/health?deep=1"
```

## 2. Alerts you should configure (operator step)

| Condition | Source | Suggested threshold | Action |
|---|---|---|---|
| Process down | uptime probe → `/api/health` returns connection error | 3 consecutive fails | P1: instance restart / page |
| DB unavailable | `/api/health` status 503 | 1 check (30s poll) | P1: DB / network |
| 5xx rate | `metrics.errorRate` (aggregate across instances) | > 5% for 5 min | P2: check DB load, recent deploy |
| Rate-limit pressure | `metrics.rateLimited` trending up | sustained growth | P3: investigate abuse / raise limits |
| Schema drift | `/api/health?deep=1` schema `incomplete` | any | P2: run pending migrations (see DEPLOYMENT-CHECKLIST.md) |

### Uptime probe (no agent required)
Any cron/hosting probe that hits `https://YOUR_HUB/api/health` every 30–60s and alerts on
non-200. Example (systemd timer or Vercel/Cloudflare/UptimeRobot):
- URL: `https://YOUR_HUB/api/health`
- Method: GET
- Alert: any response that is not 200, or latency > 3s, sustained 2 checks.

## 3. Structured slow-request logging

Public `/api/v1/*` routes and `/api/health` are wrapped with `withRouteMetrics` / `observeRouteTiming`
in `src/lib/metrics.ts`:

```ts
import { observeRouteTiming, withRouteMetrics } from '@/lib/metrics';
```

Every completed request increments the in-memory counters (`requests`, `errors`, `rateLimited`),
and any request taking `>= 2000ms` emits a structured JSON warning (`level: 'warn'`,
`event: 'slow_request'`, `route`, `status`, `ms`, `thresholdMs`, `at`) via `console.warn`.

## 4. Optional: Sentry (or equivalent) APM

If you want stack traces and release tracking, drop in `@sentry/nextjs`:

```bash
npm i @sentry/nextjs
# .env (server-only, never NEXT_PUBLIC_): SENTRY_DSN=...
```

Wrap the app per the Sentry Next.js docs (instrumentation register + `instrument()`).
Keep Sentry out of `NEXT_PUBLIC_*` so the DSN is not exposed to the browser bundle.
The in-memory `metrics` block and the health endpoint remain the source of truth for
SLO-based alerting regardless of whether Sentry is used.

## 5. What is intentionally NOT here

- No automatic recurring production cleanup/monitoring automation is started by the app.
- The CDN cleanup worker (`npm run cleanup:cdn`) and any scheduled runs are operator actions
  (see DEPLOYMENT-CHECKLIST.md § recovery). Enable a cron only with explicit authorization.
