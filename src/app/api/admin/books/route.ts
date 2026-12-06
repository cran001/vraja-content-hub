import { NextRequest, NextResponse } from 'next/server';
import { withAdmin } from '@/lib/admin';
import { inTransaction, query } from '@/lib/db';
import { assetBatch, createCdnGateway } from '@/lib/mediaUpload';
import { ApiError, failure, uuid } from '@/lib/api';
import { contentText, contentInteger, contentPatch } from '@/lib/contentFields';
import { uploadFileToCdn } from '@/lib/cdnUpload';

const libraryGateway = createCdnGateway('library');

export const GET = withAdmin(async () =>
  NextResponse.json({
    items: (
      await query(
        'SELECT b.*,(SELECT count(*)::int FROM book_pages p WHERE p.book_id=b.id) AS page_count FROM books b ORDER BY sort_order,created_at DESC',
      )
    ).rows,
  }),
);

export const POST = withAdmin(async (req: NextRequest) => {
  try {
    const form = await req.formData();
    const title = contentText(form.get('title'), 'title', 255, true);
    const description = contentText(form.get('description'), 'description');
    const order = contentInteger(form.get('sort_order'), 'sort_order');
    const rawActive = form.get('is_active');
    const isActive = rawActive === 'true';
    const files = Array.from(form.values()).filter(v => v instanceof File && v.size > 0) as File[];
    if (files.length > 1) throw new ApiError(400, 'A book has at most one cover image.');
    const actor = req.headers.get('x-user-id')!;

    const result = await assetBatch(
      files,
      { type: 'book', title, description, order, isActive },
      actor,
      req.headers.get('Idempotency-Key') ?? '',
      async assets => {
        const cover = assets[0];
        return (
          await query(
            'INSERT INTO books(title,description,sort_order,cover_public_id,cover_url,is_active,author_id) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *,0 AS page_count',
            [title, description, order, cover?.public_id ?? null, cover?.original_url ?? null, isActive, actor],
          )
        ).rows[0];
      },
      libraryGateway,
    );
    return NextResponse.json(result, { status: 201 });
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
    if (files.length > 1) throw new ApiError(400, 'A book has at most one cover image.');

    const uploadedCover = files.length === 1 ? await uploadFileToCdn(files[0], 'library') : null;
    const actor = req.headers.get('x-user-id')!;

    const updated = await inTransaction(async () => {
      const existing = (await query('SELECT * FROM books WHERE id=$1 FOR UPDATE', [id])).rows[0];
      if (!existing) throw new ApiError(404, 'Book not found.');

      const cleanedBody: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(body)) {
        if (key === 'remove_cover') continue;
        if (key === 'is_active' && multipart && ['true', 'false'].includes(String(value))) {
          cleanedBody[key] = value === 'true';
        } else {
          cleanedBody[key] = value;
        }
      }

      const patch = contentPatch(cleanedBody, ['description'], ['title'], ['is_active'], ['sort_order']);
      if (uploadedCover) {
        patch.cover_public_id = uploadedCover.publicId;
        patch.cover_url = uploadedCover.url;
      } else if (body.remove_cover === true || body.remove_cover === 'true') {
        patch.cover_public_id = null;
        patch.cover_url = null;
      }

      const fields = Object.keys(patch);
      if (!fields.length) return existing;

      const result = await query(
        `UPDATE books SET ${fields.map((f, i) => `${f}=$${i + 1}`).join(',')},updated_at=now() WHERE id=$${fields.length + 1} RETURNING *`,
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
    const book = (await query('SELECT * FROM books WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (!book) throw new ApiError(404, 'Book not found.');
    const pages = (await query('SELECT id,title,page_number FROM book_pages WHERE book_id=$1 ORDER BY page_number', [id])).rows;
    if (pages.length || book.is_story || req.nextUrl.searchParams.get('confirm') !== id) {
      throw new ApiError(409, 'Archive story books. Delete pages explicitly before deleting an empty book.', {
        id,
        title: book.title,
        is_story: book.is_story,
        pages,
      });
    }
    if (book.cover_public_id) {
      await query("INSERT INTO media_cleanup(public_id,reason) VALUES ($1,'book_deleted') ON CONFLICT DO NOTHING", [
        book.cover_public_id,
      ]);
    }
    await query('DELETE FROM books WHERE id=$1', [id]);
    return NextResponse.json({ message: 'Empty book deleted.' });
  } catch (error) {
    return failure(error);
  }
});
