import { withActor, withContext } from '@dh/db';
import { addUser, createTestDatabase, type TestDatabase } from '@dh/db/testing';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { record } from '../src/audit/index.ts';
import { enqueue, type OutboxEvent, publishPending } from '../src/outbox/index.ts';

let database: TestDatabase;
let user: string;
beforeAll(async () => {
  database = await createTestDatabase();
  user = await addUser(database);
});
afterAll(() => database.drop());
beforeEach(() => database.admin.query('delete from outbox_events'));

const add = (count: number) =>
  withContext(database.app, 'system', async (tx) => {
    for (let index = 0; index < count; index += 1) {
      await enqueue(tx, {
        topic: 'user.restored',
        payload: { userId: String(index) },
        idempotencyKey: `key-${index}`,
      });
    }
  });
const pending = async () =>
  (await database.admin.query('select 1 from outbox_events where published_at is null')).rowCount;

it('saves the state, audit event and outbox event together or not at all', async () => {
  const work = withActor(database.app, { userId: user, authStrength: 'mfa' }, async (tx) => {
    await record(tx, {
      actorUserId: user,
      action: 'organisation.created',
      targetType: 'organisation',
      targetId: 'rolled-back',
      countryCode: 'IN',
      requestId: null,
    });
    await enqueue(tx, {
      topic: 'organisation.created',
      payload: {},
      idempotencyKey: 'rolled-back',
    });
    throw new Error('stop');
  });
  await expect(work).rejects.toThrow('stop');
  expect(await pending()).toBe(0);
  const events = await database.admin.query(
    `select 1 from audit_events where target_id = 'rolled-back'`,
  );
  expect(events.rowCount).toBe(0);
});

it('refuses a second event with the same idempotency key', async () => {
  await add(1);
  await expect(add(1)).rejects.toMatchObject({ cause: { code: '23505' } });
});

it('publishes each event one time when two workers operate together', async () => {
  await add(40);
  const published: string[] = [];
  const publish = async (event: OutboxEvent) => {
    await new Promise((resolve) => setTimeout(resolve, 2));
    published.push(event.idempotencyKey);
  };
  const run = () => publishPending(database.app, publish, { limit: 20 });
  const counts = await Promise.all([run(), run()]);
  expect(counts).toEqual([
    { published: 20, failed: 0 },
    { published: 20, failed: 0 },
  ]);
  expect(new Set(published).size).toBe(40);
  expect(published).toHaveLength(40);
  expect(await pending()).toBe(0);
});

it('keeps an event that failed, and publishes the others', async () => {
  await add(3);
  let broken = true;
  const failures: unknown[] = [];
  const publish = async (event: OutboxEvent) => {
    if (broken && event.idempotencyKey === 'key-1') throw new Error('queue error');
  };
  const run = () =>
    publishPending(database.app, publish, { onFailure: (event) => failures.push(event.id) });
  expect(await run()).toEqual({ published: 2, failed: 1 });
  expect(failures).toHaveLength(1);
  expect(await pending()).toBe(1);
  broken = false;
  expect(await run()).toEqual({ published: 1, failed: 0 });
});
