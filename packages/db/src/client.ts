import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema.ts';

export type Schema = typeof schema;
export type Db = NodePgDatabase<Schema> & { $client: pg.Pool };

declare const transactionContext: unique symbol;
type PgTransaction = Parameters<Parameters<Db['transaction']>[0]>[0];
/**
 * An open transaction with a context. Only `withActor` and `withContext` make this type.
 * Thus, a function that needs a `Tx` cannot get a connection without a transaction.
 */
export type Tx = PgTransaction & { readonly [transactionContext]: true };

export type CreateDbOptions = {
  max?: number;
  applicationName?: string;
  /**
   * `identity` gives each connection the identity context. Only Better Auth must use it.
   * This is a setting of the connection. Thus, a transaction pooler such as PgBouncer
   * must not be between this pool and PostgreSQL.
   */
  connectionContext?: 'identity';
  onError?: (error: Error) => void;
};

/** Makes a connection pool. Close it with `closeDb`. */
export function createDb(url: string, options: CreateDbOptions = {}): Db {
  const pool = new pg.Pool({
    connectionString: url,
    max: options.max ?? 10,
    application_name: options.applicationName ?? 'dh',
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
    statement_timeout: 15_000,
    idle_in_transaction_session_timeout: 30_000,
    ...(options.connectionContext && { options: `-c app.context=${options.connectionContext}` }),
  });
  // Without these listeners, a connection that ends stops the process. The pool listens only to
  // idle connections, so each connection needs a listener too.
  const onError = options.onError ?? (() => {});
  pool.on('error', onError);
  pool.on('connect', (client) => client.on('error', onError));
  const db = drizzle(pool, { schema }) as Db;
  db.transaction = (work, config) => runTransaction(pool, (own) => own.transaction(work, config));
  return db;
}

/**
 * Drizzle does not give the connection back to the pool if `begin` fails. After some failures,
 * the pool would have no connections. This function always gives the connection back.
 */
async function runTransaction<T>(pool: pg.Pool, run: (db: Db) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  let isBroken = false;
  try {
    return await run(drizzle(client, { schema }) as unknown as Db);
  } catch (error) {
    // The state of the connection is not known, so the pool must not use it again.
    const { query } = error as { query?: unknown };
    isBroken = typeof query === 'string' && /^(begin|commit|rollback)/.test(query);
    throw error;
  } finally {
    client.release(isBroken);
  }
}

export async function closeDb(db: Db): Promise<void> {
  await db.$client.end();
}
