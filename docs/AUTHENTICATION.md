# Authentication & CSRF Protection Architecture

## Two-Token Pattern

Vraja Content Hub intentionally separates browser page-navigation authentication from admin API mutation authentication:

1. **HttpOnly Cookie (`admin_token`)**
   - **Used by:** `/dashboard/*` Next.js page routes via `src/middleware.ts`.
   - **Never used by:** `/api/admin/*` routes.
   - Set with `httpOnly: true`, `sameSite: 'lax'`, `secure: process.env.NODE_ENV === 'production'`, `maxAge: 3600`.

2. **Bearer Token (`Authorization: Bearer <jwt>`)**
   - **Used by:** All `/api/admin/*` API routes via `src/middleware.ts` and `withAdmin()` in `src/lib/admin.ts`.
   - Immune to classic cross-site form/cookie CSRF because browsers never attach `Authorization` headers automatically.

## Defense in Depth

- **Edge verification (`src/middleware.ts`):** Verifies the HS256 JWT on `/api/admin/*`, strips any client-supplied `x-user-id`, `x-user-role`, and `x-user-email` headers, and injects verified `x-user-id` and `x-user-email`.
- **Database role reload (`src/lib/admin.ts`):** Every `withAdmin()` handler re-verifies the Bearer token and reloads the account's live `role` (`super_admin` or `community_admin`) from PostgreSQL so revoked or demoted accounts are blocked immediately.
- **Constant-time login (`src/app/api/auth/login/route.ts`):** Always executes `bcrypt.compare` (using a precomputed dummy hash when no account matches) and enforces per-IP rate limiting to prevent email enumeration and brute-force attacks.

## Verification

Confirm no `/api/admin/*` route reads cookies:

```bash
grep -rn "cookies" src/app/api/admin/
# Expected: no matches
```
