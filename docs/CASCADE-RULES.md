# CASCADE / FK DELETE RULES

**Purpose (audit FIX-015):** Document exactly what happens to each table's rows when a
referenced row is deleted, so operators and the admin UI behave predictably. Every rule
below is enforced **in the database**; the admin API relies on these rules and must never
auto-delete to satisfy a constraint (per `DEPLOYMENT-CHECKLIST.md`).

The two verbs that matter:
- **CASCADE** — the child row is deleted too.
- **RESTRICT** (PostgreSQL's default when `ON DELETE` is omitted) — the parent delete
  **fails** while any child row still points at it. The UI must surface this as "resolve
  dependencies first" instead of forcing a removal.
- **SET NULL** — the child row survives; its reference column is set to `NULL`.

## Table-by-table rules

| Table | Column | References | On delete of parent | Effect |
|---|---|---|---|---|
| `wallpapers.category_id` | → `categories(id)` | | **SET NULL** | Wallpapers keep existing, become uncategorized. |
| `wallpapers.author_id` | → `admins(id)` | | **SET NULL** | Wallpapers keep existing, author tracking cleared. |
| `categories.parent_id` | → `categories(id)` (self) | | **CASCADE** | Deleting a category deletes its whole subtree. |
| `book_pages.book_id` | → `books(id)` | | **CASCADE** | Deleting a book deletes its pages. |
| `books.author_id` | → `admins(id)` | | **SET NULL** | Book survives, author cleared. |
| `scripture_verses.scripture_id` | → `scriptures(id)` | | **CASCADE** | Deleting a scripture deletes its verses. |
| `scriptures.author_id` | → `admins(id)` | | **SET NULL** | Scripture survives, author cleared. |
| `daily_verses.verse_id` | → `scripture_verses(id)` | | **RESTRICT**¹ | **Cannot delete a verse still used by a daily selection.** Recreate/remove the selection first. |
| `daily_verses.author_id` | → `admins(id)` | | **SET NULL** | Daily verse survives, author cleared. |
| `dated_events.author_id` | → `admins(id)` | | **SET NULL** | Event survives, author cleared. |
| `panchang_entries.author_id` | → `admins(id)` | | **SET NULL** | Entry survives, author cleared. |
| `scripture_snapshots.scripture_id` | → `scriptures(id)` | | **RESTRICT** | **Cannot delete a scripture with an immutable published snapshot.** Archive/withdraw instead. |
| `daily_assignments.selection_id` | → `daily_verses(id)` | | **RESTRICT** | **Cannot delete a daily verse still assigned to a day.** Reassign or clear the day first. |
| `media_uploads.actor_id` | → `admins(id)` | | **RESTRICT**² | Upload-ledger rows pin the actor who uploaded them (audit integrity). |
| `editorial_contributions.author_id` | → `admins(id)` | | **RESTRICT**² | A contribution pins its author so drafts cannot be orphaned. |
| `quotes.verse_id` | → `scripture_verses(id)` | | **RESTRICT** | A quote citing a verse blocks verse deletion. |
| `quotes.author_id` | → `admins(id)` | | **RESTRICT**² | Quote pins its author unless reassigned or author deactivated. |

### Footnotes
¹ `daily_verses.verse_id` was created `CASCADE` in `1787356805000`, then **deliberately
replaced with RESTRICT** in `1787356806000` (`content-integrity`) so a verse underpinning a
published daily reflection can never vanish silently.
² `media_uploads.actor_id`, `editorial_contributions.author_id`, and `quotes.author_id` have no explicit
`ON DELETE`, so PostgreSQL applies the default **RESTRICT** (`NO ACTION`). This retains an owner on ledger and quote rows.

## Operator checklist (what the admin UI should enforce)

1. **Deleting a category** — the API returns the full affected subtree before acting
   (`/api/admin/categories` DELETE with `confirm=`). Wallpapers are SET NULL, never deleted.
2. **Deleting a book** — pages CASCADE; there is no independent "delete a page" that must
   be run first. Covers/pages on the asset service are queued to `media_cleanup`, not dropped.
3. **Deleting a scripture** — **blocked by RESTRICT** if it has a published snapshot or any
   verse referenced by a daily selection or quote. The correct path is archive/withdraw,
   not hard delete.
4. **Deleting a daily verse** — **blocked by RESTRICT** while a `daily_assignments` row
   points at it. Reassign the day (review/correction) before removal.
5. **Deleting an admin** — any content `author_id` SET NULLs cleanly; but a ledger
   (`media_uploads`, `editorial_contributions`) or quote/contribution that pins an author
   will RESTRICT. Deactivating (rather than deleting) accounts is the safe default.

## Invariants (never break these)

- No migration or API path may bulk-DELETE to satisfy a CASCADE/RESTRICT. A failed delete
  is a 409 "resolve dependencies first" (`failure()` maps FK errors to 409).
- `scripture_snapshots` is append-only and immutable; withdrawal sets `publication_state`,
  it does not delete snapshot rows.
- `media_cleanup` is a ledger of orphaned assets; its `public_id` rows are the source of
  truth for the CDN cleanup worker, independent of any parent FK.

---
*Generated for audit FIX-015. Source: `migrations/*.js` (FK definitions) and
`src/lib/media.ts` (RESTRICT-dependent delete reporting).*
