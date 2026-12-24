# Auth Rules

**Load this file when:** touching login, JWT, middleware, admin routes, or session handling.

## Two-Token Pattern

1. **HttpOnly cookie (`admin_token`)** — browser navigation to `/dashboard/*`. Set on login with `httpOnly: true, sameSite: 'lax', secure: production-only, maxAge: 3600`. Never read by `/api/admin/*`.
2. **Bearer token (`Authorization: Bearer <jwt>`)** — all `/api/admin/*` API calls. Browsers never attach this automatically → immune to classic CSRF.

## Login Flow (`src/app/api/auth/login/route.ts`)

- Rate limit: 10 attempts per IP per 15 min (`checkRateLimit('login', ip, 10, 15_000)`).
- Constant-time bcrypt compare: always runs `bcrypt.compare` against a precomputed dummy hash when no account matches. Prevents email enumeration.
- JWT: `jwt.sign({ userId, email }, JWT_SECRET, { expiresIn: '1h' })` using `jsonwebtoken` library (NOT jose — middleware uses jose for verification, login uses `jsonwebtoken`). Both must verify the same HS256 secret.
- JWT_SECRET must be ≥32 chars in production (enforced in `src/lib/db.ts`).

## Middleware Verification (`src/middleware.ts`)

- `/dashboard/*` reads `admin_token` cookie → verifies JWT → redirects to `/` on failure. Deletes cookie on failure.
- `/api/admin/*` reads `Authorization: Bearer` → verifies JWT → strips client-supplied `x-user-id`, `x-user-role`, `x-user-email` → injects verified claims.
- `/api/v1/*` applies CORS (when origin is allowlisted) + rate limit (120 req/min per IP).

## Admin Guard (`src/lib/admin.ts`)

- `withAdmin(handler, allowCommunity, transactional)` wraps every admin route handler.
- Calls `account(req)` which re-verifies the JWT and reloads the account from PostgreSQL by UUID.
- Role check: `super_admin` can do everything. `community_admin` only when `allowCommunity=true`.
- Rebuilds `NextRequest` from URL/stream — do NOT clone the incoming `Request` object directly (causes 500 in compiled server).
- `inTransaction(handler, actorId)` is the default. Set `transactional=false` only for read-only routes that don't need audit identity.

## Accounts Table

- Roles: `super_admin` | `community_admin`. No other roles exist. Unknown/missing role → 403.
- `community_name` is display-only. It does NOT grant tenant privileges.
- Account provisioning is manual via `npm run seed:admin` with required env vars. No auto-provisioning endpoint.

## Common Mistakes

| Mistake | Result | Fix |
|---|---|---|
| Reading cookies in `/api/admin/*` | CSRF vulnerability | Use Bearer only |
| Trusting `x-user-role` from client | Privilege escalation | Middleware strips and re-injects from JWT |
| Cloning `req` instead of rebuilding `NextRequest` | 500 in compiled server | Use `new NextRequest(req.url, {method, headers, body, duplex})` |
| Omitting `actorId` in `inTransaction()` | `hub.audit` raises exception | Always pass `req.headers.get('x-user-id')` |
| Short JWT_SECRET (<32 chars) | Rejected in production | Use 32+ random chars |
