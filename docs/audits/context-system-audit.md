# Context System Audit — Vraja Content Hub

**Date:** 2026-06-17
**Auditor scope:** All `.md` instruction, context, and handoff files in the workspace root and `docs/`.

---

## Executive Summary

The workspace has **three overlapping "AI index" files** that all repeat the same stack summary and file pointers, plus **eight narrative handoff documents** that are historical artifacts from implementation sessions, not live guardrails. `CLAUDE.md` is the only file actually loaded by AI coding agents — everything else is ignored unless the agent reads it explicitly. The result: agents get a 15-line index, then wing it.

| File | Role (intended) | Role (actual) | Problem |
|---|---|---|---|
| `CLAUDE.md` | Agent prompt | Agent prompt | Reads like an AI-generated index card; mixes tool-batching rules with stack trivia. |
| `.cursorrules` | Cursor agent rules | Stale AI index | **Verbatim duplicate** of CLAUDE.md's index section. Cursor gets no unique guidance. |
| `README.md` | Human onboarding | Default Next.js scaffold | Contains zero repo-specific info. Wasted ~30 lines of human attention. |
| `docs/IMPLEMENTATION-STATUS.md` | Handoff record | Historical narrative | 89 lines of session narrative. Agents reading this to "understand the project" burn 4k+ tokens on dated prose. |
| `docs/QUICK-SUMMARY.md` | Summary | Duplicated implementation record | Duplicates `IMPLEMENTATION-STATUS.md` almost exactly. Same token waste. |
| `docs/PENDING-TASKS.md` | Task tracking | Task log | Contains per-task commentary ("Note: `load:test` ran against the pre-existing `.next` build") that agents cannot act on. |
| `docs/CHANGE-MANIFEST.md` | Change inventory | Static file list | 50-line table of modified files. Already in `git log`. Wasted tokens. |
| `docs/AUTHENTICATION.md` | Auth architecture | Useful | **Keep.** Accurate, concise, concrete. The only handoff doc worth preserving. |
| `docs/API-CONTRACT.md` | API contract | Useful | **Keep.** Defines response shapes, reconciliation rules, and Android contract. High-signal. |
| `docs/CASCADE-RULES.md` | FK rules | Useful | **Keep.** Table-driven, accurate, references exact migrations. |
| `docs/MONITORING.md` | Observability | Useful | **Keep.** Concrete alert thresholds and curl commands. |
| `docs/DEPLOYMENT-CHECKLIST.md` | Deployment gate | Useful but verbose | **Condense.** Has the right content but reads like a session report, not an enforceable checklist. |

---

## What Was Broken

### 1. `CLAUDE.md` mixes behavioral rules with a stack index

Lines 1-4 ("MANDATORY TOOL BATCHING RULE") are behavioral rules for AI agents — appropriate for a system prompt. Lines 5-15 are a human-readable stack map — appropriate for `README.md`. Mixing both means agents load 15 lines of index trivia alongside a behavioral rule, with no enforcement mechanism for the rule itself.

### 2. `.cursorrules` is a verbatim duplicate of the CLAUDE.md index

Same 11 lines, same file pointers. Cursor users get zero additional guidance. If the stack changes, both files must be updated or they drift.

### 3. `README.md` is the default `create-next-app` scaffold

Contains `yarn dev`, `pnpm dev`, `bun dev` options that are not in `package.json`. No mention of the actual stack, test commands, or database setup.

### 4. Five docs are historical session artifacts, not guardrails

`IMPLEMENTATION-STATUS.md`, `QUICK-SUMMARY.md`, `PENDING-TASKS.md`, `CHANGE-MANIFEST.md`, and `PANCHANG-INTEGRATION-REPORT.md` describe completed work. They do not prevent mistakes. An agent reading them to "understand the project" wastes context on prose like "Preserved 91 pre-existing uncommitted files untouched" and "**Implementation Complete** ✅".

### 5. No domain-specific guardrails exist for common mistakes

The repo has documented conventions that agents have no way to discover from `CLAUDE.md`:
- Every admin mutation must run inside `inTransaction(..., actorId)` for audit trail
- Public media mutations use `validateMediaPatch()` which silently drops unknown fields
- `publicMedia()` distinguishes `cursor` vs `page` params — they are mutually exclusive
- Uploads require an `Idempotency-Key` header; missing it returns 400, not a silent retry
- `DATABASE_URL` uses `postgres://` by default — `sslmode` is absent (found in the backend hardening audit)
- The `hub_publication()` trigger synchronizes `is_active` and `publication_state` — setting one changes the other
- `content_audit` rows store `actor_id` from `hub.actor_id` session var; outside `inTransaction` this is `null`

