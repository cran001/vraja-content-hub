import { NextRequest, NextResponse } from 'next/server';
import { withAdmin } from '@/lib/admin';
import { inTransaction, query } from '@/lib/db';
import { ApiError, failure, uuid } from '@/lib/api';
import { isIsoDate } from '@/lib/datedEvents';
import { DAILY_VERSE_THEMES } from '@/lib/dailyVerses';
import { uploadFileToCdn } from '@/lib/cdnUpload';

function parseStringArray(value: unknown, field: string): string[] {
  let list: unknown[];
  if (Array.isArray(value)) {
    list = value;
  } else if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (!Array.isArray(parsed)) throw new Error();
        list = parsed;
      } catch {
        throw new ApiError(400, `Invalid ${field}.`);
      }
    } else {
      list = trimmed.split(',').map(s => s.trim()).filter(Boolean);
    }
  } else {
    throw new ApiError(400, `Invalid ${field}.`);
  }

  if (list.length > 30 || list.some(v => typeof v !== 'string' || v.length > 255)) {
    throw new ApiError(400, `Invalid ${field}.`);
  }
  const normalized = list.map(v => String(v).trim()).filter(Boolean);
  if (field === 'themes' && normalized.some(v => !DAILY_VERSE_THEMES.includes(v as typeof DAILY_VERSE_THEMES[number]))) {
    throw new ApiError(400, 'Use supported devotional themes.');
  }
  return normalized;
}

function parseBool(value: unknown, field: string): boolean {
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new ApiError(400, `${field} must be boolean.`);
}

function validateTextField(value: unknown, field: string, max: number): string | null {
  if (value === null || value === '') return null;
  if (typeof value !== 'string' || value.length > max) {
    throw new ApiError(400, `Invalid ${field}.`);
  }
  return value.trim() || null;
}

export const GET = withAdmin(async () =>
  NextResponse.json({
    items: (await query('SELECT * FROM books ORDER BY is_story DESC, sort_order, title, id')).rows,
  }),
);

export const POST = withAdmin(async (req: NextRequest) => {
  try {
    const multipart = (req.headers.get('content-type') ?? '').includes('multipart/form-data');
    const form = multipart ? await req.formData() : null;
    const body: Record<string, unknown> = form
      ? Object.fromEntries(Array.from(form.entries()).filter(([, v]) => !(v instanceof File)))
      : await req.json();

    const title = validateTextField(body.title, 'title', 255);
    if (!title) throw new ApiError(400, 'title is required.');

    const titleHi = validateTextField(body.title_hi ?? null, 'title_hi', 255);
    const description = validateTextField(body.description ?? null, 'description', 5000);
    const summary = validateTextField(body.summary ?? null, 'summary', 5000);
    const summaryHi = validateTextField(body.summary_hi ?? null, 'summary_hi', 5000);
    const storyBody = validateTextField(body.story_body ?? null, 'story_body', 100000);
    const storyBodyHi = validateTextField(body.story_body_hi ?? null, 'story_body_hi', 100000);
    const themes = body.themes !== undefined ? parseStringArray(body.themes, 'themes') : [];
    const deities = body.deities !== undefined ? parseStringArray(body.deities, 'deities') : [];
    const scriptureReferences = body.scripture_references !== undefined
      ? parseStringArray(body.scripture_references, 'scripture_references')
      : [];

    const publishedOnRaw = body.published_on === '' || body.published_on === undefined ? null : body.published_on;
    if (publishedOnRaw !== null && !isIsoDate(publishedOnRaw)) {
      throw new ApiError(400, 'Invalid publication date.');
    }

    const isStory = body.is_story !== undefined ? parseBool(body.is_story, 'is_story') : true;
    const isActive = body.is_active !== undefined ? parseBool(body.is_active, 'is_active') : false;

    const files = form ? (Array.from(form.values()).filter(v => v instanceof File && v.size > 0) as File[]) : [];
    if (files.length > 1) throw new ApiError(400, 'A story has at most one cover image.');

    const cover = files.length === 1 ? await uploadFileToCdn(files[0], 'stories') : null;
    const coverUrl = cover?.url ?? validateTextField(body.cover_url ?? null, 'cover_url', 2048);
    const coverPublicId = cover?.publicId ?? null;
    const actor = req.headers.get('x-user-id')!;

    const created = await inTransaction(async () => {
      const { rows } = await query(
        `INSERT INTO books
           (title, title_hi, description, summary, summary_hi, story_body, story_body_hi,
            themes, deities, scripture_references, is_story, published_on, is_active,
            cover_public_id, cover_url, author_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
         RETURNING *`,
        [
          title, titleHi, description, summary, summaryHi, storyBody, storyBodyHi,
          themes, deities, scriptureReferences, isStory, publishedOnRaw, isActive,
          coverPublicId, coverUrl, actor,
        ],
      );
      return rows[0];
    }, actor);

    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    return failure(error);
  }
}, false, false);

