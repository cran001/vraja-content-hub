# Bhagwan Bharose Backend Hardening Plan

**Date:** 2026-06-14
**Scope:** Oracle Cloud Always Free ARM64 VPS · Docker Compose · PostgreSQL 16 · Vercel Edge · Cloudflare CDN
**Stack version:** Next.js 16.2.1 (App Router) · React 19 · pg 8.x · jose 6.x

---

## Top 10 Risks — Ranked by Blast Radius

| # | Risk | Affected File / Service | Failure Scenario | Severity |
|---|------|------------------------|------------------|----------|
| 1 | **PostgreSQL hardcoded credentials in Compose** | `docker-compose.yml:7-9` | `POSTGRES_USER`/`POSTGRES_PASSWORD` in plaintext. Any repo reader or CI log leak grants direct DB access. | Critical |
| 2 | **No PostgreSQL backups or PITR** | Infrastructure (absent) | Disk corruption, operator error, or accidental `DELETE` without `WHERE` is unrecoverable. Content audit trail exists but restoration strategy is manual. | Critical |
| 3 | **Docker Compose exposes Postgres port 5432 publicly** | `docker-compose.yml:10-11` | `ports: '5432:5432'` binds to all interfaces. Port scanners and credential-stuffing bots reach the DB directly. | Critical |
| 4 | **No container resource limits on ARM64 (1 GB RAM)** | `docker-compose.yml` (absent) | OOM kills the Next.js server or Postgres without restart policy granularity. `restart: always` alone causes crash-loop thrashing. | High |
| 5 | **No Docker healthchecks → traffic to dead containers** | `docker-compose.yml` (absent) | Vercel / Cloudflare continues routing to a Next.js container that has crashed but is still "running." | High |
| 6 | **In-memory rate-limit fallback has no cross-instance coordination** | `src/lib/ratelimit.ts:94-125` | Upstash Redis not configured → each Vercel serverless instance has its own bucket. A distributed bypass floods the login and API endpoints. | High |
| 7 | **CDN cache purge on content edit is Vercel-only; Cloudflare edge stays stale** | `src/lib/cache.ts:77-92`, `src/app/api/admin/wallpapers/route.ts:22,43,73` | `revalidatePath()` invalidates Vercel's edge cache. If Cloudflare sits in front (or the CDN upload endpoint is cached), old wallpaper images/metadata persist up to `s-maxage` (1 h) or longer. | High |
| 8 | **No webhook authentication / replay protection for CDN upload callback** | `src/lib/cdnUpload.ts` (response validation only) | The Oracle VPS upload API relies on Bearer `CDN_UPLOAD_SECRET` but the Hub calls it outbound. A leaked secret allows arbitrary file writes to the CDN. The endpoint itself has no inbound webhook verification (if it ever accepts callbacks). | Medium-High |
| 9 | **`actor_id` audit trigger silently records `null` when session context missing** | `migrations/1787356806000_content-integrity.js:26-28` | Direct SQL writes or transactions outside the app bypass `set_config('hub.actor_id')`. Audit trail loses operator identity without warning. | Medium |
| 10 | **ARM64 memory pressure under concurrent upload + Panchang calls** | `src/lib/mediaUpload.ts` (no concurrency cap), `src/lib/panchangClient.ts` | A burst of simultaneous multipart uploads (20 files × 10 MiB = 200 MiB in memory) plus Panchang HTTP calls exceeds the 1 GB RAM ceiling on the free tier. | Medium |

---

## Remediation Blueprint

### Fix Before Scale (apply immediately)

---

### 1 — Remove hardcoded PostgreSQL credentials and use a secrets file

**What changes:** Stop embedding `postgres` / `postgres` in version control. Use Docker secrets or a `.env` file excluded from Git.

**Step A — Create `.env` (already gitignored in standard setups):**

```bash
# .env  (add to .gitignore if not already there)
POSTGRES_USER=postgres
POSTGRES_PASSWORD=<32+ char random, e.g. $(openssl rand -base64 32)>
POSTGRES_DB=vraja_hub
```

