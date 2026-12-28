import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { PgBoss } from 'pg-boss';
import { closeDb, createDb } from './client.ts';

/** The queue that gets each outbox event, and the queue for events that failed many times. */
export const DOMAIN_EVENTS_QUEUE = 'domain-events';
export const FAILED_EVENTS_QUEUE = 'domain-events-failed';

const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url));

/** Applies all migrations as `dh_owner`. It is safe to run it again. */
export async function migrateDatabase(ownerUrl: string): Promise<void> {
  const db = createDb(ownerUrl, { max: 1, applicationName: 'dh-migrate' });
  try {
    // One runner at a time. The lock ends with the connection.
    await db.execute(sql`select pg_advisory_lock(727401)`);
    await db.execute(sql`set statement_timeout = 0`);
    await migrate(db, { migrationsFolder });
    await installQueue(ownerUrl);
    await db.execute(sql`grant usage on schema pgboss to dh_app`);
    await db.execute(
      sql`grant select, insert, update, delete on all tables in schema pgboss to dh_app`,
    );
    await db.execute(sql`grant usage, select on all sequences in schema pgboss to dh_app`);
    await db.execute(sql`grant execute on all functions in schema pgboss to dh_app`);
  } finally {
    await closeDb(db);
  }
}

/** The owner makes the pg-boss tables. Thus, the worker does not need the right to make tables. */
async function installQueue(ownerUrl: string): Promise<void> {
  const boss = new PgBoss({
    connectionString: ownerUrl,
    max: 2,
    schedule: false,
    supervise: false,
  });
  let failure: Error | undefined;
  boss.on('error', (error) => {
    failure ??= error;
  });
  await boss.start();
  try {
    if (!(await boss.getQueue(FAILED_EVENTS_QUEUE))) await boss.createQueue(FAILED_EVENTS_QUEUE);
    if (!(await boss.getQueue(DOMAIN_EVENTS_QUEUE))) {
      await boss.createQueue(DOMAIN_EVENTS_QUEUE, {
        retryLimit: 8,
        retryBackoff: true,
        deadLetter: FAILED_EVENTS_QUEUE,
      });
    }
  } finally {
    await boss.stop({ graceful: false });
  }
  if (failure) throw failure;
}
