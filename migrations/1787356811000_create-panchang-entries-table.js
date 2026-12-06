/** @type {import('node-pg-migrate').ColumnDefinitions | undefined} */
exports.shorthands = undefined;

/**
 * Database-backed Panchang entries managed directly from the Admin Dashboard.
 *
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
exports.up = (pgm) => {
  pgm.createTable('panchang_entries', {
    id: {
      type: 'uuid',
      primaryKey: true,
      default: pgm.func('gen_random_uuid()'),
    },
    panchang_date: {
      type: 'date',
      notNull: true,
    },
    location_key: {
      type: 'varchar(100)',
      notNull: true,
      default: 'global',
    },
    timezone: {
      type: 'varchar(100)',
      notNull: true,
      default: 'Asia/Kolkata',
    },
    tithi: {
      type: 'varchar(255)',
      notNull: true,
    },
    paksha: {
      type: 'varchar(50)',
    },
    nakshatra: {
      type: 'varchar(255)',
    },
    yoga: {
      type: 'varchar(255)',
    },
    karana: {
      type: 'varchar(255)',
    },
    sunrise: {
      type: 'time without time zone',
    },
    sunset: {
      type: 'time without time zone',
    },
    moonrise: {
      type: 'time without time zone',
    },
    rahu_kaal: {
      type: 'varchar(100)',
    },
    abhijit_muhurat: {
      type: 'varchar(100)',
    },
    vikram_samvat: {
      type: 'varchar(50)',
    },
    hindu_month: {
      type: 'varchar(100)',
    },
    notes: {
      type: 'text',
    },
    is_active: {
      type: 'boolean',
      notNull: true,
      default: true,
    },
    author_id: {
      type: 'uuid',
      references: 'admins',
      onDelete: 'SET NULL',
    },
    created_at: {
      type: 'timestamp with time zone',
      notNull: true,
      default: pgm.func('current_timestamp'),
    },
    updated_at: {
      type: 'timestamp with time zone',
      notNull: true,
      default: pgm.func('current_timestamp'),
    },
  });

  pgm.addConstraint('panchang_entries', 'panchang_entries_date_location_unique', {
    unique: ['panchang_date', 'location_key'],
  });

  pgm.createIndex('panchang_entries', ['panchang_date', 'is_active']);

  pgm.sql(`
    DO $$
    BEGIN
      IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'hub_audit') THEN
        CREATE TRIGGER content_audit
          AFTER INSERT OR UPDATE OR DELETE ON panchang_entries
          FOR EACH ROW EXECUTE FUNCTION hub_audit();
      END IF;
    END
    $$;
  `);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
exports.down = (pgm) => {
  pgm.dropTable('panchang_entries');
};
