import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { closeDb, createDb, withContext } from '../src/index.ts';
import { createTestDatabase, type TestDatabase } from '../src/testing.ts';

let database: TestDatabase;
beforeAll(async () => {
  database = await createTestDatabase();
});
afterAll(() => database.drop());

// Without a listener on the connection, Node.js stops the process. Vitest reports it as uncaught.
it('continues after PostgreSQL ends a connection during a transaction', async () => {
  const errors: Error[] = [];
  const db = createDb(database.appUrl, { max: 1, onError: (error) => errors.push(error) });
  const work = withContext(db, 'system', async (tx) => {
    const { rows } = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
    await database.admin.query('select pg_terminate_backend($1)', [rows[0]?.pid]);
    // The connection is not in a query when it ends.
    await new Promise((resolve) => setTimeout(resolve, 200));
    await tx.execute(sql`select 1`);
  });
  await expect(work).rejects.toThrow();
  expect(errors.length).toBeGreaterThan(0);
  expect((await db.execute(sql`select 1 as ok`)).rows).toEqual([{ ok: 1 }]);
  await closeDb(db);
});

it('gives each connection back to the pool after a transaction cannot start', async () => {
  const db = createDb(database.appUrl, { max: 1 });
  const lost = await db.$client.connect();
  // The pool gives this connection to the next caller, but it cannot do a query.
  lost.release();
  const query = lost.query;
  lost.query = (() => Promise.reject(new Error('lost'))) as unknown as typeof query;
  await expect(withContext(db, 'system', async () => 'work')).rejects.toThrow();
  expect(db.$client.totalCount - db.$client.idleCount).toBe(0);
  expect(await withContext(db, 'system', async () => 'work')).toBe('work');
  await closeDb(db);
}, 10_000);