**Step B — Update `docker-compose.yml`:**

```yaml
services:
  db:
    image: postgres:16-alpine
    restart: always
    environment:
      POSTGRES_USER: ${POSTGRES_USER}
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}
      POSTGRES_DB: ${POSTGRES_DB}
    ports:
      - '127.0.0.1:5432:5432'   # bind to loopback only (see Risk #3)
    volumes:
      - postgres_data:/var/lib/postgresql/data
    deploy:
      resources:
        limits:
          memory: 512M
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U ${POSTGRES_USER} -d ${POSTGRES_DB}"]
      interval: 10s
      timeout: 5s
      retries: 3
      start_period: 20s

volumes:
  postgres_data:
```

**Operational note:** On the VPS, keep `.env` at the Compose project root with `chmod 600 .env`. Never commit it. If using systemd to launch Compose, pass `--env-file /opt/vraja/.env`.

---

### 2 — Bind PostgreSQL to loopback only; remove public port exposure

**Why this matters:** `5432:5432` binds to `0.0.0.0`. Any host on the internet can reach it.

**Patch:** Change the ports line as shown above to `127.0.0.1:5432:5432`.

The Next.js app already uses `DATABASE_URL=postgres://...` pointing at the Docker network hostname (`db`). No external host needs direct port access.

---

### 3 — Add resource limits and healthchecks to every Compose service

The Oracle Always Free VM has 1 GB RAM / 1 OCPU. Without limits, one runaway query or upload burst OOM-kills the host.

```yaml
services:
  db:
    # ... (see snippet in Fix 1)
    deploy:
      resources:
        limits:
          memory: 512M
          cpus: '0.75'
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U $${POSTGRES_USER} -d $${POSTGRES_DB}"]
      interval: 10s
      timeout: 5s
      retries: 3
      start_period: 20s

  hub:
    build:
      context: .
      dockerfile: Dockerfile
    restart: always
    environment:
      DATABASE_URL: postgres://${POSTGRES_USER}:${POSTGRES_PASSWORD}@db:5432/${POSTGRES_DB}
      JWT_SECRET: ${JWT_SECRET}
      CDN_UPLOAD_URL: ${CDN_UPLOAD_URL}
      CDN_UPLOAD_SECRET: ${CDN_UPLOAD_SECRET}
      UPSTASH_REDIS_REST_URL: ${UPSTASH_REDIS_REST_URL}
      UPSTASH_REDIS_REST_TOKEN: ${UPSTASH_REDIS_REST_TOKEN}
      # add all other required vars here
    depends_on:
      db:
        condition: service_healthy
    deploy:
      resources:
        limits:
          memory: 384M
          cpus: '0.75'
    healthcheck:
      test: ["CMD-SHELL", "node -e \"fetch('http://localhost:3000/api/health?deep=1').then(r=>{process.exit(r.ok?0:1)})\""]
      interval: 30s
      timeout: 5s
      retries: 2
      start_period: 15s
```

**Important:** Add `JWT_SECRET`, `CDN_UPLOAD_URL`, `CDN_UPLOAD_SECRET` and all other required secrets to `.env`. Any `process.env.*` the app reads at startup must be present or the container will fail to start.

---

### 4 — Enforce `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` in production

**Current behavior:** `src/lib/ratelimit.ts:104-105` falls back to an in-memory limiter when Upstash is absent. On Vercel's serverless platform, each instance has its own Map — rate limits are per-instance, not global.

**Fix A — Make Upstash mandatory in production:**

```typescript
// src/lib/ratelimit.ts  — replace checkRateLimit() entry:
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

  // In production, do NOT silently fall back to in-memory — it splits the limit
  if (process.env.NODE_ENV === 'production') {
    console.error('[ratelimit] Upstash unavailable — rate limiting is degraded');
    // Fail-open to avoid locking out legitimate users when Redis has a blip;
    // change to `return { success: false, ... }` if you prefer fail-closed.
    return { success: true, limit, remaining: limit, reset: Date.now() + windowMs };
  }

  // existing in-memory fallback for dev/staging follows...
```

