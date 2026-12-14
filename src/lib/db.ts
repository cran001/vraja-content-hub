import { AsyncLocalStorage } from 'node:async_hooks';
import { Pool, types, type PoolClient } from 'pg';

const REQUIRED_RUNTIME_ENV = ['DATABASE_URL', 'JWT_SECRET'] as const;
const RECOMMENDED_RUNTIME_ENV = ['CDN_UPLOAD_URL', 'CDN_UPLOAD_SECRET', 'PANCHANG_SERVICE_URL'] as const;

let environmentValidated = false;

export function validateEnvironment(): void {
  if (environmentValidated) return;
  if (typeof window !== 'undefined') return;
  if (process.env.NODE_ENV === 'test') return;
  if (process.env.NEXT_PHASE === 'phase-production-build') return;

  environmentValidated = true;

  const missing = REQUIRED_RUNTIME_ENV.filter(name => !process.env[name]?.trim());
  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }

  if ((process.env.JWT_SECRET?.length ?? 0) < 32 && process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET must be at least 32 characters in production.');
  }

  if (process.env.DATABASE_URL && !/^postgres(ql)?:\/\//i.test(process.env.DATABASE_URL)) {
    throw new Error('DATABASE_URL must be a PostgreSQL connection string.');
  }

  const missingOptional = RECOMMENDED_RUNTIME_ENV.filter(name => !process.env[name]?.trim());
  if (missingOptional.length > 0) {
    console.warn(`[env] Optional environment variables not configured: ${missingOptional.join(', ')}`);
  }
}

validateEnvironment();

// PostgreSQL DATE is a calendar day, never a server-local timestamp.
types.setTypeParser(1082, value => value);

export const pool = new Pool({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 10000 });
const transaction = new AsyncLocalStorage<PoolClient>();
export const query = (sql: string, values?: unknown[]) =>
  (transaction.getStore() ?? pool).query(sql, values);

/** A handler's queries share a connection and transactional audit identity. */
export async function inTransaction<T>(work: () => Promise<T>, actorId?: string): Promise<T> {
  if (transaction.getStore()) return work();
  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
    if (actorId) await client.query("SELECT set_config('hub.actor_id', $1, true)", [actorId]);
    const result = await transaction.run(client, work);
    if (result instanceof Response && !result.ok) await client.query('ROLLBACK');
    else await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}
