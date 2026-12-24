# VRAJA CONTENT HUB — Staging + Android + CI Execution Plan

Companion to [PENDING-TASKS.md](PENDING-TASKS.md), [DEPLOYMENT-CHECKLIST.md](DEPLOYMENT-CHECKLIST.md) and
[ANDROID-FOLLOW-UP.md](ANDROID-FOLLOW-UP.md). This is the *run order* and the copy-paste prompts for an AI
coding agent (Claude) to execute each workstream. Secrets and credentials are NEVER written into prompts,
commits, screenshots or logs — see the "Human-only" section at the bottom.

## Ground truth (verified on this machine)

- Remote: `github.com/cran001/vraja-content-hub`
- No `.env` committed (correct). Required server vars: `DATABASE_URL`, `JWT_SECRET`,
  `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`. Optional: `HUB_REVISION`,
  `PANCHANG_SERVICE_URL`, `CORS_ORIGINS`, `DATABASE_READ_URL`.
- Android repo (real location, not the stale `D:\` path in the doc):
  `/Users/admin/Documents/bhagwanbharose/vrajarealm-android-app-main (1)`
- `npm test` / `npm run load:test` spin up their **own disposable Postgres cluster** and ignore incoming
  `DATABASE_URL` — this is what makes them CI-safe (no external DB needed in the pipeline).
- Node 24.14.1 + PostgreSQL 16 used for local verification.

## Workstream order

```
A. CI pipeline        ──►  prerequisite for everything; gate B on it
B. Staging deploy     ──►  Android integration targets an APPROVED staging Hub
C. Android integrate  ──►  only after B is live + reachable
```

Do A first (a few hours). Then B (1–2 days incl. human credential steps). Then C (the biggest, multi-week).
C is *blocked* on B's staging URL + Cloudinary creds — do not start it until B lands.

---

## A. CI pipeline

**What to build** — `.github/workflows/ci.yml` on `cran001/vraja-content-hub`:

1. `npm ci`
2. `npm run typecheck`
3. `npm run lint`
4. `npm run test:contracts` + `npm run test:fixtures`
5. `npm test` (disposable Postgres 16 — needs the service below)
6. `npm run build`
7. `git diff --check`

**CI gotcha:** `npm test` needs `initdb`/`pg_ctl`. On GitHub Actions this is cleanest as the
`postgres:16` service container + `HUB_TEST_PG_BIN` pointing at its binaries, OR install `postgresql-16`
via apt. Confirm the harness's macOS-Homebrew detection doesn't misfire on Linux.

**Copy-paste prompt (Claude):**

> You are working in `vraja-content-hub-latest` (repo `cran001/vraja-content-hub`). Create a GitHub Actions
> workflow `.github/workflows/ci.yml` that runs on push + PR to `main`: `npm ci`, then `typecheck`, `lint`,
> `test:contracts`, `test:fixtures`, `test` (disposable Postgres 16 via a service container — read
> `scripts/test-disposable.mjs` to see how it discovers/inits Postgres and set `HUB_TEST_PG_BIN` if needed),
> `build`, `git diff --check`. Pin Node to 24. Do NOT add secrets, deployment steps, uploads or any
> network calls to external services — tests already blank asset credentials. Do NOT modify source code;
> only add the workflow. Run `npm run typecheck` and `npm run lint` locally to confirm nothing else broke.
> Do not commit or push; leave the file for review.

**Human-only (A):** nothing beyond approving the workflow file. (Repo-level: enable required status checks
on `main` in GitHub settings if you want the gate to be mandatory.)

---

## B. Staging deployment

Follow [DEPLOYMENT-CHECKLIST.md](DEPLOYMENT-CHECKLIST.md) in order. The AI agent can prepare the artifacts;
**humans own credentials, backups, and the actual deploy.**

**What the agent can do:**
- Resolve/assess the 3 remaining `npm audit` medium findings (or write the sign-off note).
- Produce a `.env.example` listing the required vars (values blank).
- Prepare a staging deploy script/README that: provisions an **isolated** Postgres + asset account, runs
  `npm ci` + `npm run migrate` (verify target first — `migrate` reads `.env`), seeds admin via
  `scripts/seed-admin.js` with the `HUB_CONFIRM_ACCOUNT_CREATE=yes` flow, and captures the migration registry
  + read-only inventory BEFORE applying.
- Write a **staging smoke-test script** that runs the `/api/health`, `/api/capabilities`, and every
  `/api/v1/*` route in the "Public smoke tests" table of the checklist, asserting status/shape/JSON
  content-type (not HTML). This becomes a repeatable post-deploy check.

**Copy-paste prompt (Claude):**

> Working in `vraja-content-hub-latest`. Using `docs/DEPLOYMENT-CHECKLIST.md`, produce: (1) a
> `.env.example` with every required/optional server variable and a one-line comment each, no values;
> (2) `docs/STAGING-RUNBOOK.md` — an ordered operator runbook for an isolated staging deploy: provision DB +
> Cloudinary, `npm ci`, migrate (with the "verify target" warning), seed one admin via
> `scripts/seed-admin.js`, capture inventory/backup checkpoints, deploy the reviewed commit, then run the
> public smoke tests. Keep every credential as a placeholder (`<DB_URL>`, `<CLOUDINARY_KEY>`). Mark each
> step HUMAN or AGENT. (3) `scripts/staging-smoke.mjs` that hits every `/api/v1/*` route in the checklist's
> smoke table against a base URL from `HUB_BASE_URL` and fails on HTML/malformed/unexpected status. Do not
> connect to any live service, do not invent a hostname, do not commit secrets. Do not push.

**Human-only (B) — the approval-gated steps, in order:**
1. Confirm the **hosting project, owning account, exact staging + production URLs, DB identity,
   Cloudinary environment.** Never guess from a matching name. The existing
   `https://vraja-content-hub.vercel.app/` in the Android code is a *client reference, not* the target.
2. Provision the isolated staging Postgres + a **staging-only Cloudinary account** (never prod creds).
3. Fill the real values into `.env` (server-side only; keep out of `NEXT_PUBLIC_*`, source, screenshots, logs).
4. Take the **encrypted logical + schema-only** Postgres backup, migration-registry export and asset
   inventory. **Test the restore** into a new isolated DB and compare counts/IDs — a backup with no tested
   restore does not count.
5. Apply unapplied migrations in numeric order with the approved role, in a short **editorial maintenance
   window** (old code is not safe to keep writing across the new publication triggers).
6. Seed the staging admin(s) — explicit operator step, protected env input, never echo the password.
7. Run the smoke script + one authenticated dashboard pass (draft → provenance → reviewed → publish →
   inspect public payload → unpublish → inspect withdrawal/audit; confirm a community account sees only
   contributions).
8. Approve the concrete commit/diff before anything touches staging.
9. Decide the **upload strategy** for staging hosting — server allows 8 MiB/file, 32 MiB/batch, but the
   host's request-body limit may be lower.
10. Keep rollback coherent (app + schema pair; no destructive `down`; restore pre-migration backup to a
    separate DB if needed; retain asset ledger — never bulk-delete).

---

## C. Android integration

Targets [ANDROID-FOLLOW-UP.md](ANDROID-FOLLOW-UP.md). Works in
`/Users/admin/Documents/bhagwanbharose/vrajarealm-android-app-main (1)`. Read that repo's `AGENTS.md`
first and preserve unrelated local changes.

**Sequencing inside C (highest-risk first):**
1. **Shared URL / env config** — replace the two hard-coded Hub URLs
   (`di/NetworkModule.kt:21`, `data/remote/WallpaperRemoteDataSource.kt:30`) with one injected build-env
   value. Keep IP-location/calendar service URLs separate. No debug/staging URL in release.
2. **Canto-aware Room migration** (highest risk) — add non-null normalized canto identity to the unique
   index `(scriptureId, cantoIdentity, chapterNum, verseNum)` (0 for no-canto sources); nullable unique
   columns are insufficient. Explicit Room migration preserving row IDs + FK/bookmarks/read state. Copy
   and swap only with verified counts; no destructive fallback.
3. **Atomic scripture snapshot updates** — hash exact uncompressed UTF-8 bytes before JSON parse; on 409
   discard staged payload only; on 404 mark unavailable; on any failure keep installed version. Single Room
   transaction; separate server text from personal annotations.
4. **Shared parse + reconciliation** — Moshi adapters against the synthetic `docs/fixtures`; keep
   success / successful-empty / unavailable / transport-failure distinct; a failed call never clears Room or
   advances last-success.
5. **Consumers** — categories, darshan, festival events, sponsors, daily verse, quotes, Katha/books,
   calendar/panchang reconciliation. Wire only *explicitly chosen* placements; sponsors never merge into the
   devotional rotation.
6. **Evidence** — Android compile/unit/Room-migration + fixture-parser tests; device/emulator demo on the
   approved Hub revision (real content, refresh/correction, offline, hi/region fallback, India-midnight,
   non-matching-city timing, empty reconciliation, HTTP/HTML failure preservation). Never claim an
   unimplemented placement is "connected."

**Copy-paste prompt (Claude) — one workstream at a time, start with (1)+(2):**

> You are working in the Android repo at
> `vrajarealm-android-app-main (1)`. Follow `docs/ANDROID-FOLLOW-UP.md` (from the Hub repo) for the contract.
> First read this repo's `AGENTS.md` and `git status`; do not touch unrelated dirty changes and do not
> commit/push without being told. Task: (a) introduce a single injected build-environment config for the
> Hub base URL, replacing the two hard-coded URLs in `di/NetworkModule.kt:21` and
> `data/remote/WallpaperRemoteDataSource.kt:30`; keep IP-location/calendar service URLs separate; include the
> env identity in cache keys; never ship debug/staging URLs in release. (b) Add the canto-aware Room
> migration exactly as specified (non-null normalized canto identity, new unique index
> `(scriptureId, cantoIdentity, chapterNum, verseNum)`, copy-and-swap with verified counts, preserve personal
> state, no destructive fallback). Add the regression test: seed two cantos sharing chapter 1/verse 1 with
> separate bookmarks, download a correction to only canto 2, assert both rows/IDs survive. Run
> `./gradlew assembleDebug`, the Room migration unit test, and `git diff --check`. Report baseline failures
> separately. Do not deploy, do not touch Firebase or credentials.

Then repeat that pattern per remaining item (shared parse, each consumer, evidence pass). Each is a focused,
reviewable PR.

**Human-only (C):** the 5 open product decisions the agent *cannot* make —
1. Approved staging/production hostname (feeds the Android env config).
2. Scope-key registry + timing-source precedence.
3. Darshan / festival / sponsor placement choices.
4. Verified English/Hindi source material + translation permissions.
5. Katha source-label / presentation design.
Plus: APK replacement/ship approval, and any Firebase change.

---

## Model + effort recommendation (short form — full answer in chat)

- **Claude model:** use the strongest general-purpose Claude for workstreams B and C (architectural,
  multi-file, high-stakes). Use a fast/cheap Claude tier for CI plumbing and mechanical fixture tests.
- **Effort:** B and C are *high* effort (multi-hour, correctness-sensitive). A (CI) is *low*.
- **Human:** all credentials, backups, approvals, migrations, product decisions, and any
  external/production action stay with you.
