# Android Client Contract

**Load this file when:** the Android repo references this Hub, or when changing response shapes that Android consumes.

## Inviolable Rules

1. **Never change a public response shape without updating `openapi.json` and notifying the Android team.**
2. **Empty 200 means genuinely no content.** It must not be returned for errors, failures, or permission denials.
3. **Response failure ≠ content deletion.** A failed API call must not clear Room or advance a sync marker.
4. **Cache identity = endpoint + date + type/category + pagination params.** Device timezone changes do not redefine the editorial day (always `Asia/Kolkata`).
5. **Stable IDs never change.** `id`, `category_id`, `parent_id`, `verse_id`, `selection_id` are permanent UUID references.
6. **Language is explicit.** `locale` is the requested BCP-47 locale. `selectedLocale` / `fallback` in the response tells the client what was actually returned. "Hindi" means Hindi — never label English text as Hindi.

## Route-by-Route Android Contract

### Wallpapers (`/api/v1/wallpapers`)

- Array of objects with `id`, `name`, `content_type`, `category_id`, `category_name`, `publication_state`, `is_active`, `visible_date`, `expires_on`, `locale`, `description`, `deity`, `temple`, `location`, `credit`, `source_name`, `source_url`, `rights_status`, `alt_text`, `image_width`, `image_height`, `crop`, `placement_eligibility`.
- `content_type`: `wallpaper` | `darshan` | `event` | `sponsor`.
- `placement_eligibility`: array describing which placements this item is eligible for. For sponsors: `['sponsor']`. For ordinary wallpapers: `['wallpaper']`.
- **Sponsors never appear in devotional wallpaper/Darshan/Katha rotations.** They have their own explicit placement.
- Pagination: `?page=`/`?limit=` (offset) or `?cursor=` (keyset). `X-Next-Cursor`, `X-Has-More`, `X-Page`, `X-Limit`, `X-Reconciliation` headers.

### Categories (`/api/v1/wallpaper-categories`)

- Complete flat ancestor tree. Every node has `id`, `name`, `parent_id`, `level`, `is_active`, `is_selectable`, `sort_order`, `active_wallpaper_count`.
- `is_active` reflects the effective ancestor activity (all ancestors must be active).
- `active_wallpaper_count` includes eligible ordinary wallpapers in the whole subtree. **Sponsors are excluded.**
- Empty active categories have count zero.
- `is_selectable` is additionally false when any ancestor is inactive.
- Tree pagination is unsupported — returns 400.

### Daily Verse (`/api/v1/daily-verse?date=&locale=`)

- `{ id, date, scriptureId, scriptureTitle, reference, canto, chapter, verse, sanskrit, transliteration, translation, reflection, theme, locale, scheduled, ... }`
- `scheduled: true` when the selection is a frozen assignment. `scheduled: false` when it is a pool selection.
- `translation` is the reflection translation, not the verse translation. Keep `sanskrit`, `transliteration`, `translation` (verse), and `reflection` as separate fields.
- Response includes `contentRevision` and `assignmentRevision`. Incrementing `assignmentRevision` means the frozen assignment changed. Incrementing `contentRevision` means the verse source changed.

### Darshan (`/api/v1/darshan?date=`)

- `{ date, timezone, items: [...] }`
- Darshan is eligible only on its exact `visible_date` (inclusive, Asia/Kolkata). No range eligibility.
- `timezone: "Asia/Kolkata"` always.

### Events (`/api/v1/events?date=`)

- Festival artwork envelope. Distinct from `/events/dated` (calendar records).
- `{ date, timezone, items: [...] }`

### Events Dated (`/api/v1/events/dated?from=&to=`)

- Inclusive range, max 800 days.
- `{ from, to, items: [...] }` with `id`, `title`, `event_date`, `type`, `applicability`, `scope_key`, `cancelled`, `timingWithheld`, `location`, `timezone`.
- `cancelled: true` means the Hub record is withdrawn. Android should remove it from display.
- `timingWithheld: true` means timing is not available for the requested location/timezone. Use the location-aware engine instead.
- Multiple events on the same day are valid. Do not deduplicate.

### Scriptures

- Catalogue (`/api/v1/scriptures`): `id`, `title`, `source`, `sourceUrl`, `translator`, `edition`, `provenance`, `rights_status`, `contentHash`, `hashAlgorithm`, `version`, `downloadUrl`, `verse_count`, `canto_aware`.
- Body (`/api/v1/scriptures/{id}?version=&hash=`): bare verse array with `canto`, `chapter`, `verse`, `sanskrit`, `iast`, `translation`, `translation_locale`, `source`.
- `X-Scripture-Version`, `X-Content-SHA256`, `ETag` headers describe the actual body.
- Stale `version`/`hash` URL → 409. Withdrawn scripture → 404.

### Stories (`/api/v1/stories?locale=&limit=`)

- Paginated feed. `?locale=` required. `X-Next-Cursor` for pagination.
- Each item: `id` (same as book ID), `title`, `summary`, `locale`, `published_on`, `reading_time_minutes`, `cover_url`, `themes`, `references`.
- Subsequent pages must preserve `locale` and `limit`. Changes during pagination → 409.

### Quotes (`/api/v1/quotes/selection?date=&locale=`)

- Deterministic daily rotation with language fallback (requested → base → English).
- Types: `exact_quote`, `translated_scripture`, `original_reflection`.
- `eligibility`: `{ lock_screen: boolean, theme: string }`.
- Withdrawn linked sources → excluded from selection, not substituted.

## Cache & Reconciliation

- **Successful complete response** may withdraw remote content for that scope only. It cannot delete bookmarks, notes, read progress, or bundled content.
- **Partial page never authorizes deletion.** Android must have every page of a snapshot before removing old content.
- **Detail 404 means unavailable**, not permission to erase personal state.
- **No sync telemetry.** The Hub does not track device sync status. Android must implement its own ownership-aware cache behavior.
- **Revalidate at:** India midnight, app foreground, manual refresh. Cache key includes endpoint, date, type/category, and pagination params.