export const PUT = withAdmin(async (req: NextRequest) => {
  try {
    const multipart = (req.headers.get('content-type') ?? '').includes('multipart/form-data');
    const form = multipart ? await req.formData() : null;
    const body: Record<string, unknown> = form
      ? Object.fromEntries(Array.from(form.entries()).filter(([, v]) => !(v instanceof File)))
      : await req.json();

    const id = uuid(body.id);
    const files = form ? (Array.from(form.values()).filter(v => v instanceof File && v.size > 0) as File[]) : [];
    if (files.length > 1) throw new ApiError(400, 'A story has at most one cover image.');

    const uploadedCover = files.length === 1 ? await uploadFileToCdn(files[0], 'stories') : null;
    const actor = req.headers.get('x-user-id')!;

    const updated = await inTransaction(async () => {
      const row = (await query('SELECT * FROM books WHERE id=$1 FOR UPDATE', [id])).rows[0];
      if (!row) throw new ApiError(404, 'Create a book first, then curate its story feed entry.');

      if (body.expected_revision !== undefined && body.expected_revision !== '') {
        const expected = typeof body.expected_revision === 'number'
          ? body.expected_revision
          : Number(body.expected_revision);
        if (expected !== row.revision) throw new ApiError(409, 'Book changed. Reload before editing.');
      }

      const patch: Record<string, unknown> = {};
      for (const [field, value] of Object.entries(body)) {
        if (['id', 'expected_revision', 'remove_cover'].includes(field)) continue;
        if (field === 'title') {
          const cleaned = validateTextField(value, 'title', 255);
          if (!cleaned) throw new ApiError(400, 'title is required.');
          patch.title = cleaned;
        } else if (['title_hi', 'description', 'summary', 'summary_hi', 'story_body', 'story_body_hi'].includes(field)) {
          if (value !== null && (typeof value !== 'string' || value.length > (field.startsWith('story_body') ? 100000 : 5000))) {
            throw new ApiError(400, `Invalid ${field}.`);
          }
          patch[field] = typeof value === 'string' && value.trim() === '' ? null : value;
        } else if (['themes', 'deities', 'scripture_references'].includes(field)) {
          patch[field] = parseStringArray(value, field);
        } else if (field === 'is_story' || field === 'is_active') {
          patch[field] = parseBool(value, field);
        } else if (field === 'published_on') {
          const dateVal = value === '' ? null : value;
          if (dateVal !== null && !isIsoDate(dateVal)) throw new ApiError(400, 'Invalid publication date.');
          patch.published_on = dateVal;
        } else if (field === 'cover_url') {
          const urlVal = validateTextField(value, 'cover_url', 2048);
          if (urlVal && !/^https?:\/\/\S+$/i.test(urlVal)) throw new ApiError(400, 'Invalid cover_url.');
          patch.cover_url = urlVal;
        } else {
          throw new ApiError(400, `Unknown story field: ${field}.`);
        }
      }

      if (uploadedCover) {
        patch.cover_public_id = uploadedCover.publicId;
        patch.cover_url = uploadedCover.url;
      } else if (body.remove_cover === true || body.remove_cover === 'true') {
        patch.cover_public_id = null;
        patch.cover_url = null;
      }

      const fields = Object.keys(patch);
      if (!fields.length) return row;

      const result = await query(
        `UPDATE books SET ${fields.map((f, i) => `${f}=$${i + 1}`).join(',')}, updated_at=now()
         WHERE id=$${fields.length + 1} RETURNING *`,
        [...Object.values(patch), id],
      );
      return result.rows[0];
    }, actor);

    return NextResponse.json(updated);
  } catch (error) {
    return failure(error);
  }
}, false, false);

export const DELETE = withAdmin(async (req: NextRequest) => {
  try {
    const id = uuid(req.nextUrl.searchParams.get('id'));
    const confirm = req.nextUrl.searchParams.get('confirm');
    const book = (await query('SELECT * FROM books WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (!book) throw new ApiError(404, 'Story not found.');
    const pages = (await query('SELECT id FROM book_pages WHERE book_id=$1', [id])).rows;
    if (pages.length) {
      throw new ApiError(409, 'This story has illustrated book pages. Remove its pages in Books Library first.', {
        page_count: pages.length,
      });
    }
    if (confirm !== null && confirm !== id) {
      throw new ApiError(409, 'Confirm the exact story id to delete.');
    }
    if (book.cover_public_id) {
      await query("INSERT INTO media_cleanup(public_id,reason) VALUES ($1,'story_deleted') ON CONFLICT DO NOTHING", [
        book.cover_public_id,
      ]);
    }
    await query('DELETE FROM books WHERE id=$1', [id]);
    return NextResponse.json({ message: 'Story deleted.' });
  } catch (error) {
    return failure(error);
  }
});
