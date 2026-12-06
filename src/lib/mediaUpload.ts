import { createHash } from 'node:crypto';
import { inTransaction, query } from './db';
import { ApiError } from './api';
import { validateMediaPatch } from './media';
import { uploadImageToCdn, verifyImageFile, type CdnFolder } from './cdnUpload';

export async function checkedImage(file: File): Promise<Buffer> {
  return (await verifyImageFile(file)).buffer;
}

export interface UploadedAsset {
  public_id: string;
  original_url: string;
  thumbnail_url: string;
  image_width: number | null;
  image_height: number | null;
}

export interface AssetGateway {
  upload(buffer: Buffer, type: string, publicId: string, filename?: string): Promise<UploadedAsset>;
  destroy(publicId: string): Promise<void>;
}

/** Creates an AssetGateway backed by the shared Oracle VPS CDN upload endpoint. */
export function createCdnGateway(folder: CdnFolder = 'wallpapers'): AssetGateway {
  return {
    async upload(buffer: Buffer, type: string, _publicId: string, filename?: string): Promise<UploadedAsset> {
      const uploaded = await uploadImageToCdn({
        buffer,
        contentType: type,
        filename,
        folder,
      });
      return {
        public_id: uploaded.publicId,
        original_url: uploaded.url,
        thumbnail_url: uploaded.url,
        image_width: null,
        image_height: null,
      };
    },
    async destroy(): Promise<void> {
      // Static assets on Caddy CDN are immutable; DB cleanup record is sufficient.
    },
  };
}

export const assetGateway: AssetGateway = createCdnGateway('wallpapers');

/**
 * The ledger is committed BEFORE contacting the CDN service. Deterministic IDs make
 * interruption recovery possible even if the upload succeeded but its response was lost.
 */
export async function uploadMedia(
  form: FormData,
  actor: string,
  key: string,
  gateway: AssetGateway = assetGateway,
) {
  if (!/^[a-zA-Z0-9_-]{8,100}$/.test(key)) {
    throw new ApiError(400, 'Send an Idempotency-Key of 8–100 letters, digits, underscores or hyphens.');
  }
  const entries = Array.from(form.entries());
  const files = entries
    .filter(([name, value]) => name.startsWith('image') && value instanceof File)
    .map(([, value]) => value as File);
  if (!files.length || files.length > 20 || files.reduce((sum, f) => sum + f.size, 0) > 32 * 1024 * 1024) {
    throw new ApiError(400, 'Upload 1–20 images, at most 32 MiB in total.');
  }
  const buffers = await Promise.all(files.map(checkedImage));
  const input: Record<string, unknown> = { name: 'Untitled', content_type: 'wallpaper', is_sponsor: false };
  for (const [name, value] of entries) {
    if (value instanceof File) continue;
    input[name] = ['is_active', 'is_sponsor'].includes(name)
      ? value === 'true'
        ? true
        : value === 'false'
          ? false
          : value
      : value || null;
  }
  const metadata = await validateMediaPatch(input);
  const fingerprint = createHash('sha256')
    .update(JSON.stringify(metadata))
    .update(JSON.stringify(files.map(file => ({ type: file.type, size: file.size }))))
    .update(Buffer.concat(buffers))
    .digest('hex');
  const publicIds = files.map((_, index) => `vraja-hub/${actor}/${key}/${index}`);
  const inserted = await query(
    `INSERT INTO media_uploads(id,actor_id,fingerprint,state,public_ids)
     VALUES ($1,$2,$3,'pending',$4::jsonb) ON CONFLICT DO NOTHING RETURNING id`,
    [key, actor, fingerprint, JSON.stringify(publicIds)],
  );
  if (!inserted.rowCount) {
    const previous = (await query('SELECT * FROM media_uploads WHERE id=$1', [key])).rows[0];
    if (previous.actor_id !== actor || previous.fingerprint !== fingerprint) {
      throw new ApiError(409, 'Idempotency key was already used for different content.');
    }
    if (previous.state === 'complete') return previous.result;
    throw new ApiError(409, 'Upload is pending or requires cleanup. Inspect its ledger before retrying with a new key.', {
      upload_id: key,
      state: previous.state,
    });
  }
  try {
    const assets: UploadedAsset[] = [];
    for (let index = 0; index < files.length; index++) {
      assets.push(await gateway.upload(buffers[index], files[index].type, publicIds[index], files[index].name));
    }
    return await inTransaction(async () => {
      const ledger = (await query('SELECT state FROM media_uploads WHERE id=$1 FOR UPDATE', [key])).rows[0];
      if (ledger?.state !== 'pending') {
        throw new ApiError(409, 'Upload was moved to recovery; its assets cannot be published.');
      }
      const items = [];
      for (let index = 0; index < assets.length; index++) {
        const values = {
          ...metadata,
          ...assets[index],
          name: files.length > 1 ? `${metadata.name} ${index + 1}` : metadata.name,
          author_id: actor,
          upload_key: `${key}:${index}`,
        };
        const fields = Object.keys(values);
        const row = (
          await query(
            `INSERT INTO wallpapers (${fields.join(',')}) VALUES (${fields.map((_, i) => '$' + (i + 1)).join(',')}) RETURNING *`,
            Object.values(values),
          )
        ).rows[0];
        items.push(row);
      }
      const result = { upload_id: key, state: 'complete', items, message: `${items.length} image(s) saved as drafts.` };
      await query("UPDATE media_uploads SET state='complete',result=$2::jsonb,updated_at=now() WHERE id=$1", [
        key,
        JSON.stringify(result),
      ]);
      return result;
    }, actor);
  } catch (error) {
    let committed;
    try {
      committed = (await query('SELECT state,result FROM media_uploads WHERE id=$1 FOR UPDATE', [key])).rows[0];
    } catch {
      throw new ApiError(503, 'Upload outcome is uncertain. Keep the same key and inspect the ledger before retrying.', {
        upload_id: key,
      });
    }
    if (committed?.state === 'complete') return committed.result;
    const cleanup = [];
    for (const publicId of publicIds) {
      try {
        await gateway.destroy(publicId);
        cleanup.push({ public_id: publicId, state: 'removed' });
      } catch {
        await query("INSERT INTO media_cleanup(public_id,reason) VALUES ($1,'upload_failed') ON CONFLICT DO NOTHING", [
          publicId,
        ]);
        cleanup.push({ public_id: publicId, state: 'cleanup_required' });
      }
    }
    const state = cleanup.some(r => r.state === 'cleanup_required') ? 'cleanup_required' : 'failed';
    await query('UPDATE media_uploads SET state=$2,result=$3::jsonb,updated_at=now() WHERE id=$1', [
      key,
      state,
      JSON.stringify({ cleanup }),
    ]);
    const message = error instanceof ApiError
      ? `Upload batch failed: ${error.message}`
      : 'Upload batch failed. No media records were saved.';
    throw new ApiError(error instanceof ApiError ? error.status : 502, message, { upload_id: key, state, cleanup });
  }
}

