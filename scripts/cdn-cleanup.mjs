import pg from 'pg';

const { Pool } = pg;

const BATCH_SIZE = Number(process.env.CDN_CLEANUP_BATCH_SIZE || 50);
const MAX_ATTEMPTS = Number(process.env.CDN_CLEANUP_MAX_ATTEMPTS || 5);
const DRY_RUN = process.argv.includes('--dry-run');
const MARK_IMMUTABLE = process.argv.includes('--mark-immutable');

async function deleteFromCdn(publicId) {
  const deleteUrl = process.env.CDN_DELETE_URL?.trim();
  const secret = process.env.CDN_UPLOAD_SECRET?.trim();

  if (!deleteUrl) {
    if (MARK_IMMUTABLE) {
      return { status: 'skipped_immutable', note: 'Marked processed under immutable CDN policy' };
    }
    throw new Error('CDN_DELETE_URL is not configured (pass --mark-immutable if CDN assets are immutable).');
  }

  const res = await fetch(deleteUrl, {
    method: 'DELETE',
    headers: {
      'Content-Type': 'application/json',
      ...(secret ? { Authorization: `Bearer ${secret}` } : {}),
    },
    body: JSON.stringify({ public_id: publicId }),
    signal: AbortSignal.timeout(15_000),
  });

  const bodyText = await res.text();
  let parsed = bodyText;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    // Keep raw text
  }

  if (!res.ok && res.status !== 404) {
    throw new Error(`CDN delete failed with HTTP ${res.status}: ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`);
  }

  return { httpStatus: res.status, response: parsed };
}

async function run() {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is required.');
  }

  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const client = await pool.connect();

  try {
    const { rows } = await client.query(
      `SELECT public_id, reason, attempts, created_at
       FROM media_cleanup
       WHERE processed_at IS NULL AND attempts < $1
       ORDER BY created_at ASC
       LIMIT $2`,
      [MAX_ATTEMPTS, BATCH_SIZE],
    );

    if (rows.length === 0) {
      console.log('No pending media_cleanup items.');
      return;
    }

    console.log(`Found ${rows.length} pending media_cleanup item(s)${DRY_RUN ? ' [dry-run]' : ''}.`);
    let processed = 0;
    let failed = 0;

    for (const row of rows) {
      // Never delete an asset that is still referenced by wallpapers or book pages.
      const refs = await client.query(
        `SELECT (
           (SELECT count(*)::int FROM wallpapers WHERE public_id = $1) +
           (SELECT count(*)::int FROM books WHERE cover_public_id = $1) +
           (SELECT count(*)::int FROM book_pages WHERE public_id = $1)
         ) AS ref_count`,
        [row.public_id],
      );

      if ((refs.rows[0]?.ref_count ?? 0) > 0) {
        console.log(`Skipping still-referenced asset: ${row.public_id}`);
        if (!DRY_RUN) {
          await client.query(
            `UPDATE media_cleanup
             SET processed_at = now(), cleanup_response = $2::jsonb, updated_at = now()
             WHERE public_id = $1`,
            [row.public_id, JSON.stringify({ status: 'skipped_still_referenced' })],
          );
        }
        processed += 1;
        continue;
      }

      if (DRY_RUN) {
        console.log(`[dry-run] Would delete ${row.public_id} (reason=${row.reason}, attempts=${row.attempts})`);
        continue;
      }

      try {
        const result = await deleteFromCdn(row.public_id);
        await client.query(
          `UPDATE media_cleanup
           SET processed_at = now(),
               attempts = attempts + 1,
               cleanup_response = $2::jsonb,
               last_error = NULL,
               updated_at = now()
           WHERE public_id = $1`,
          [row.public_id, JSON.stringify(result)],
        );
        console.log(`Processed ${row.public_id}`);
        processed += 1;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`Failed ${row.public_id}: ${message}`);
        await client.query(
          `UPDATE media_cleanup
           SET attempts = attempts + 1,
               last_error = $2,
               updated_at = now()
           WHERE public_id = $1`,
          [row.public_id, message],
        );
        failed += 1;
      }
    }

    console.log(`Cleanup run finished: processed=${processed}, failed=${failed}.`);
    if (failed > 0) process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

run().catch((error) => {
  console.error('Fatal cleanup error:', error);
  process.exit(1);
});
