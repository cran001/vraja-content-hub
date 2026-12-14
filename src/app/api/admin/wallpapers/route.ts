import { uploadMedia, createCdnGateway } from '@/lib/mediaUpload';
import { validateMediaPatch } from '@/lib/media';
import { ApiError, failure, uuid, pageNumber } from '@/lib/api';
import { withAdmin } from '@/lib/admin';
import { NextResponse, NextRequest } from 'next/server';
import { query } from '@/lib/db';
import { invalidatePublicMediaCache } from '@/lib/cache';

const wallpapersGateway = createCdnGateway('wallpapers');

// ─────────────────────────────────────────────────────────────
// POST /api/admin/wallpapers — single OR bulk upload to CDN folder "wallpapers"
// ─────────────────────────────────────────────────────────────
async function handlePOST(req: NextRequest) {
  try {
    const uploaded = await uploadMedia(
      await req.formData(),
      req.headers.get('x-user-id')!,
      req.headers.get('Idempotency-Key') ?? '',
      wallpapersGateway,
    );
    invalidatePublicMediaCache();
    return NextResponse.json(uploaded, { status: 201 });
  } catch (error) {
    return failure(error);
  }
}

// ─────────────────────────────────────────────────────────────
// DELETE /api/admin/wallpapers?id=<uuid>
// ─────────────────────────────────────────────────────────────
async function handleDELETE(req: NextRequest) {
  try {
    const id = uuid(req.nextUrl.searchParams.get('id'));
    const confirm = req.nextUrl.searchParams.get('confirm');
    const row = (await query('SELECT id,public_id,name,publication_state FROM wallpapers WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (!row) throw new ApiError(404, 'Not found.');
    if (confirm !== null && confirm !== id) {
      throw new ApiError(409, 'Confirm the exact media id after reviewing it.', { item: row });
    }
    await query("INSERT INTO media_cleanup(public_id,reason) VALUES ($1,'media_deleted') ON CONFLICT DO NOTHING", [row.public_id]);
    await query('DELETE FROM wallpapers WHERE id=$1', [id]);
    invalidatePublicMediaCache();
    return NextResponse.json({ message: 'Media removed.', cleanup_pending: true });
  } catch (error) {
    return failure(error);
  }
}

// ─────────────────────────────────────────────────────────────
// PUT /api/admin/wallpapers — update metadata or toggle visibility
// ─────────────────────────────────────────────────────────────
async function handlePUT(req: NextRequest) {
  try {
    const body = await req.json();
    const id = uuid(body.id);
    const existing = (
      await query(
        "SELECT *,to_char(visible_date,'YYYY-MM-DD') AS visible_date,to_char(expires_on,'YYYY-MM-DD') AS expires_on FROM wallpapers WHERE id=$1 FOR UPDATE",
        [id],
      )
    ).rows[0];
    if (!existing) throw new ApiError(404, 'Not found.');
    const patch = await validateMediaPatch(body, existing);
    const fields = Object.keys(patch);
    if (!fields.length) return NextResponse.json(existing);
    const result = await query(
      `UPDATE wallpapers SET ${fields.map((field, i) => `${field}=$${i + 1}`).join(',')},updated_at=now()
       WHERE id=$${fields.length + 1}
       RETURNING *,to_char(visible_date,'YYYY-MM-DD') AS visible_date,to_char(expires_on,'YYYY-MM-DD') AS expires_on`,
      [...Object.values(patch), id],
    );
    invalidatePublicMediaCache();
    return NextResponse.json(result.rows[0]);
  } catch (error) {
    return failure(error);
  }
}

// ─────────────────────────────────────────────────────────────
// GET /api/admin/wallpapers — paginated list for the dashboard
// ─────────────────────────────────────────────────────────────
async function handleGET(req: NextRequest) {
  try {
    const { searchParams } = req.nextUrl;
    const contentType = searchParams.get('content_type');
    const page = pageNumber(searchParams.get('page'), 1);
    const limit = pageNumber(searchParams.get('limit'), 50, 100);
    const offset = (page - 1) * limit;

    const params: (string | number)[] = [];
    let sql = `
      SELECT w.*,
             to_char(w.visible_date, 'YYYY-MM-DD') AS visible_date,
             to_char(w.expires_on, 'YYYY-MM-DD') AS expires_on,
             c.name AS category_name, c.level AS category_level
      FROM wallpapers w
      LEFT JOIN categories c ON w.category_id = c.id
      WHERE 1=1
    `;

    if (contentType) {
      params.push(contentType);
      sql += ` AND w.content_type = $${params.length}`;
    }

    sql += ` ORDER BY w.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    params.push(limit, offset);

    const { rows } = await query(sql, params);
    return NextResponse.json({ page, limit, items: rows }, { status: 200 });
  } catch (error) {
    return failure(error);
  }
}

export const POST = withAdmin(handlePOST, false, false);
export const DELETE = withAdmin(handleDELETE);
export const PUT = withAdmin(handlePUT);
export const GET = withAdmin(handleGET);
