import { readQuery } from './db';
import { ApiError, indiaDate, pageNumber, uuid, UUID } from './api';
import { isSupportedLocale } from './dailyVerses';

/**
 * FIX-016 — keyset cursor for the story feed. The cursor carries the last row's
 * (sort_order, published_on, id) key plus the snapshot it was issued under, so a cursor
 * issued against a changed feed is rejected (409) instead of silently resuming from a
 * moved position.
 */
interface StoryCursor { sortOrder: number; publishedOn: string; id: string; snapshot: string }
export function encodeStoryCursor(cursor: StoryCursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}
export function parseStoryCursor(value: string): StoryCursor {
  let parsed: unknown;
  try { parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')); }
  catch { throw new ApiError(400, 'Invalid cursor.'); }
  const c = parsed as Partial<StoryCursor> | null;
  if (!c || typeof c.snapshot !== 'string' || !c.snapshot || typeof c.id !== 'string' || !UUID.test(c.id)
    || typeof c.sortOrder !== 'number' || !Number.isInteger(c.sortOrder) || typeof c.publishedOn !== 'string' || !c.publishedOn) {
    throw new ApiError(400, 'Invalid cursor.');
  }
  return { sortOrder: c.sortOrder, publishedOn: c.publishedOn, id: c.id, snapshot: c.snapshot };
}

interface StoryRow {
  id: string;
  title: string; title_hi: string | null;
  summary: string | null; summary_hi: string | null;
  story_body: string | null; story_body_hi: string | null;
  cover_url: string | null; themes: unknown; deities: unknown; scripture_references: unknown;
  revision: number | string; published_on: string; sort_order: number; updated_at: unknown;
  source_name: string | null; source_url: string | null; provenance: string | null; rights_status: string | null;
}

/** Maps one book row to the public feed/detail payload, with the honest per-language fallback. */
async function storyItem(row: StoryRow, locale: string, id?: string) {
  const hi = locale.split('-')[0] === 'hi' && row.title_hi && row.summary_hi && row.story_body_hi;
  const body = hi ? row.story_body_hi : row.story_body;
  const item = {
    id: row.id, bookId: row.id, title: hi ? row.title_hi : row.title, summary: hi ? row.summary_hi : row.summary,
    body: id ? body : undefined, locale: hi ? 'hi' : 'en', requestedLocale: locale, languageFallback: (hi ? 'hi' : 'en') !== locale,
    coverUrl: row.cover_url, themes: row.themes, deities: row.deities, scriptureReferences: row.scripture_references,
    readingMinutes: Math.max(1, Math.ceil(String(body ?? '').split(/\s+/).length / 180)), readingDurationEstimated: true,
    version: row.revision, publishedOn: row.published_on, sortOrder: row.sort_order, updatedAt: row.updated_at,
    source: row.source_name, sourceUrl: row.source_url, provenance: row.provenance, rightsStatus: row.rights_status,
    pages: id ? (await readQuery('SELECT id,page_number,title,title_hi,body_text,body_text_hi,image_url,thumbnail_url FROM book_pages WHERE book_id=$1 AND is_active ORDER BY page_number,id', [id])).rows.map((page: Record<string, unknown>) => {
      const translated = locale.split('-')[0] === 'hi' && Boolean(page.title_hi && page.body_text_hi);
      return {
        id: page.id, page_number: page.page_number, title: translated ? page.title_hi : page.title,
        body_text: translated ? page.body_text_hi : page.body_text, image_url: page.image_url, thumbnail_url: page.thumbnail_url,
        locale: translated ? 'hi' : 'en', languageFallback: (translated ? 'hi' : 'en') !== locale,
      };
    }) : undefined,
  };
  return item;
}

export async function storyFeed(params: URLSearchParams, id?: string) {
  if (id) uuid(id);
  const locale = params.get('locale') ?? 'en';
  if (!isSupportedLocale(locale)) throw new ApiError(400, 'Invalid locale.');
  const limit = pageNumber(params.get('limit'), 20, 100);
  const cursorParam = params.get('cursor');
  const useCursor = cursorParam !== null && !id;
  if (useCursor && (params.has('page') || params.has('snapshot'))) throw new ApiError(400, 'Use either cursor or page/snapshot, not both.');
  const revision = (await readQuery("SELECT COALESCE(max(id),0)::text AS revision FROM content_audit WHERE entity_type IN ('books','book_pages')")).rows[0].revision;
  const snapshot = `${indiaDate()}:${revision}:${locale}:${limit}`;
  const keyset = useCursor && cursorParam ? parseStoryCursor(cursorParam) : null;
  if (keyset && keyset.snapshot !== snapshot) throw new ApiError(409, 'Feed changed since this cursor was issued. Restart pagination and retain cached content.');

  if (!useCursor) {
    // Legacy page/snapshot path — unchanged semantics.
    const page = pageNumber(params.get('page'), 1);
    if ((page > 1 && !params.get('snapshot')) || (params.has('snapshot') && params.get('snapshot') !== snapshot)) {
      throw new ApiError(409, 'Feed changed or snapshot is missing. Restart pagination and retain cached content.');
    }
    const rows = (await readQuery(`SELECT * FROM books WHERE is_story AND is_active AND publication_state='published'
      AND published_on<=$1::date AND ($2::uuid IS NULL OR id=$2) ORDER BY sort_order,published_on DESC,id LIMIT $3 OFFSET $4`,
    [indiaDate(), id ?? null, id ? 1 : limit + 1, id ? 0 : (page - 1) * limit])).rows as unknown as StoryRow[];
    if (id && !rows.length) throw new ApiError(404, 'Story unavailable. Retain bookmark and reading state.');
    const items = [];
    for (const row of rows.slice(0, limit)) items.push(await storyItem(row, locale, id));
    return id ? items[0] : { items, page, limit, hasMore: rows.length > limit, snapshot, cursor: null, reconciliation: 'complete-only-after-all-pages' };
  }

  // Keyset cursor path matching ORDER BY sort_order ASC, published_on DESC, id ASC.
  const values: unknown[] = [indiaDate()];
  const keysetSql = keyset
    ? (() => {
        values.push(keyset.sortOrder, keyset.publishedOn, keyset.id);
        return 'AND (sort_order > $2 OR (sort_order = $2 AND published_on < $3::date) OR (sort_order = $2 AND published_on = $3::date AND id > $4::uuid))';
      })()
    : '';
  values.push(limit + 1);
  const rows = (await readQuery(`SELECT * FROM books WHERE is_story AND is_active AND publication_state='published'
    AND published_on<=$1::date ${keysetSql}
    ORDER BY sort_order,published_on DESC,id LIMIT $${values.length}`,
  values)).rows as unknown as StoryRow[];
  const hasMore = rows.length > limit;
  const items = [];
  for (const row of rows.slice(0, limit)) items.push(await storyItem(row, locale, id));
  const last = rows[limit - 1];
  const next = hasMore && last ? encodeStoryCursor({ sortOrder: last.sort_order, publishedOn: String(last.published_on), id: last.id, snapshot }) : null;
  return { items, page: null, limit, snapshot, cursor: next, hasMore, reconciliation: 'cursor-page' };
}
