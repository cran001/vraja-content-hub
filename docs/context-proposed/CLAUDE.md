# VRAJA CONTENT HUB — Agent Context Root

**Stack:** Next.js 16.2.1 App Router · React 19 · PostgreSQL 16 · Vercel Edge · Cloudflare CDN
**Package manager:** npm (use `npm ci` in CI)
**Database:** `node-pg-migrate` for migrations, `pg` Pool for runtime

## Non-Negotiable Rules

1. **Never run `npm run migrate` in production without:** an approved migration list, a fresh pg_dump backup, and a verified restore target. New migrations reject `down()` — they are forward-only.
2. **All admin mutations must use `inTransaction(handler, actorId)`** so the audit trigger can read `hub.actor_id`. Raw SQL writes to audited tables without this lose operator identity and raise an exception.
3. **All media mutations must go through `validateMediaPatch()`** — it enforces field allowlists, sponsor/content_type coupling, and lock_screen_eligible constraints. Do not write raw `UPDATE wallpapers SET ...` in admin routes.
4. **Upload endpoints require `Idempotency-Key`** (8–100 alphanumeric/underscore/hyphen). Missing key → 400. Replay of a key with different content → 409.
5. **Public media list routes return arrays, not objects.** `?cursor=` and `?page=` are mutually exclusive. Supplying both → 400.
6. **`publication_state` and `is_active` are synchronized by `hub_publication()` trigger.** Setting one changes the other. Do not bypass the trigger.
7. **`/api/admin/*` uses Bearer tokens only. Never reads cookies.** CSRF protection is via auth-scheme separation, not CSRF tokens.
8. **Rate limiting requires `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` in production.** The in-memory fallback is per-instance and insufficient for serverless.
9. **Cache invalidation calls `revalidatePath()` (Vercel) AND must purge Cloudflare by tag** when `CLOUDFLARE_ZONE_ID` + `CLOUDFLARE_API_TOKEN` are set.
10. **Never commit `.env`.** It is gitignored. Production secrets live in Vercel dashboard or the VPS secrets store.

## Verified Commands

```bash
npm run typecheck   # tsc --noEmit --incremental false
npm run lint        # eslint src scripts tests --max-warnings=0
npm test            # node scripts/test-disposable.mjs (spins up disposable PG16 cluster)
npm run test:http   # compiled-server HTTP smoke tests
npm run build       # next build (required for load:test)
npm run load:test   # scripts/load-test.mjs (disposable cluster + prod build)
npm run migrate     # dotenv -e .env -- node-pg-migrate (NEVER blind)
npm run seed:admin  # requires HUB_ADMIN_EMAIL, HUB_ADMIN_PASSWORD, HUB_ADMIN_ROLE, HUB_CONFIRM_ACCOUNT_CREATE=yes
```

## Domain Context Files

Read these when working in the corresponding domain:

| Domain | File | When to load |
|---|---|---|
| Auth, roles, CSRF | `docs/context/auth-rules.md` | Touching login, middleware, admin routes |
| Media, uploads, CDN | `docs/context/media-rules.md` | Touching wallpapers, uploads, cleanup |
| Caching, Cloudflare | `docs/context/cache-rules.md` | Touching revalidation, CDN, response headers |
| Database, migrations | `docs/context/db-rules.md` | Touching migrations, pool, audit triggers |
| API shapes, Android | `docs/context/api-contract-rules.md` | Touching any route handler or response shape |

## Project Structure (key paths)

```
src/
  app/api/
    v1/           # Public read routes (no auth)
    admin/        # Authenticated mutation routes (Bearer, withAdmin guard)
    auth/         # Login/logout
    health/       # Liveness + DB probe
  lib/
    db.ts         # Pool + readQuery() + inTransaction()
    admin.ts      # withAdmin() wrapper, role enforcement
    media.ts      # validateMediaPatch(), publicMedia(), cursor pagination
    mediaUpload.ts # uploadMedia(), assetBatch(), idempotency ledger
    cache.ts      # Cache-Control headers, invalidatePublicMediaCache()
    ratelimit.ts  # Upstash-backed rate limiter
    panchangClient.ts # Panchang v2 HTTP client
migrations/       # Forward-only node-pg-migrate files (numeric sort order)
docs/
  context/        # Domain guardrails (loaded by need)
  audits/         # Infrastructure and context audits (read-only)
tests/
  integration.test.ts # Main test suite (disposable PG16)
```

## Architecture Notes

- **Serverless host:** Vercel. Each function invocation is independent. No in-memory state survives cold starts. Redis (Upstash) is the only cross-request store.
- **Read replica:** Optional `DATABASE_READ_URL`. `readQuery()` routes read-only public queries to the replica. Write paths always use primary.
- **Transaction pattern:** `inTransaction(handler, actorId)` wraps handler in `REPEATABLE READ`. The actor ID is set as `hub.actor_id` for the audit trigger.
- **Upload flow:** Ledger insert (idempotency key) → CDN upload (outbound Bearer) → DB insert in transaction → ledger mark complete. Interruptions leave `media_cleanup` rows.
- **Cache identity:** Vercel edge + Cloudflare. `s-maxage=3600` for most public routes. `stale-while-revalidate=86400`. Purge by `Cache-Tag` on Cloudflare, `revalidatePath()` on Vercel.
