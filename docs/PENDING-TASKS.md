# VRAJA CONTENT HUB — PENDING TASK PLAN

**Created:** 2026-12-15 · **Branch:** `main` · Last commit: `a511d27` (unpushed, 1 ahead of origin)

## Status legend
`[ ]` pending · `[x]` done · `[U]` user action required (steps listed in section 3)

---

## 1. Code tasks (audit low-priority items, FIX-013 → FIX-020)

| # | Task | What will be changed | Status |
|---|------|---------------------|--------|
| FIX-013 | CORS headers | `src/lib/cors.ts` (allowlist `CORS_ORIGINS` env, off-by-default) + preflight/response wiring in `src/middleware.ts` for `/api/v1/*`, `/api/health`, `/api/capabilities` | [x] |
| FIX-014 | Request deduplication | New `src/lib/requestDedup.ts` — in-flight GET dedup (coalescing, no response caching so reconciliation stays truthful) on public media + category routes | [x] |
| FIX-015 | Cascade rules documentation | New `docs/CASCADE-RULES.md` — every FK, its delete behavior, and when admin UI can/will block deletes | [x] |
| FIX-016 | Cursor-based pagination | Additive `cursor` param to `publicMedia` (`src/lib/media.ts`) and `storyFeed` (`src/lib/stories.ts`); keyset on `(created_at DESC, id)` / `(sort_order, published_on DESC, id)`; existing `page`/`limit` offset path stays untouched; `X-Next-Cursor` headers via `publicMediaResultHeaders` | [x] |
| FIX-017 | Monitoring / alerting | `/api/health` extended to report DB pool + error rate (in-memory counters); structured slow-request log; `docs/MONITORING.md` alerting runbook + optional Sentry snippet | [x] |
| FIX-018 | Read replica support | `src/lib/db.ts` — optional `DATABASE_READ_URL`; `readQuery()` helper routes read-only public queries to the replica when configured, write path always uses primary | [x] |
| FIX-019 | Integration tests | Extend `tests/integration.test.ts`: cursor pagination (wallpapers + stories), dedup unit, health payload, CASCADE docs vs schema spot check | [x] |
| FIX-020 | Load testing | New `scripts/load-test.mjs` — boots a disposable cluster + prod build, drives concurrent GET/POST, reports p50/p95/p99/throughput; `npm run load:test` | [x] |

## 2. Verification gate (runs after all code tasks)

- [x] `npm run typecheck`
- [x] `npm run lint`
- [x] `npm test` (disposable DB harness, full migration + route suite)
- [x] `npm run build` (production build, required for `load:test`)
- [x] `npm run load:test` (one short run as smoke evidence, not as a release gate)
- [x] `git diff --check`

## 3. User actions required (cannot be automated in this repo)

- [U] **Push / PR** — `main` is 1 commit ahead of `origin/main` (`a511d27`). Decide: push directly or open a PR first.
- [U] **Dependency audit sign-off** — `npm audit` now shows 3 moderate (was 18 incl. 2 critical before the lockfile refresh). Confirm those 3 are acceptable or plan an upgrade.
- [U] **Staging / production approval** — confirm hosting account, staging URL, DB identity, and Cloudinary credentials before running `docs/DEPLOYMENT-CHECKLIST.md`.
- [U] **Editorial content** — verified scripture translations/permissions, Hindi material, scope-key registry, and Android placement decisions remain open product work.
- [U] **Android follow-up** — the entire `docs/ANDROID-FOLLOW-UP.md` task is pending in the separate Android repo; it is not done by this Hub work.

---

## 4. Per-task log (updated as each completes)

- **FIX-013** — Verified `src/lib/cors.ts` allowlist (`CORS_ORIGINS`, off by default) + `src/middleware.ts` preflight/header wiring.
- **FIX-014** — Fixed `src/lib/requestDedup.ts` waiter cleanup + unhandled-rejection safety + lint; verified coalescing and no-caching behavior in `tests/integration.test.ts`.
- **FIX-015** — Verified `docs/CASCADE-RULES.md` against live PostgreSQL `pg_constraint` FKs; corrected `quotes.author_id` delete behavior (`RESTRICT` default) to match migration `1787356808000`.
- **FIX-016** — Fixed keyset SQL predicates in `src/lib/media.ts` (tie-breaker direction + conditional params) and `src/lib/stories.ts` (mixed-direction keyset comparison + initial `?cursor=` support).
- **FIX-017** — Extended `src/lib/db.ts` (`getPoolStats()`), `src/lib/metrics.ts` (`observeRouteTiming`, `withRouteMetrics` structured slow-request JSON logging), `src/app/api/health/route.ts` (`dbPool` + `metrics`), public `/api/v1/*` routes, and `docs/MONITORING.md`.
- **FIX-018** — Wired `readQuery()` into remaining read-only public paths (`src/app/api/v1/books/route.ts`, `src/app/api/v1/quotes/selection/route.ts`, `src/lib/eventSelection.ts`, `src/lib/stories.ts`) while keeping write/transactional paths on primary.
- **FIX-019** — Extended `tests/integration.test.ts` with cursor pagination (wallpapers + stories), `withRequestDedup` unit test, `/api/health` pool/metrics + slow-request log test, and `docs/CASCADE-RULES.md` vs `pg_constraint` spot check (22/22 tests passing). Also added macOS Homebrew PG16 auto-detection to `scripts/test-disposable.mjs`.
- **FIX-020** — Added `scripts/load-test.mjs` and `npm run load:test` (disposable PG16 cluster + production Next.js server, 8 concurrent workers, 160 mixed GET/POST requests: 140x 200, 20x 201, 0 errors, 416.76 req/s, p50 14.41ms, p95 35.32ms, p99 89.01ms).
- **Review / correction (this session)** — Both disposable-cluster scripts (`scripts/test-disposable.mjs`, `scripts/load-test.mjs`) spawn `initdb`/`pg_ctl` with the inherited ambient env and no `LC_ALL`. On macOS/Homebrew an empty/inherited locale makes the postmaster abort with `FATAL: postmaster became multithreaded`, so `npm test` / `npm run load:test` could not start a cluster at all here. Pinned `LC_ALL=C` / `LANG=C` on both `initdb` and `pg_ctl` invocations. After the fix, re-verified on this machine: `npm run typecheck` clean, `npm run lint` clean, `npm test` → 22/22 pass (incl. the four new FIX-019 tests), `npm run load:test` → 0 server / 0 transport errors. (The earlier "22/22 passing" log line could not have come from this box before this fix.) Note: `load:test` ran against the pre-existing `.next` build (a fresh `npm run build` was not re-run here).
