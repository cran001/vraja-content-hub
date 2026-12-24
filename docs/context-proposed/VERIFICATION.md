# Pre-Commit Verification Checklist

Run these before committing any change that touches routes, lib, migrations, or middleware.

## Typecheck

```bash
npm run typecheck
```
Must exit 0 with zero errors. `tsc --noEmit --incremental false`.

## Lint

```bash
npm run lint
```
Must exit 0 with zero warnings. `eslint src scripts tests --max-warnings=0`.

## Tests

```bash
npm test
```
Must pass all tests. Spins up a disposable PG16 cluster. Never touches `.env` or the normal database.

## HTTP Smoke Tests

```bash
npm run test:http
```
Compiled-server HTTP smoke tests. Must pass. This catches `NextRequest` construction bugs that unit tests miss.

## Contract Verification

```bash
npm run test:contracts
```
Validates that route responses match the documented API contract shapes.

## Fixture Verification

```bash
npm run test:fixtures
```
Validates JSON response fixtures against actual route responses. Two exact-byte scripture hashes, canto identity, and 90 unpublished briefs.

## Build

```bash
npm run build
```
Must produce a production build with zero errors. Required for `load:test`.

## No Trailing Whitespace / Line Endings

```bash
git diff --check
```
Must pass. Detects whitespace errors.

## Migration Safety (if migrations changed)

```bash
# 1. Confirm pending migrations
npm run migrate -- --status

# 2. Read each new migration file — confirm it is additive and forward-only

# 3. Confirm no raw SQL in application code bypasses validateMediaPatch() or inTransaction()
grep -rn "INSERT INTO wallpapers\|UPDATE wallpapers\|INSERT INTO books\|UPDATE books" src/app/api/admin/ src/lib/ | grep -v "query(" | grep -v "// "
# Expected: 0 matches outside of the approved route handlers
```

## Auth Safety (if middleware or admin routes changed)

```bash
# Confirm no /api/admin route reads cookies
grep -rn "cookies" src/app/api/admin/
# Expected: 0 matches

# Confirm no client-supplied x-user-* headers reach the database
grep -rn "x-user-id\|x-user-role\|x-user-email" src/app/api/admin/ src/lib/admin.ts | grep -v "headers.delete" | grep -v "headers.set"
# Expected: only header.set() calls in admin.ts (the verified injection points)
```

## Cache Safety (if public routes or media handlers changed)

```bash
# Confirm all public media routes emit Cache-Control headers
grep -rn "publicCacheHeaders\|Cache-Control" src/app/api/v1/ | head -10
# Expected: every public route uses publicCacheHeaders()

# Confirm mutations call invalidatePublicMediaCache()
grep -rn "invalidatePublicMediaCache" src/app/api/admin/
# Expected: all POST/PUT/DELETE handlers for media call it
```

## Upload Safety (if upload handlers changed)

```bash
# Confirm idempotency key validation is present
grep -rn "Idempotency-Key\|idempotency" src/lib/mediaUpload.ts src/app/api/admin/wallpapers/route.ts src/app/api/admin/books/route.ts
# Expected: validation + ledger insert in every upload path
```

## Quick Gate (for non-migration, non-route changes)

```bash
npm run typecheck && npm run lint && npm test
```

At minimum these three must pass before any commit.
