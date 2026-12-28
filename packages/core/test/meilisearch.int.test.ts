import type { ActorIdentity } from '@dh/db';
import { addPlan, addUser, createTestDatabase, type TestDatabase } from '@dh/db/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as core from '../src/index.ts';

const { needs, search } = core;
const meta = { requestId: 'request-1' };
/** The test needs `docker compose --profile search up -d --wait`. CI sets this variable. */
const url = process.env.TEST_MEILI_URL;
const key = process.env.MEILI_MASTER_KEY || 'meili_local_master_key';
const name = `test_${Date.now()}`;

describe.skipIf(!url)('Meilisearch', () => {
  let database: TestDatabase;
  let author: ActorIdentity;
  let index: core.search.SearchIndex;
  const errors: unknown[] = [];
  const find = async (filters: core.search.SearchInput) =>
    (
      await search.needs(
        { db: database.app, index, onIndexError: (error) => errors.push(error) },
        author,
        filters,
      )
    ).items.map((need) => need.title);
  async function publish(title: string, city: string, extra: Partial<core.needs.NeedInput> = {}) {
    const place = (await search.places(database.app, 'IN')).find((item) => item.city === city);
    const need = await needs.create(
      database.app,
      author,
      {
        type: 'service',
        title,
        description: 'A usual description.',
        category: 'Home "Repair"',
        countryCode: 'IN',
        placeId: place?.id,
        remote: false,
        rewardType: 'success',
        successFee: 100_000,
        successConditions: 'The contract is signed.',
        endsAt: new Date(Date.now() + 86_400_000),
        ...extra,
      },
      meta,
    );
    await needs.submit(database.app, author, { needId: need.id, paymentConfirmed: true }, meta);
    return need.id;
  }

  beforeAll(async () => {
    database = await createTestDatabase();
    author = { userId: await addUser(database), authStrength: 'password' };
    await addPlan(database, author.userId);
    index = search.createMeilisearch({ url: url as string, key, name });
  });
  afterAll(async () => {
    await fetch(new URL(`/indexes/${name}`, url), {
      method: 'DELETE',
      headers: { authorization: `Bearer ${key}` },
    });
    await database?.drop();
  });

  it('gets the public needs, finds them with each filter, and removes a closed need', async () => {
    const first = await publish('Plumber for a hotel', 'Mumbai');
    await publish('Painter for a house', 'Pune', { remote: true, successFee: 900_000 });
    expect(await search.rebuild(database.app, index)).toBe(2);
    // The index applies its settings later. Until then, it refuses a filter and the database answers.
    await vi.waitFor(
      async () =>
        expect(
          await index.search({ filters: { words: 'plumbr' }, offset: 0, limit: 5 }),
        ).toHaveLength(1),
      8000,
    );
    expect(await find({ words: 'plumbr' })).toHaveLength(1);

    expect(await find({})).toEqual(['Painter for a house', 'Plumber for a hotel']);
    const placeId = (await needs.get(database.app, author, first)).placeId as string;
    expect(await find({ placeId, distanceKm: 40 })).toEqual(['Plumber for a hotel']);
    expect(
      await find({
        category: 'home "repair"',
        type: 'service',
        country: 'IN',
        state: 'maharashtra',
        city: 'Pune',
        remote: true,
        minReward: 900_000,
        publishedDays: 1,
      }),
    ).toEqual(['Painter for a house']);

    await needs.close(database.app, author, first, meta);
    expect(await find({ words: 'plumber' })).toEqual([]);
    await search.syncNeed(database.app, index, first);
    await vi.waitFor(
      async () =>
        expect(await index.search({ filters: { words: 'plumber' }, offset: 0, limit: 5 })).toEqual(
          [],
        ),
      8000,
    );
    expect(errors).toEqual([]);
  });
});
