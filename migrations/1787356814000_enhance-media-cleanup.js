/** @type {import('node-pg-migrate').ColumnDefinitions | undefined} */
exports.shorthands = undefined;

/**
 * Enhances media_cleanup table with processing state, response/error audit fields,
 * and a partial index for pending cleanup jobs (FIX-003).
 *
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE media_cleanup
      ADD COLUMN IF NOT EXISTS processed_at timestamptz,
      ADD COLUMN IF NOT EXISTS cleanup_response jsonb,
      ADD COLUMN IF NOT EXISTS last_error text,
      ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

    CREATE INDEX IF NOT EXISTS idx_media_cleanup_pending
      ON media_cleanup (created_at ASC)
      WHERE processed_at IS NULL;
  `);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
exports.down = () => {
  throw new Error('Media cleanup tracking migration is forward-only.');
};