None of these are enforced by CLAUDE.md. Agents discover them by reading code and making mistakes.

### 6. Verified commands are scattered across docs

`package.json` defines `npm run typecheck`, `npm run lint`, `npm test`, etc. But `DEPLOYMENT-CHECKLIST.md` also lists them, `IMPLEMENTATION-STATUS.md` lists them, `PENDING-TASKS.md` lists them, and `QUICK-SUMMARY.md` lists them. Four sources of truth for the same commands.

### 7. Missing: backend API contract enforcement

`docs/API-CONTRACT.md` describes response shapes and reconciliation rules for the Android client. But there is no enforcement mechanism: no schema test that validates actual route responses match the contract, no CI gate. The contract is prose — agents (and humans) drift from it.

### 8. Missing: migration safety guardrails

`migrations/` contains forward-only migrations that intentionally reject `down()` with `throw new Error(...)`. An agent running `npm run migrate` without checking pending migrations can corrupt a production database. There is no pre-migration checklist in CLAUDE.md.

### 9. `next.config.ts` is empty

```typescript
const nextConfig: NextConfig = { /* config options here */ };
export default nextConfig;
```

The repo has no body-size limits, no redirect rules, no image-domain allowlist, and no CSP nonce support documented. Agents cannot discover what IS configured because nothing is.

### 10. `.claudeignore` and `.cursorignore` are identical and incomplete

Both contain the same 6 entries. Neither excludes `.env`, `scripts/seed-admin.js`, `migrations/` (legitimate to ignore for non-database agents, but not for infrastructure agents), or `docs/audits/` (legitimate workspace data).

---

## Missing Guardrails (by domain)

| Domain | Missing Rule | Risk |
|---|---|---|
| **Database** | Pre-migration check: never run `migrate` against prod without backup + approved migration list | Accidental schema corruption |
| **Database** | `inTransaction(..., actorId)` required for all mutations | Audit trail loses operator identity |
| **Media upload** | `Idempotency-Key` header required for all upload endpoints | Duplicate assets on retry |
| **Media validation** | Only `validateMediaPatch()` writes to `wallpapers` — raw SQL bypasses sponsor/content_type coupling | Inconsistent data |
| **Cache** | `revalidatePath()` only covers Vercel; Cloudflare needs tag purge (documented in `docs/audits/backend-hardening-plan.md` but not in CLAUDE.md) | Stale CDN content after edits |
| **Auth** | `/api/admin/*` never reads cookies (only Bearer) — but no test enforces this | CSRF regression if a future agent adds cookie auth |
| **Response contract** | Public routes must return arrays (not objects) for list endpoints — `API-CONTRACT.md` says this, no test enforces it | Android client breakage |
| **ARM64 / OOM** | Max 20 files × 10 MiB per upload; container memory limit 384 MiB — unbounded concurrency OOMs | Container crash on upload burst |
| **Rate limiting** | `UPSTASH_REDIS_REST_URL` must be set in production; in-memory fallback is per-instance and insufficient | Distributed rate-limit bypass |

---

## Proposed File Structure

```
CLAUDE.md                          # Root: 30-line high-signal rules + verified commands + pointers
docs/context/
  auth-rules.md                    # Two-token pattern, actor_id, admin role enforcement
  media-rules.md                   # Upload idempotency, validation, sponsor/content coupling, ARM64 limits
  cache-rules.md                   # Vercel + Cloudflare invalidation contract
  db-rules.md                      # Migration safety, connection pool, read replica, audit trigger
  api-contract-rules.md            # Response shapes, error envelope, pagination contract
  android-contract.md              # Response shapes the Android client depends on (from API-CONTRACT.md)
```

---

## Design Principles

1. **CLAUDE.md is the entry point, not the encyclopedia.** ≤40 lines. Behavioral rules only. Everything else is a pointer.
2. **Domain files are loaded by need, not by default.** An agent editing media routes reads `media-rules.md`. An agent touching migrations reads `db-rules.md`. An agent never needs `android-contract.md`.
3. **Every rule is concrete and enforceable.** No "should consider" language. Either a command verifies it or a test enforces it.
4. **No duplicate content.** Stack info lives in `CLAUDE.md` only. Domain rules reference the root for shared commands.
5. **No historical narrative.** Implementation status, change manifests, and session logs live in `docs/history/` (not `docs/context/`) and are never loaded by agent context.
