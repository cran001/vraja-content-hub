# Cache & CDN Rules

**Load this file when:** touching response headers, cache invalidation, Cloudflare, CDN upload endpoints, or public route handlers.

## Two-Layer Cache

The app has two independent cache layers that must be invalidated together:

1. **Vercel Edge** — purged by `revalidatePath(path)` from `next/cache`.
2. **Cloudflare Edge** — purged by `Cache-Tag` via Cloudflare API when `CLOUDFLARE_ZONE_ID` + `CLOUDFLARE_API_TOKEN` are configured.

Both must fire on every content mutation. One without the other leaves stale content at the other layer.

## Cache-Tag Headers

Every public media response must emit `Cache-Tag`:

```
Cache-Tag: media-wallpapers, media-darshan, media-events, media-sponsors, media-categories, day-YYYYMMDD
```

The `day-` tag enables date-scoped purges. The `media-` tag enables full-category purges.

## Invalidation Contract

`invalidatePublicMediaCache()` in `src/lib/cache.ts` is the single entry point:
- Calls `revalidatePath()` for all five public media routes (Vercel).
- Calls `https://api.cloudflare.com/client/v4/zones/${ZONE_ID}/purge_cache` with `tags: [...]` (Cloudflare), with 5s timeout, fail-open (log + continue).
- Called on: POST upload, PUT metadata update, DELETE media, category tree changes.

## Public Cache Headers

From `publicCacheHeaders(kind)` in `src/lib/cache.ts`:

| Content type | s-maxage | stale-while-revalidate |
|---|---|---|
| `darshan` | Until IST midnight | 3600s |
| `events` | 3600s | 43200s |
| `wallpapers`, `sponsors`, `categories` | 3600s | 86400s |

All public media routes also send `CDN-Cache-Control` and `Vercel-CDN-Cache-Control` with identical values. Do not set conflicting `Cache-Control` on mutation endpoints.

## CORS + Cache Interaction

- `Access-Control-Allow-Origin` is set per-request based on `CORS_ORIGINS` env (off by default).
- `Vary: Origin` is always sent with CORS responses. Without it, a shared CDN node can serve one origin's CORS headers to another.
- Verify that no intermediate proxy strips `Vary`. In Cloudflare: Transform Rule to preserve `Vary: Origin`.

## No-Store Zones

- `/api/health` — always `Cache-Control: no-store`.
- Editorial mutation endpoints — no caching.
- `/api/admin/*` — never cached (Bearer auth, not public).

## Staleness Window

With `s-maxage=3600` + `stale-while-revalidate=86400`, a client can see stale content for up to 1 hour after a mutation while the CDN serves stale content from its edge cache. After 1 hour, the CDN revalidates with origin. After 1h + 24h, the CDN serves a guaranteed fresh response.

**For same-day content edits (e.g., changing today's wallpaper):** The invalidation via `revalidatePath()` + `Cache-Tag` purge bypasses `s-maxage` and forces an immediate fetch from origin. This is why both layers must fire.

## Common Mistakes

| Mistake | Result | Fix |
|---|---|---|
| Calling only `revalidatePath()` | Cloudflare still serves stale | Also purge by `Cache-Tag` |
| Setting `Cache-Control: public` on admin routes | Bearer auth headers cached at edge | Never cache authenticated routes |
| Omitting `Vary: Origin` | CORS headers leak across origins | Always send `Vary: Origin` with CORS |
| Using `*` for `CORS_ORIGINS` in production | Any site can call the API from browser | Use exact origins only |