/** Atomic, idempotent asset batch for book covers and book pages. */
export async function assetBatch<T>(
  files: File[],
  context: unknown,
  actor: string,
  key: string,
  save: (assets: UploadedAsset[]) => Promise<T>,
  gateway: AssetGateway = createCdnGateway('library'),
): Promise<T> {
  if (!/^[a-zA-Z0-9_-]{8,100}$/.test(key)) throw new ApiError(400, 'A valid Idempotency-Key is required.');
  if (files.length > 20 || files.reduce((sum, f) => sum + f.size, 0) > 32 * 1024 * 1024) {
    throw new ApiError(400, 'At most 20 images and 32 MiB per batch.');
  }
  const buffers = await Promise.all(files.map(checkedImage));
  const fingerprint = createHash('sha256')
    .update(JSON.stringify(context))
    .update(JSON.stringify(files.map(f => [f.size, f.type])))
    .update(Buffer.concat(buffers))
    .digest('hex');
  const ids = files.map((_, i) => `vraja-hub/${actor}/${key}/${i}`);
  const added = await query(
    "INSERT INTO media_uploads(id,actor_id,fingerprint,state,public_ids) VALUES ($1,$2,$3,'pending',$4::jsonb) ON CONFLICT DO NOTHING RETURNING id",
    [key, actor, fingerprint, JSON.stringify(ids)],
  );
  if (!added.rowCount) {
    const prior = (await query('SELECT * FROM media_uploads WHERE id=$1', [key])).rows[0];
    if (prior.actor_id !== actor || prior.fingerprint !== fingerprint) {
      throw new ApiError(409, 'Upload key conflicts with a different request.');
    }
    if (prior.state === 'complete') return prior.result;
    throw new ApiError(409, 'An earlier upload needs inspection or cleanup.', { upload_id: key, state: prior.state });
  }
  try {
    const assets: UploadedAsset[] = [];
    for (let i = 0; i < files.length; i++) {
      assets.push(await gateway.upload(buffers[i], files[i].type, ids[i], files[i].name));
    }
    return await inTransaction(async () => {
      const ledger = (await query('SELECT state FROM media_uploads WHERE id=$1 FOR UPDATE', [key])).rows[0];
      if (ledger?.state !== 'pending') throw new ApiError(409, 'Upload was moved to recovery; save cancelled.');
      const result = await save(assets);
      await query("UPDATE media_uploads SET state='complete',result=$2::jsonb,updated_at=now() WHERE id=$1", [
        key,
        JSON.stringify(result),
      ]);
      return result;
    }, actor);
  } catch (error) {
    let committed;
    try {
      committed = (await query('SELECT state,result FROM media_uploads WHERE id=$1 FOR UPDATE', [key])).rows[0];
    } catch {
      throw new ApiError(503, 'Upload outcome is uncertain. Inspect the ledger using the same key.', { upload_id: key });
    }
    if (committed?.state === 'complete') return committed.result;
    let pending = false;
    for (const id of ids) {
      try {
        await gateway.destroy(id);
      } catch {
        pending = true;
        await query("INSERT INTO media_cleanup(public_id,reason) VALUES ($1,'asset_batch_failed') ON CONFLICT DO NOTHING", [
          id,
        ]);
      }
    }
    await query('UPDATE media_uploads SET state=$2,updated_at=now() WHERE id=$1', [
      key,
      pending ? 'cleanup_required' : 'failed',
    ]);
    if (error instanceof ApiError) throw error;
    throw new ApiError(502, 'Asset batch failed; database changes rolled back.', {
      upload_id: key,
      cleanup_pending: pending,
    });
  }
}
