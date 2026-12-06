import { ApiError } from './api';

export type CdnFolder = 'wallpapers' | 'stories' | 'library' | 'general';

export const CDN_FOLDERS: ReadonlySet<CdnFolder> = new Set([
  'wallpapers',
  'stories',
  'library',
  'general',
]);

export const MAX_CDN_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MiB

export interface VerifiedImage {
  buffer: Buffer;
  contentType: string;
  extension: string;
}

export interface CdnUploadResult {
  url: string;
  publicId: string;
  folder: CdnFolder;
  contentType: string;
}

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
]);

function detectImageSignature(buffer: Buffer): { contentType: string; extension: string } | null {
  if (buffer.length < 12) return null;

  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { contentType: 'image/jpeg', extension: 'jpg' };
  }

  if (
    buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47 &&
    buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a
  ) {
    return { contentType: 'image/png', extension: 'png' };
  }

  if (buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') {
    return { contentType: 'image/webp', extension: 'webp' };
  }

  const header6 = buffer.subarray(0, 6).toString('ascii');
  if (header6 === 'GIF87a' || header6 === 'GIF89a') {
    return { contentType: 'image/gif', extension: 'gif' };
  }

  if (buffer.subarray(4, 8).toString('ascii') === 'ftyp') {
    const boxSize = Math.min(buffer.readUInt32BE(0), buffer.length, 64);
    for (let offset = 8; offset + 4 <= boxSize; offset += 4) {
      if (offset === 12) continue;
      const brand = buffer.subarray(offset, offset + 4).toString('ascii');
      if (brand === 'avif' || brand === 'avis') {
        return { contentType: 'image/avif', extension: 'avif' };
      }
    }
  }

  return null;
}

/** Validates image size, declared MIME type, and actual binary magic bytes before uploading. */
export async function verifyImageFile(file: File): Promise<VerifiedImage> {
  if (file.type && !ALLOWED_MIME_TYPES.has(file.type.toLowerCase())) {
    throw new ApiError(400, 'Images must be JPEG, PNG, WebP, GIF or AVIF, up to 10 MiB each.');
  }
  if (file.size < 12 || file.size > MAX_CDN_IMAGE_BYTES) {
    throw new ApiError(400, 'Images must be JPEG, PNG, WebP, GIF or AVIF, up to 10 MiB each.');
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const detected = detectImageSignature(buffer);
  if (!detected) {
    throw new ApiError(400, 'Image signature is invalid or unsupported.');
  }

  const declared = file.type.toLowerCase() === 'image/jpg' ? 'image/jpeg' : file.type.toLowerCase();
  if (declared && declared !== detected.contentType) {
    throw new ApiError(400, 'Image signature does not match its content type.');
  }

  return {
    buffer,
    contentType: detected.contentType,
    extension: detected.extension,
  };
}

/**
 * Uploads an image buffer server-side to the Oracle VPS Caddy/Upload API (`CDN_UPLOAD_URL`)
 * using Bearer authentication (`CDN_UPLOAD_SECRET`) and returns the public CDN URL.
 */
export async function uploadImageToCdn(params: {
  buffer: Buffer;
  contentType: string;
  filename?: string;
  folder: CdnFolder;
}): Promise<CdnUploadResult> {
  if (!CDN_FOLDERS.has(params.folder)) {
    throw new ApiError(400, `Unsupported CDN folder: ${params.folder}`);
  }

  const uploadUrl = process.env.CDN_UPLOAD_URL?.trim();
  const uploadSecret = process.env.CDN_UPLOAD_SECRET?.trim();
  if (!uploadUrl || !uploadSecret) {
    throw new ApiError(500, 'CDN upload service is not configured (set CDN_UPLOAD_URL and CDN_UPLOAD_SECRET).');
  }

  const detected = detectImageSignature(params.buffer);
  const ext = detected?.extension ?? 'jpg';
  const contentType = detected?.contentType ?? params.contentType ?? 'image/jpeg';
  const rawName = (params.filename || `upload.${ext}`).replace(/[^a-zA-Z0-9._-]/g, '-');
  const safeName = rawName.includes('.') ? rawName : `${rawName}.${ext}`;

  const form = new FormData();
  form.append('folder', params.folder);
  form.append('file', new Blob([new Uint8Array(params.buffer)], { type: contentType }), safeName);

  let response: Response;
  try {
    response = await fetch(uploadUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${uploadSecret}`,
      },
      body: form,
      signal: AbortSignal.timeout(30_000),
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'Network error';
    throw new ApiError(502, `CDN upload request failed: ${detail}`);
  }

  const text = await response.text();
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    parsed = null;
  }

  if (!response.ok) {
    const reason = (typeof parsed?.error === 'string' && parsed.error) ||
      (typeof parsed?.message === 'string' && parsed.message) ||
      `HTTP ${response.status}`;
    throw new ApiError(502, `CDN upload failed: ${reason}`);
  }

  const url = typeof parsed?.url === 'string' ? parsed.url.trim() : '';
  if (!/^https?:\/\/\S+$/i.test(url)) {
    throw new ApiError(502, 'CDN upload response did not include a valid url.');
  }

  let publicId: string;
  try {
    publicId = new URL(url).pathname.replace(/^\/+/, '');
  } catch {
    publicId = `${params.folder}/${safeName}`;
  }

  return {
    url,
    publicId: publicId || `${params.folder}/${safeName}`,
    folder: params.folder,
    contentType,
  };
}

/** Convenience wrapper that validates a browser/multipart File and uploads it directly to the CDN. */
export async function uploadFileToCdn(file: File, folder: CdnFolder): Promise<CdnUploadResult> {
  const verified = await verifyImageFile(file);
  return uploadImageToCdn({
    buffer: verified.buffer,
    contentType: verified.contentType,
    filename: file.name,
    folder,
  });
}
