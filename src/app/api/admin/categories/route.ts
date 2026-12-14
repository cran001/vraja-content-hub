import { NextRequest, NextResponse } from 'next/server';
import { withAdmin } from '@/lib/admin';
import { query } from '@/lib/db';
import { ApiError, failure, uuid } from '@/lib/api';
import { invalidatePublicMediaCache } from '@/lib/cache';

export const GET = withAdmin(async () => NextResponse.json((await query('SELECT * FROM categories ORDER BY level,sort_order,name,id')).rows), true);

export const POST = withAdmin(async (req: NextRequest) => {
  try {
    const { name, parent_id } = await req.json();
    if (typeof name !== 'string' || !name.trim() || name.length > 255) throw new ApiError(400, 'Category name is required, up to 255 characters.');
    let level = 0;
    if (parent_id != null) {
      uuid(parent_id, 'parent_id');
      const parent = (await query('SELECT level FROM categories WHERE id=$1 FOR UPDATE', [parent_id])).rows[0];
      if (!parent) throw new ApiError(422, 'Parent category not found.');
      level = parent.level + 1;
    }
    const slug = name.trim().toLowerCase().replace(/\s+/g, '-').replace(/[^\p{L}\p{N}-]/gu, '');
    if (!slug) throw new ApiError(400, 'Name must contain letters or numbers.');
    const conflict = await query('SELECT id FROM categories WHERE parent_id IS NOT DISTINCT FROM $1::uuid AND slug=$2', [parent_id ?? null, slug]);
    if (conflict.rows.length) throw new ApiError(409, 'Category already exists under this parent.');
    const created = (await query('INSERT INTO categories(name,slug,parent_id,level) VALUES ($1,$2,$3,$4) RETURNING *', [name.trim(), slug, parent_id ?? null, level])).rows[0];
    invalidatePublicMediaCache();
    return NextResponse.json(created, { status: 201 });
  } catch (error) { return failure(error); }
});

export const PUT = withAdmin(async (req: NextRequest) => {
  try {
    const body = await req.json();
    const id = uuid(body.id);
    const unknownFields = Object.keys(body).filter(k => k !== 'id' && !['name', 'is_active', 'is_selectable', 'sort_order'].includes(k));
    if (unknownFields.length) {
      throw new ApiError(400, 'Only name, is_active, is_selectable and sort_order may be updated.');
    }

    const updates: string[] = [];
    const values: unknown[] = [];

    if ('name' in body) {
      if (typeof body.name !== 'string' || !body.name.trim() || body.name.length > 255) {
        throw new ApiError(400, 'Invalid name.');
      }
      values.push(body.name.trim());
      updates.push(`name = $${values.length}`);
    }
    if ('is_active' in body) {
      if (typeof body.is_active !== 'boolean') throw new ApiError(400, 'Expected boolean.');
      values.push(body.is_active);
      updates.push(`is_active = $${values.length}`);
    }
    if ('is_selectable' in body) {
      if (typeof body.is_selectable !== 'boolean') throw new ApiError(400, 'Expected boolean.');
      values.push(body.is_selectable);
      updates.push(`is_selectable = $${values.length}`);
    }
    if ('sort_order' in body) {
      if (!Number.isInteger(body.sort_order) || Math.abs(body.sort_order) > 100000) {
        throw new ApiError(400, 'Invalid sort order.');
      }
      values.push(body.sort_order);
      updates.push(`sort_order = $${values.length}`);
    }

    if (!updates.length) {
      throw new ApiError(400, 'Only name, is_active, is_selectable and sort_order may be updated.');
    }

    values.push(id);
    const result = await query(
      `UPDATE categories SET ${updates.join(', ')} WHERE id = $${values.length} RETURNING *`,
      values,
    );
    if (!result.rows.length) throw new ApiError(404, 'Category not found.');
    invalidatePublicMediaCache();
    return NextResponse.json(result.rows[0]);
  } catch (error) { return failure(error); }
});

export const DELETE = withAdmin(async (req: NextRequest) => {
  try {
    const id = uuid(req.nextUrl.searchParams.get('id'));
    const found = await query('SELECT id FROM categories WHERE id=$1 FOR UPDATE', [id]);
    if (!found.rows.length) throw new ApiError(404, 'Category not found.');
    const categories = (await query(`WITH RECURSIVE sub AS (SELECT id,name,parent_id FROM categories WHERE id=$1
      UNION ALL SELECT c.id,c.name,c.parent_id FROM categories c JOIN sub ON c.parent_id=sub.id)
      SELECT * FROM sub`, [id])).rows;
    const media = (await query('SELECT id,name,category_id,publication_state FROM wallpapers WHERE category_id=ANY($1::uuid[])', [categories.map(c => c.id)])).rows;
    if (categories.length > 1 || media.length || req.nextUrl.searchParams.get('confirm') !== id) {
      throw new ApiError(409, 'Only an empty leaf category can be deleted. Reassign its media and remove children explicitly.', { categories, media });
    }
    await query('DELETE FROM categories WHERE id=$1', [id]);
    invalidatePublicMediaCache();
    return NextResponse.json({ message: 'Empty leaf category deleted.' });
  } catch (error) { return failure(error); }
});
