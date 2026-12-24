# API Contract Rules

**Load this file when:** touching any route handler, response shape, error envelope, pagination, or the Android client contract.

## Response Envelope

- **Success:** the route returns the documented shape directly (array for lists, object for detail). No wrapper envelope.
- **Error:** `{ message: string, details?: unknown }` with the appropriate HTTP status.
- **Non-2xx is NOT an empty collection.** A failed call must not look like an empty result to the client. The Android client retains cached content and retries.
- **Malformed JSON, network failure, HTML response** → not an empty collection. Client retains cached state.

## Public Route Shapes

| Route | Shape | Notes |
|---|---|---|
| `GET /api/v1/wallpapers` | Array of wallpaper objects | Legacy full-list when no params. Paginated with `?page=`/`?limit=` or `?cursor=`. |
| `GET /api/v1/darshan?date=` | `{ date, timezone, items: [...] }` | Exact India day match. |
| `GET /api/v1/events?date=` | `{ date, timezone, items: [...] }` | Festival artwork. Distinct from `/events/dated`. |
| `GET /api/v1/events/dated?from=&to=` | `{ from, to, items: [...] }` | Calendar records. Inclusive range, max 800 days. |
| `GET /api/v1/sponsors` | Array of sponsor objects | Excluded from devotional collections. |
| `GET /api/v1/wallpaper-categories` | Complete ancestor tree | Includes empty/inactive nodes. `parent_id` links are stable UUIDs. |
| `GET /api/v1/daily-verse?date=&locale=` | `{ id, date, scriptureId, reference, translation, reflection, theme, locale, scheduled, ... }` | |
| `GET /api/v1/scriptures` | Array of catalogue entries | With `contentHash`, `hashAlgorithm`, `version`, `downloadUrl`. |
| `GET /api/v1/scriptures/{id}` | Full body + metadata | With `X-Scripture-Version`, `X-Content-SHA256`, `ETag` headers. |
| `GET /api/v1/stories?locale=&limit=` | Paginated feed | Requires `?locale=`. `X-Next-Cursor` for pagination. |
| `GET /api/v1/quotes/selection?date=&locale=` | Quote object or 404 | Deterministic daily rotation with language fallback. |

## Pagination Contract

- `?page=` and `?limit=` use offset pagination. `page` ≥ 1, `limit` 1–500.
- `?cursor=` uses keyset pagination on `(created_at DESC, id)`. Cursor is base64url-encoded JSON of `{ t, i }`.
- `?cursor=` and `?page=` are mutually exclusive. Both → 400.
- Legacy consumers that send no pagination params get the full legacy list (no `page`/`limit` headers).
- Keyset path returns `X-Next-Cursor`, `X-Has-More`, `X-Limit` headers. Offset path returns `X-Page`, `X-Limit`, `X-Reconciliation`.
- `X-Reconciliation: cursor-page` | `page-only` | `complete-requested-scope` tells the client which pagination model was used.

## Error Codes

| Status | Condition | Android action |
|---|---|---|
| 400 | Bad params, invalid UUID, invalid date, both cursor+page | Retry with corrected params |
| 401 | Missing/invalid JWT (admin only) | Re-authenticate |
| 403 | Insufficient role | Show "no access" |
| 404 | Content unavailable, withdrawn scripture | Remove from display, retain bookmarks |
| 409 | Concurrent edit, FK conflict, duplicate | Retry, refresh, or resolve dependency |
| 422 | Validation failure (publication rules) | Surface error, do not retry |
| 429 | Rate limited | Back off per `Retry-After` header |
| 500 | Internal error | Retain cached content, retry later |
| 503 | Service unavailable (Panchang not configured) | Use bundled fallback |

## Media Mutation Responses

- **Upload (POST):** 201 with `{ upload_id, state, items, message }`. `items` are draft records.
- **Partial update (PUT):** 200 with the full updated record. Omitted fields are preserved (not nulled).
- **Delete (DELETE):** 200 with `{ message, cleanup_pending: true }`. Asset deletion is queued, not immediate.

## Cache Headers on Public Responses

Every public media response must include:
- `Cache-Control: public, s-maxage=..., stale-while-revalidate=...`
- `CDN-Cache-Control`: same value
- `Vercel-CDN-Cache-Control`: same value
- `X-Content-Day: YYYY-MM-DD`
- `X-Content-Timezone: Asia/Kolkata`
- Pagination headers as appropriate (see above)

## Strict Transport

- `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload` on every response.
- `Content-Security-Policy`: no `unsafe-eval` in production. `connect-src 'self' https:`.

## Common Mistakes

| Mistake | Result | Fix |
|---|---|---|
| Returning `{ data: [...] }` wrapper | Android client expects bare array | Return array directly |
| Returning 200 with empty array on error | Android thinks content was deleted | Return proper status code |
| Omitting `X-Content-Day` | Android cannot key cache by day | Always include the header |
| Using offset pagination on keyset-only routes | Inconsistent cursor behavior | Check `cursor` param first, reject both `cursor` + `page` |
| Forgetting `Cache-Tag` on new public routes | Cloudflare purge misses the route | Add tag to `invalidatePublicMediaCache()` paths |
