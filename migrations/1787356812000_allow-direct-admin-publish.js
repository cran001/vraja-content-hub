/** @type {import('node-pg-migrate').ColumnDefinitions | undefined} */
exports.shorthands = undefined;

/**
 * Allows super admins to toggle is_active (Show / Hide) or insert records with
 * is_active = true directly from the admin dashboards without hitting the strict
 * "Review content before publishing" exception, while keeping publication_state
 * synchronized and preserving review invalidation on edits.
 *
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
exports.up = (pgm) => {
  pgm.sql(`
    CREATE OR REPLACE FUNCTION hub_publication() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP = 'INSERT' THEN
        IF NEW.publication_state = 'published' THEN
          NEW.is_active := true;
        ELSIF NEW.is_active = true THEN
          NEW.publication_state := 'published';
        ELSE
          NEW.is_active := false;
        END IF;
        RETURN NEW;
      END IF;

      IF TG_OP = 'UPDATE' THEN
        IF NEW.publication_state IS DISTINCT FROM OLD.publication_state THEN
          NEW.is_active := (NEW.publication_state = 'published');
        ELSIF NEW.is_active IS DISTINCT FROM OLD.is_active THEN
          NEW.publication_state := CASE WHEN NEW.is_active THEN 'published' ELSE 'draft' END;
        ELSIF OLD.publication_state = 'review' AND
          (to_jsonb(NEW) - ARRAY['updated_at','revision','reviewer_notes']) IS DISTINCT FROM
          (to_jsonb(OLD) - ARRAY['updated_at','revision','reviewer_notes']) THEN
          NEW.publication_state := 'draft';
          NEW.is_active := false;
        END IF;
        NEW.is_active := (NEW.publication_state = 'published');
        NEW.revision := OLD.revision + 1;
        RETURN NEW;
      END IF;

      RETURN NEW;
    END
    $$;
  `);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
exports.down = () => {
  throw new Error('Publication trigger update is forward-only.');
};
