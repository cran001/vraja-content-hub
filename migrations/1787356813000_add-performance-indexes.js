/** @type {import('node-pg-migrate').ColumnDefinitions | undefined} */
exports.shorthands = undefined;

/**
 * Adds performance indexes for hot public API and admin authentication queries.
 * Forward-only migration (FIX-002).
 *
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
exports.up = (pgm) => {
  pgm.sql(`
    -- Hot path for publicMedia visibility filter
    CREATE INDEX IF NOT EXISTS idx_wallpapers_visibility
      ON wallpapers (is_active, publication_state, content_type, visible_date, expires_on)
      WHERE is_active = true AND publication_state = 'published';

    -- Category subtree filtering on wallpapers
    CREATE INDEX IF NOT EXISTS idx_wallpapers_category
      ON wallpapers (category_id)
      WHERE category_id IS NOT NULL;

    -- Ordering for admin and public pagination
    CREATE INDEX IF NOT EXISTS idx_wallpapers_created_desc
      ON wallpapers (created_at DESC, id);

    -- Recursive category tree traversal
    CREATE INDEX IF NOT EXISTS idx_categories_parent
      ON categories (parent_id)
      WHERE parent_id IS NOT NULL;

    -- Active category ordering/filtering
    CREATE INDEX IF NOT EXISTS idx_categories_active
      ON categories (is_active, level);

    -- Admin email lookup at login
    CREATE INDEX IF NOT EXISTS idx_admins_email
      ON admins (email);
  `);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
exports.down = () => {
  throw new Error('Performance index migration is forward-only.');
};