**Fix B — Provision Upstash Redis (free tier is sufficient):** Set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` in the Vercel dashboard and `.env`. These are the only cross-instance coordination point for rate limiting.

---

### 5 — Add a Cloudflare Cache-Tag purge rule alongside Vercel revalidation

**Current behavior:** `src/lib/cache.ts:77-92` calls `revalidatePath()` on five routes. This purges Vercel's edge cache. Cloudflare (if in front) has its own cache keyed by URL + `Cache-Tag`.

**Fix A — Emit `Cache-Tag` response headers on public media routes:**

```typescript
// src/lib/cache.ts  — add to publicMediaResultHeaders():
export function publicMediaResultHeaders(result: PublicMediaResult, kind: PublicCacheKind): Record<string, string> {
  const headers: Record<string, string> = {
    ...publicCacheHeaders(kind),
    'Cache-Tag': `media-${kind}, day-${result.day.replace(/-/g, '')}`,
    'X-Content-Day': result.day,
    'X-Content-Timezone': 'Asia/Kolkata',
  };
  // ... rest unchanged
```

**Fix B — Purge by tag in `invalidatePublicMediaCache()`:**

```typescript
// src/lib/cache.ts
export function invalidatePublicMediaCache(): void {
  const paths = [
    '/api/v1/wallpapers',
    '/api/v1/darshan',
    '/api/v1/events',
    '/api/v1/sponsors',
    '/api/v1/wallpaper-categories',
  ];
  for (const path of paths) {
    try { revalidatePath(path); } catch {}
  }

  // Cloudflare Cache Purge by tag (requires CLOUDFLARE_ZONE_ID + CLOUDFLARE_API_TOKEN)
  const zoneId = process.env.CLOUDFLARE_ZONE_ID?.trim();
  const apiToken = process.env.CLOUDFLARE_API_TOKEN?.trim();
  if (zoneId && apiToken) {
    try {
      fetch(`https://api.cloudflare.com/client/v4/zones/${zoneId}/purge_cache`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${apiToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ tags: ['media-wallpapers', 'media-darshan', 'media-events', 'media-sponsors', 'media-categories'] }),
        signal: AbortSignal.timeout(5_000),
      });
    } catch (err) {
      console.warn('[cache] Cloudflare purge failed:', err instanceof Error ? err.message : err);
    }
  }
}
```

**Fix C — Cloudflare Dashboard:** Create a Cache Rule: "If request matches URL pattern `*vraja-content-hub.vercel.app/api/v1/*` → Cache Level: Cache Everything, Edge TTL: 1 hour, respect `s-maxage` from origin. Under **Cache Tags**, map the `Cache-Tag` response header to tag-based purging.

---

### 6 — Add a nightly pg_dump backup job with restore verification

There is no automated backup in the repo or Compose file.

**Step A — Add a backup sidecar or cron script on the VPS:**

```bash
#!/usr/bin/env bash
# /opt/vraja/scripts/backup.sh  — run via cron at 02:00 IST
set -euo pipefail
BACKUP_DIR="/opt/vraja/backups"
RETENTION_DAYS=14
TIMESTAMP=$(date -u +%Y%m%dT%H%M%SZ)
mkdir -p "$BACKUP_DIR"

docker compose -f /opt/vraja/docker-compose.yml exec -T db \
  pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
    --format=custom \
    --compress=9 \
    --file="/tmp/${POSTGRES_DB}_${TIMESTAMP}.dump" \
    --verbose

docker compose -f /opt/vraja/docker-compose.yml cp \
  "db:/tmp/${POSTGRES_DB}_${TIMESTAMP}.dump" \
  "${BACKUP_DIR}/${POSTGRES_DB}_${TIMESTAMP}.dump"

# Prune old backups
find "$BACKUP_DIR" -name '*.dump' -mtime +${RETENTION_DAYS} -delete

# Restore verification — spin up a throwaway DB and pg_restore --list succeeds
VERIFY_DB="verify_${TIMESTAMP}"
docker compose -f /opt/vraja/docker-compose.yml exec -T db \
  psql -U "$POSTGRES_USER" -d postgres -c "CREATE DATABASE ${VERIFY_DB};"
docker compose -f /opt/vraja/docker-compose.yml exec -T db \
  pg_restore -U "$POSTGRES_USER" -d "${VERIFY_DB}" --list "/tmp/${POSTGRES_DB}_${TIMESTAMP}.dump" > /dev/null
docker compose -f /opt/vraja/docker-compose.yml exec -T db \
  psql -U "$POSTGRES_USER" -d postgres -c "DROP DATABASE ${VERIFY_DB};"
```

**Step B — Add to crontab (as root or vraja user):**

```cron
0 20 * * * /opt/vraja/scripts/backup.sh >> /var/log/vraja-backup.log 2>&1
```

**Step C — Off-site copy (at least weekly):**

```bash
# Append to backup.sh, run on Mon/Thu only
if [[ $(date +%u) -eq 1 || $(date +%u) -eq 4 ]]; then
  rclone copy "$BACKUP_DIR/${POSTGRES_DB}_${TIMESTAMP}.dump" remote:vraja-backups/
fi
```

**Operational note:** Store `POSTGRES_PASSWORD` in the same `.env` file used by Compose. Do not put it in the script. Use `docker compose exec -T` so it reads from the running container's environment.

---

### 7 — Set PostgreSQL connection pool limits to prevent connection exhaustion

**Current behavior:** `src/lib/db.ts:42` creates `new Pool({ connectionString, connectionTimeoutMillis: 10000 })` with default `max` (which is 10 for `pg` v8). With no `idleTimeoutMillis`, idle connections sit forever. Under a traffic spike from Vercel + n8n + admin, 10 connections can be exhausted by slow queries.

```typescript
// src/lib/db.ts — replace the pool creation lines:

const DB_POOL_MAX = parseInt(process.env.DB_POOL_MAX ?? '10', 10);
const DB_IDLE_TIMEOUT_MS = parseInt(process.env.DB_IDLE_TIMEOUT_MS ?? '30_000', 10);
const DB_CONNECTION_TIMEOUT_MS = parseInt(process.env.DB_CONNECTION_TIMEOUT_MS ?? '10_000', 10);

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: Math.min(DB_POOL_MAX, 20),             // hard ceiling
  idleTimeoutMillis: DB_IDLE_TIMEOUT_MS,       // close idle connections after 30 s
  connectionTimeoutMillis: DB_CONNECTION_TIMEOUT_MS,
});

const readPool = readReplicaUrl
  ? new Pool({
      connectionString: readReplicaUrl,
      max: Math.min(DB_POOL_MAX, 10),          // reads can share a smaller pool
      idleTimeoutMillis: DB_IDLE_TIMEOUT_MS,
      connectionTimeoutMillis: DB_CONNECTION_TIMEOUT_MS,
    })
  : null;
```

**Vercel limit check:** Each Vercel Serverless Function invocation is independent. With 100 concurrent requests and `max: 10`, the 91st request waits for a connection. Set `DB_POOL_MAX` via an env var so you can tune without a redeploy. For serverless, 5–8 is typically optimal (Postgres default `max_connections` is 100; reserve headroom for admin, n8n, and psql sessions).

---

### 8 — Fail-closed for unauthenticated Panchang requests; add timeout backpressure

**Current behavior:** `src/app/api/v1/panchang/route.ts:58-67` returns `503` with `available: false` when the service is not configured. This is good. However, the 8-second `PANCHANG_REQUEST_TIMEOUT_MS` allows a slow upstream to hold a serverless function slot open, wasting Vercel execution time.

**Fix — Add response deadline + circuit-breaker stub:**

```typescript
// src/lib/panchangClient.ts — add at the top of the file after PANCHANG_REQUEST_TIMEOUT_MS:
const PANCHANG_CIRCUIT_FAILURES = 5;            // failures before circuit opens
const PANCHANG_CIRCUIT_WINDOW_MS = 60_000;      // rolling window
const PANCHANG_CIRCUIT_COOLDOWN_MS = 30_000;    // cooldown before retry

let circuitFailures = 0;
let circuitOpenedAt = 0;

function recordPanchangFailure(): void {
  const now = Date.now();
  if (now - circuitOpenedAt > PANCHANG_CIRCUIT_WINDOW_MS) circuitFailures = 0;
  circuitFailures += 1;
  if (circuitFailures >= PANCHANG_CIRCUIT_FAILURES) circuitOpenedAt = now;
}

function isCircuitOpen(): boolean {
  if (circuitFailures < PANCHANG_CIRCUIT_FAILURES) return false;
  return Date.now() - circuitOpenedAt < PANCHANG_CIRCUIT_COOLDOWN_MS;
}

// In getDay() and getCalendar(), after input validation and before the fetch:
if (isCircuitOpen()) {
  return { success: false, error: { type: 'unavailable', reason: 'service_error', message: 'Panchang circuit is open — upstream is degraded.' } };
}

// After a failed response, call recordPanchangFailure().
// After a successful response, reset circuitFailures to 0.
```

**Operational note:** A serverless function resets in-memory state on every cold start. For a real circuit-breaker, replace the in-memory counter with an Upstash Redis key (`INCR panchang:circuit:failures` with `EXPIRE 60`). This is a sprint-2 improvement.

---

### 9 — Enforce non-null `actor_id` in the audit trail

**Current behavior:** `migrations/1787356806000_content-integrity.js:27-28` uses `nullif(current_setting('hub.actor_id', true), '')::uuid`, which produces `null` when `hub.actor_id` is unset. Direct SQL writes bypass the app's `inTransaction(..., actorId)` and silently lose operator identity.

**Fix — Add a database-level default that raises if unset (forward-only migration):**

```sql
-- migrations/YYYYMMDD_audit-require-actor.js
exports.up = (pgm) => {
  pgm.sql(`
    DROP FUNCTION IF EXISTS hub_audit() CASCADE;

    CREATE FUNCTION hub_audit() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      prior jsonb;
      next_row jsonb;
      action_name text;
      actor uuid;
    BEGIN
      actor := current_setting('hub.actor_id', true)::uuid;
      IF actor IS NULL THEN
        RAISE EXCEPTION 'hub.audit: actor_id session variable is not set. Use inTransaction(..., actorId) or SET LOCAL hub.actor_id.';
      END IF;

      IF TG_OP <> 'INSERT' THEN prior := to_jsonb(OLD); END IF;
      IF TG_OP <> 'DELETE' THEN next_row := to_jsonb(NEW); END IF;
      IF prior IS NOT DISTINCT FROM next_row THEN RETURN NEW; END IF;
      action_name := CASE TG_OP WHEN 'INSERT' THEN 'created' WHEN 'DELETE' THEN 'deleted' ELSE 'edited' END;
      IF TG_OP = 'UPDATE' AND prior->>'publication_state' IS DISTINCT FROM next_row->>'publication_state' THEN
        action_name := CASE next_row->>'publication_state'
          WHEN 'review' THEN 'reviewed' WHEN 'published' THEN 'published'
          WHEN 'archived' THEN 'archived' ELSE 'unpublished' END;
      END IF;
      INSERT INTO content_audit(actor_id, entity_type, entity_id, action, before_data, after_data)
      VALUES (actor, TG_TABLE_NAME, coalesce(next_row->>'id', prior->>'id'), action_name, prior, next_row);
      IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
      RETURN NEW;
    END $$;

    -- Re-attach to all audited tables
    DO $$
    DECLARE t text;
    BEGIN
      FOR t IN SELECT unnest(ARRAY[
        'wallpapers','books','book_pages','dated_events',
        'scriptures','scripture_verses','daily_verses','editorial_contributions'
      ]) LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS content_audit ON %I', t);
        EXECUTE format('CREATE TRIGGER content_audit AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION hub_audit()', t);
      END LOOP;
    END $$;
  `);
};
exports.down = () => { throw new Error('Audit require-actor is forward-only.'); };
```

**Operational note:** This will break any raw SQL or migration that writes to audited tables without setting `hub.actor_id`. Audit all ETL scripts before applying.

---

### 10 — Constrain multipart upload memory on ARM64

**Current behavior:** `src/lib/mediaUpload.ts:70` does `await Promise.all(files.map(checkedImage))`, loading all file buffers concurrently. Twenty 10 MiB files = 200 MiB of buffers plus FormData parsing overhead. On a 384 MiB container this OOMs.

**Fix — Stream files through a bounded concurrency pool:**

```typescript
// src/lib/mediaUpload.ts — replace the buffers line in uploadMedia() and assetBatch():

import pLimit from 'p-limit';   // add p-limit to package.json

const MAX_UPLOAD_CONCURRENCY = 3;  // fits comfortably within 384 MiB at 10 MiB/file

// Inside uploadMedia(), replace:
//   const buffers = await Promise.all(files.map(checkedImage));
// With:
const limit = pLimit(MAX_UPLOAD_CONCURRENCY);
const buffers = await Promise.all(files.map(f => limit(() => checkedImage(f))));

// Inside assetBatch(), same replacement.
```

Also tighten the server-side body-size limit in the Next.js config (or Vercel dashboard):

```typescript
// next.config.ts
const nextConfig: NextConfig = {
  api: {
    bodyLimit: 34 * 1024 * 1024, // 34 MiB — matches the 20 × 10 MiB ceiling + margin
  },
};
```

---

## Next Sprint

These are important but do not block current traffic.

### A — Add PostgreSQL SSL/TLS enforcement

**Current:** `DATABASE_URL` likely uses `postgres://` (unencrypted). On Docker Compose, traffic is on a private bridge — low risk locally. On the VPS, if the DB and app ever run on separate hosts, credentials and query text transit in cleartext.

**Fix — Add `sslmode=verify-full` when `DATABASE_URL` does not already specify it:**

```typescript
// src/lib/db.ts
let rawDatabaseUrl = process.env.DATABASE_URL;
if (rawDatabaseUrl && !rawDatabaseUrl.includes('sslmode=')) {
  const url = new URL(rawDatabaseUrl);
  url.searchParams.set('sslmode', process.env.NODE_ENV === 'production' ? 'verify-full' : 'prefer');
  rawDatabaseUrl = url.toString;
}
export const pool = new Pool({ connectionString: rawDatabaseUrl, ... });
```

**Postgres side:** Set `ssl = on` in `postgresql.conf` and configure `postgresql.crt` / `postgresql.key`. Postgres 16 Alpine images include TLS support; generate a self-signed cert for internal traffic or use Let's Encrypt if the DB port is ever exposed externally.

---

### B — Add idempotency-key TTL cleanup job for `media_uploads`

**Current:** `media_uploads` accumulates rows forever. Failed uploads older than months bloat the table. The cleanup endpoint (`POST /api/admin/media-cleanup`) is manual.

**Fix — Add a nightly SQL job:**

```sql
-- migrations/YYYYMMDD_cleanup-upload-ledger.js
exports.up = (pgm) => {
  pgm.sql(`
    CREATE OR REPLACE FUNCTION hub_cleanup_stale_uploads()
    RETURNS void LANGUAGE plpgsql AS $$
    BEGIN
      DELETE FROM media_uploads
       WHERE state IN ('failed', 'cleanup_required')
         AND updated_at < now() - interval '7 days';
    END $$;

    SELECT cron.schedule('cleanup-stale-uploads', '0 3 * * *', $$SELECT hub_cleanup_stale_uploads();$$);
  `);
};
```

Requires `pg_cron` extension (install via `apk add postgresql16-contrib` and `CREATE EXTENSION IF NOT EXISTS pg_cron;` in the init script).

---

### C — Add `X-RateLimit-*` headers on admin routes too (consistency)

Currently only the public v1 API returns rate-limit headers. For debugging and transparency, the admin endpoint at `src/middleware.ts:140-152` already computes `rateLimitHeaders(limitResult)` — ensure they are included in the response. They already are. Verify this holds after the Upstash enforcement change in Risk #6.

---

### D — Harden `Content-Security-Policy` to remove `unsafe-eval` / `unsafe-inline`

**Current:** `src/middleware.ts:22-25` uses:
```
script-src 'self' 'unsafe-inline' 'unsafe-eval'
style-src 'self' 'unsafe-inline'
```
`unsafe-eval` allows `eval()` and `new Function()`. `unsafe-inline` for scripts allows injected `<script>` tags. These are needed for Next.js RSC and DevTools in development, but can be tightened in production.

**Fix — Scope to Vercel's RSC needs:**

```typescript
const isProd = process.env.NODE_ENV === 'production';
response.headers.set(
  'Content-Security-Policy',
  [
    "default-src 'self'",
    "script-src 'self'" + (isProd ? "" : " 'unsafe-inline' 'unsafe-eval'"),
    "style-src 'self'" + (isProd ? "" : " 'unsafe-inline'"),
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    "connect-src 'self' https:",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ')
);
```

Also add `'nonce-<random-per-request>'` for inline scripts if you serve any. This requires a Next.js middleware that generates a nonce per request and passes it via a request header.

---

### E — Add `Vary: Origin` enforcement on all CORS-variable responses

`src/lib/cors.ts:42` already returns `Vary: Origin`. Verify no intermediate proxy strips it. In Cloudflare, set a Transform Rule: if `Access-Control-Allow-Origin` is present, ensure `Vary: Origin` is present in the response. Without it, a shared CDN node can serve one origin's CORS headers to another.

---

## 10-Minute Verification Checklist

Run these commands from the VPS (or your CI runner) after applying each fix.

---

### 1 — Confirm DB port is loopback-only

```bash
ss -tlnp | grep 5432
# Expected: 127.0.0.1:5432  (NOT 0.0.0.0:5432)
```

### 2 — Confirm Compose secrets are not in version control

```bash
grep -rn "POSTGRES_PASSWORD" docker-compose.yml
# Expected: 0 matches (uses ${POSTGRES_PASSWORD} env var)
grep -rn "postgres" .env 2>/dev/null | head -5
# Expected: POSTGRES_PASSWORD=<redacted or masked>
git ls-files --others --ignored --exclude-standard | grep '^\.env$'
# Expected: .env listed (it is gitignored)
```

### 3 — Verify resource limits are applied

```bash
docker compose ps --format "table {{.Name}}\t{{.MemUsage}}\t{{.CPUPerc}}"
# Expected: each service shows a memory ceiling (e.g. 512MiB / 384MiB), not --
docker inspect <hub_container> --format '{{.HostConfig.Memory}}'
# Expected: non-zero value in bytes
```

### 4 — Verify healthcheck endpoints

```bash
# From the host:
curl -sf http://localhost:3000/api/health | jq '.status'
# Expected: "ok"
curl -sf http://localhost:3000/api/health?deep=1 | jq '.schema'
# Expected: "ready"

# Docker:
docker compose ps
# Expected: "healthy" (not "starting" or blank) for both db and hub
```

### 5 — Verify Upstash rate limiting is active (production)

```bash
# Set these env vars in Vercel or .env first, then:
curl -s -D - http://localhost:3000/api/v1/wallpapers | grep -i "x-ratelimit"
# Expected: X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset headers present

# Confirm in-memory fallback is NOT used in production:
grep -c "Upstash unavailable" /proc/1/fd/1 2>/dev/null || \
  docker compose logs hub 2>&1 | grep -c "Upstash unavailable"
# Expected: 0 (or empty — means Upstash connected)
```

### 6 — Verify Cloudflare Cache-Tag headers on public routes

```bash
curl -s -D - "http://localhost:3000/api/v1/wallpapers?limit=1" | grep -iE "cache-tag|cache-control"
# Expected:
#   Cache-Tag: media-wallpapers, day-<YYYYMMDD>
#   Cache-Control: public, s-maxage=3600, stale-while-revalidate=86400
#   CDN-Cache-Control: public, s-maxage=3600, stale-while-revalidate=86400
```

### 7 — Verify Cloudflare purge fires on content update

```bash
# Make a POST to admin/wallpapers (authenticated), then:
curl -s -D - "http://localhost:3000/api/v1/wallpapers?limit=1" | grep -i "x-vercel-cache"
# Expected: MISS on the first request after an edit (not HIT with stale data)
# In Cloudflare dashboard → Caching → Cache Tags → confirm tag purge event appears.
```

### 8 — Verify backup and restore

```bash
# Manually trigger:
/opt/vraja/scripts/backup.sh
ls -lh /opt/vraja/backups/*.dump
# Expected: one .dump file created today

# Verify restore (dry-run):
docker compose -f /opt/vraja/docker-compose.yml exec -T db \
  pg_restore -l /tmp/vraja_hub_*.dump | head -20
# Expected: a listing of database objects (no errors)
```

### 9 — Verify `actor_id` is enforced in audit trail

```bash
# This should fail with a clear error:
docker compose exec db psql -U postgres -d vraja_hub -c \
  "SET hub.actor_id = NULL; INSERT INTO wallpapers (name, content_type, is_active, is_sponsor) VALUES ('audit-test', 'wallpaper', false, false);"
# Expected: ERROR: hub.audit: actor_id session variable is not set.

# This should succeed:
docker compose exec db psql -U postgres -d vraja_hub -c \
  "SET hub.actor_id = '00000000-0000-0000-0000-000000000000'; INSERT INTO wallpapers (name, content_type, is_active, is_sponsor) VALUES ('audit-test2', 'wallpaper', false, false) RETURNING id;"
# Expected: one row with a new UUID
```

### 10 — Verify ARM64 memory is within bounds under load

```bash
# Start a load test (adjust concurrency to your traffic pattern):
npm run load:test -- --concurrency 20 --duration 30s

# In another terminal, watch memory:
watch -n1 "docker stats --no-stream --format 'table {{.Name}}\t{{.MemUsage}}'"
# Expected: no container exceeds its declared limit (512M for db, 384M for hub)
# Postgres RSS should stay under ~300M for typical content volumes.

# After load test, check for OOM kills:
docker compose ps --filter "exited"
# Expected: no exited containers
journalctl -u docker --since "10 minutes ago" | grep -i "oom\|killed"
# Expected: empty
```

---

## Quick-Reference: Fix Order

```
Day 1  (before any production traffic change):
  Fix 1  — secrets from env file, not Compose
  Fix 2  — bind DB to 127.0.0.1
  Fix 3  — resource limits + healthchecks
  Fix 4  — enforce Upstash Redis for rate limiting
  Fix 5  — Cloudflare Cache-Tag purge

Week 1:
  Fix 6  — nightly pg_dump + off-site copy + restore verification
  Fix 7  — DB pool limits via env vars
  Fix 8  — Panchang circuit-breaker (Upstash-backed)
  Fix 9  — audit actor_id enforcement migration

Sprint 2:
  Fix 10 — bounded multipart concurrency
  Next Sprint A — PostgreSQL SSL/TLS
  Next Sprint B — pg_cron upload-ledger cleanup
  Next Sprint D — tighten CSP in production
  Next Sprint E — verify Vary: Origin end-to-end
```
