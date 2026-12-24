# Media & Upload Rules

**Load this file when:** touching wallpapers, books, events, sponsors, uploads, CDN, or cleanup endpoints.

## Upload Contract

- **Idempotency-Key required:** `Idempotency-Key` header (8-100 chars: `[a-zA-Z0-9_-]`). Missing → 400. Replay with different content → 409.
- **Ledger-first:** `media_uploads` row is inserted BEFORE CDN upload starts. If the process crashes after upload but before DB commit, the ledger row stays in `pending` state and assets can be recovered.
- **Deterministic asset IDs:** `vraja-hub/{actor}/{key}/{index}` — same key + actor always produces the same public IDs.
- **Concurrency:** max 20 files, 32 MiB total per batch. On ARM64 (384 MiB container), unbounded `Promise.all()` on 20 × 10 MiB files OOMs. Use `p-limit` with concurrency ≤3.

## Validation Gate

All media mutations must pass through `validateMediaPatch(input, previous)` from `src/lib/media.ts`:
- **Field allowlist:** only known fields are accepted. Unknown fields → 400.
- **Content-type coupling:** `is_sponsor=true` requires `content_type='sponsor'`. Sponsors can never be `lock_screen_eligible`.
- **Date rules:** `expires_on` is exclusive (must be after `visible_date`). `visible_date` is inclusive for ordinary media, exact-match only for Darshan.
- **Nullable fields:** setting a nullable field to `null` clears it. Omitting a field preserves the previous value. These are different operations.

## Content-Type Enforcement

The `hub_publication()` database trigger synchronizes `is_active` and `publication_state`:
- `publication_state='published'` → `is_active=true` (always)
- `is_active=true` → `publication_state='published'`
- Editing a `review` record without changing `publication_state` → back to `draft`
- **Do not set both independently.** The trigger will override your choice.

## CDN Upload (`src/lib/cdnUpload.ts`)

- **Outbound only:** The Hub calls the Oracle VPS upload API with `Authorization: Bearer ${CDN_UPLOAD_SECRET}`.
- **Binary signature validation:** Every file is checked for actual magic bytes (JPEG FFD8, PNG 89504E47, WebP RIFF/WEBP, GIF87a/GIF89a, AVIF ftyp). Declared MIME type must match detected type.
- **Max file size:** 10 MiB per file.
- **Response validation:** CDN must return `{ url: "https://..." }`. Malformed response → 502.

## Cleanup (`/api/admin/media-cleanup`)

- Cleanup is explicit and reference-checked. It queries all referencing tables before deleting.
- Failed uploads leave `media_cleanup` rows with reason `upload_failed` or `interrupted_upload_recovery`.
- `gateway.destroy()` is a no-op for static CDN assets (Caddy serves immutable files). DB ledger row removal is the cleanup signal.
- Pending uploads older than 15 minutes can be queued for recovery via `POST /api/admin/media-cleanup`.

## Cache Identity

- Public media cache key = endpoint + date + content_type + category_id + page/limit OR cursor.
- Cache headers: `s-maxage=3600`, `stale-while-revalidate=86400` for most routes. Darshan uses `s-maxage` until IST midnight.
- On mutation: `invalidatePublicMediaCache()` calls `revalidatePath()` for all five public media routes AND purges Cloudflare by tag when zone credentials are configured.

## Common Mistakes

| Mistake | Result | Fix |
|---|---|---|
| Skipping `validateMediaPatch()` | Inconsistent data, missing fields, broken sponsor/content coupling | Always validate before DB write |
| Setting `is_active` without `publication_state` | Trigger overrides your choice | Set both, or let trigger handle it |
| Omitting `Idempotency-Key` | 400 on upload | Always include the header |
| Unbounded `Promise.all()` for buffers | OOM on ARM64 | Use `p-limit` with concurrency 3 |
| Direct SQL INSERT to `wallpapers` | Bypasses trigger, validation, audit | Use the route handler + `validateMediaPatch()` |
