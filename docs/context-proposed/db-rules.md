# Database & Migration Rules

**Load this file when:** touching migrations, database schema, pool config, audit triggers, or raw SQL queries.

## Migration Safety

1. **Never run `npm run migrate` without:** (a) an approved migration list, (b) a fresh `pg_dump` backup, (c) a verified restore target, (d) inspection of pending migration SQL.
2. **All new migrations are forward-only.** `exports.down = () => { throw new Error('...'); }`. Rollback = restore from backup.
3. **Migration order is numeric by filename timestamp.** Do not rename or reorder existing migrations.
4. **Apply in sequence:** run `npm run migrate` against the target database. Verify with `SELECT * FROM pgmigrations ORDER BY version;`.
5. **Never auto-delete rows to satisfy a CASCADE/RESTRICT constraint.** A failed delete is a 409 "resolve dependencies first" — surface it to the operator.

## Current Migration Sequence

| Migration | Purpose |
|---|---|
| 1752082940572 | Admin accounts |
| 1752154786479 | Wallpapers |
| 1752200000000 | Categories |
| 1752200001000 | Media schedules |
| 1752200002000 | Account roles |
| 1787356800000 | Books |
| 1787356801000 | Book pages |
| 1787356802000 | Dated events |
| 1787356803000 | Scriptures |
| 1787356804000 | Scripture verses |
| 1787356805000 | Daily selections |
| **1787356806000** | **Content integrity, audit trigger, publication state, media metadata/ledger** |
| **1787356807000** | **Editorial contracts** |
| **1787356808000** | **Stories, quotes** |
| **1787356809000** | **Panchang integration** |
| **1787356810000** | **Fix admin roles** |
| **1787356811000** | **Panchang entries table** |
| **1787356812000** | **Allow direct admin publish (publication trigger update)** |
| **1787356813000** | **Performance indexes** |
| **1787356814000** | **Enhanced media cleanup** |

## Connection Pool (`src/lib/db.ts`)

- `pool`: primary write pool. `max: 10` default (configurable via `DB_POOL_MAX` env var, hard ceiling 20). `idleTimeoutMillis: 30_000`.
- `readPool`: optional read replica (`DATABASE_READ_URL`). `max: 10`. Used only by `readQuery()`.
- `query()`: uses `transaction.getStore() ?? pool` — inside a transaction, routes to the transaction client. Outside, routes to primary.
- `readQuery()`: inside a transaction → transaction client (consistency). Outside → read replica if configured, else primary.
- `inTransaction(handler, actorId)`: `BEGIN ISOLATION LEVEL REPEATABLE READ`. Sets `hub.actor_id` for audit trigger. Auto-rollback on non-2xx `Response` result or exception.

## Audit Trigger (`hub_audit()`)

- Fires `AFTER INSERT OR UPDATE OR DELETE` on all audited tables.
- Reads `hub.actor_id` from session config. **This must be set** — otherwise the trigger raises an exception.
- Only set inside `inTransaction(handler, actorId)`.
- Stores `before_data` and `after_data` as JSONB. Audit rows survive content deletion.
- Does NOT store passwords, JWTs, or request headers.

## Publication Trigger (`hub_publication()`)

- Fires `BEFORE INSERT OR UPDATE` on editorial tables.
- Synchronizes `is_active` and `publication_state`. Setting one changes the other.
- Editing a `review` record without changing `publication_state` → back to `draft`.
- Increments `revision` on every update.

## CASCADE / FK Rules (summary)

| Parent table | Child column | On delete |
|---|---|---|
| `categories.parent_id` → `categories.id` | CASCADE | Deleting a category deletes its subtree |
| `book_pages.book_id` → `books.id` | CASCADE | Deleting a book deletes its pages |
| `scripture_verses.scripture_id` → `scriptures.id` | CASCADE | Deleting a scripture deletes its verses |
| `wallpapers.category_id` → `categories.id` | SET NULL | Wallpapers become uncategorized |
| `daily_verses.verse_id` → `scripture_verses.id` | RESTRICT | Cannot delete a used verse |
| `scripture_snapshots.scripture_id` → `scriptures.id` | RESTRICT | Cannot delete a scripture with a snapshot |
| `daily_assignments.selection_id` → `daily_verses.id` | RESTRICT | Cannot delete a verse still assigned |
| All `author_id` → `admins.id` | SET NULL or RESTRICT | See `docs/CASCADE-RULES.md` for exact behavior |

Full details: `docs/CASCADE-RULES.md`.

## Pre-Migration Checklist

```bash
# 1. Backup
docker compose exec db pg_dump -U $POSTGRES_USER -d $POSTGRES_DB --format=custom --compress=9 > backup.dump

# 2. Inspect pending migrations
npm run migrate -- --status

# 3. Read each pending migration file before applying
# 4. Verify restore target
docker compose exec db pg_restore -l backup.dump | head -5

# 5. Apply
npm run migrate

# 6. Verify
docker compose exec db psql -U $POSTGRES_USER -d $POSTGRES_DB -c "SELECT * FROM pgmigrations ORDER BY version;"
```

## Common Mistakes

| Mistake | Result | Fix |
|---|---|---|
| Running `migrate` without backup | Unrecoverable schema change | Always pg_dump first |
| Setting `hub.actor_id` outside `inTransaction()` | Trigger raises exception | Always use `inTransaction(handler, actorId)` |
| Writing raw SQL to audited tables | `actor_id` is null, audit gap | Use the route handler + OR |
| Forgetting `FOR UPDATE` in ledger reads | Race condition on upload state | Always lock ledger rows in upload path |
| Assuming `down()` migrations work | They throw — rollback requires backup | Never use `--dry-run` as a safety net |
