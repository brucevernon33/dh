import type { ActorIdentity } from '@dh/db';
import { addPlan, addUser, createTestDatabase, type TestDatabase } from '@dh/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ValidationError } from '../src/errors.ts';
import * as core from '../src/index.ts';

const { needs, search } = core;
const DAY = 86_400_000;
const meta = { requestId: 'request-1' };

let database: TestDatabase;
let author: ActorIdentity;
let good: ActorIdentity;
let reader: ActorIdentity;
let places: Record<string, string>;
const ids: Record<string, string> = {};

const query = async (text: string, values: unknown[] = []) =>
  (await database.admin.query(text, values)).rows;
const input = (extra: Partial<core.needs.NeedInput>): core.needs.NeedInput => ({
  type: 'service',
  title: 'A usual title',
  description: 'A usual description.',
  category: 'Software',
  countryCode: 'IN',
  remote: false,
  rewardType: 'success',
  successFee: 100_000,
  successConditions: 'The contract is signed.',
  endsAt: new Date(Date.now() + 30 * DAY),
  ...extra,
});
async function publish(name: string, extra: Partial<core.needs.NeedInput>, by = author) {
  const need = await needs.create(database.app, by, input(extra), meta);
  await needs.submit(database.app, by, { needId: need.id, paymentConfirmed: true }, meta);
  ids[name] = need.id;
}
/** Returns the names of the found needs in their order. */
const find = async (
  filters: core.search.SearchInput,
  index: core.search.SearchIndex | null = null,
) =>
  (await search.needs({ db: database.app, index }, reader, filters)).items.map(
    (need) => Object.keys(ids).find((name) => ids[name] === need.id) ?? need.id,
  );
const fakeIndex = (work: () => Promise<string[]>): core.search.SearchIndex => ({
  search: work,
  put: async () => {},
  remove: async () => {},
});

beforeAll(async () => {
  database = await createTestDatabase();
  const add = async () => ({ userId: await addUser(database), authStrength: 'password' }) as const;
  [author, good, reader] = [await add(), await add(), await add()];
  await addPlan(database, author.userId);
  await addPlan(database, good.userId);
  const found = [
    ...(await search.places(database.app, 'IN')),
    ...(await search.places(database.app, 'US')),
  ];
  places = Object.fromEntries(found.map((place) => [place.city, place.id]));
  await publish('mumbai', {
    title: 'Accounting system for a shop',
    placeId: places.Mumbai,
    locality: 'Bandra',
  });
  await publish('thane', {
    title: 'Plumber for a hotel',
    category: 'Repair',
    placeId: places.Thane,
  });
  await publish('pune', { type: 'job', placeId: places.Pune, successFee: 900_000 });
  await publish(
    'austin',
    { countryCode: 'US', placeId: places.Austin, remote: true, description: 'Accounting help.' },
    good,
  );
  await query(
    `insert into scores (user_id, completed, successful, rank) values ($1, 20, 19, 0.76)`,
    [good.userId],
  );
});
afterAll(() => database.drop());

describe('the place of a need', () => {
  it('gives the city and the state', async () => {
    expect(await needs.get(database.app, reader, ids.mumbai as string)).toMatchObject({
      city: 'Mumbai',
      state: 'Maharashtra',
      locality: 'Bandra',
      placeId: places.Mumbai,
    });
  });

  it('can change in a draft, and must be in the country of the need', async () => {
    const draft = await needs.create(database.app, author, input({ placeId: places.Pune }), meta);
    const change = (extra: Partial<core.needs.NeedInput>) =>
      needs.update(database.app, author, draft.id, input(extra), meta);
    expect(await change({ placeId: places.Thane, locality: 'Kolshet' })).toMatchObject({
      city: 'Thane',
      locality: 'Kolshet',
    });
    await expect(change({ placeId: places.Austin })).rejects.toBeInstanceOf(ValidationError);
    await expect(change({ placeId: 'x' })).rejects.toBeInstanceOf(ValidationError);
    await expect(change({ locality: 'Call +919876500010' })).rejects.toBeInstanceOf(
      ValidationError,
    );
  });
});

describe('the search', () => {
  it('shows the newest need first without words', async () => {
    expect(await find({})).toEqual(['austin', 'pune', 'thane', 'mumbai']);
  });

  it('finds words, the start of a word, and puts the best result first', async () => {
    expect(await find({ words: 'account shop' })).toEqual(['mumbai']);
    expect(await find({ words: 'who can install an accounting system?' })).toEqual([
      'mumbai',
      'austin',
    ]);
    expect(await find({ words: `x' | "& :* (` })).toEqual([]);
  });

  it.each<[string, core.search.SearchInput, string[]]>([
    ['type', { type: 'job' }, ['pune']],
    ['category', { category: 'repair' }, ['thane']],
    ['country', { country: 'US' }, ['austin']],
    ['state', { country: 'IN', state: 'maharashtra' }, ['pune', 'thane', 'mumbai']],
    ['city', { city: 'pune' }, ['pune']],
    ['locality', { locality: 'bandra' }, ['mumbai']],
    ['remote', { remote: true }, ['austin']],
    ['reward', { country: 'IN', minReward: 900_000 }, ['pune']],
    ['success score', { minScore: 70 }, ['austin']],
  ])('filters by %s', async (_name, filters, expected) => {
    expect(await find(filters)).toEqual(expected);
  });

  it('filters by the distance from a city', async () => {
    const near = (distanceKm: number) => find({ placeId: places.Mumbai as string, distanceKm });
    expect(await near(40)).toEqual(['thane', 'mumbai']);
    expect(await near(200)).toEqual(['pune', 'thane', 'mumbai']);
  });

  it('filters by the date', async () => {
    await query(`update needs set published_at = now() - interval '9 days' where id = $1`, [
      ids.mumbai,
    ]);
    expect(await find({ country: 'IN', publishedDays: 7 })).toEqual(['pune', 'thane']);
  });

  it('refuses incorrect filters', async () => {
    for (const filters of [
      { minReward: 5 },
      { distanceKm: 5 },
      { placeId: places.Mumbai as string },
      { placeId: 'x', distanceKm: 5 },
      { minScore: 101 },
      { cursor: 'x' },
    ]) {
      await expect(find(filters)).rejects.toBeInstanceOf(ValidationError);
    }
  });

  it('gives small pages without a repeated need', async () => {
    const page = (cursor?: string) =>
      search.needs({ db: database.app, index: null }, reader, { limit: 3, cursor });
    const first = await page();
    const last = await page(first.nextCursor);
    expect([first.items.length, last.items.length, last.nextCursor]).toEqual([3, 1, undefined]);
    expect(new Set([...first.items, ...last.items].map((need) => need.id)).size).toBe(4);
  });
});

describe('the search index', () => {
  it('gives the order, and the database refuses a need that is closed or does not agree', async () => {
    const all = async () => [ids.mumbai, ids.pune, ids.thane, ids.austin] as string[];
    expect(await find({ words: 'a' }, fakeIndex(all))).toEqual([
      'mumbai',
      'pune',
      'thane',
      'austin',
    ]);
    expect(await find({ country: 'US' }, fakeIndex(all))).toEqual(['austin']);
    await needs.close(database.app, author, ids.pune as string, meta);
    expect(await find({ words: 'a' }, fakeIndex(all))).toEqual(['mumbai', 'thane', 'austin']);
  });

  it('is not necessary: the database answers if the index fails', async () => {
    const down = fakeIndex(async () => {
      throw new Error('The index is down.');
    });
    expect(await find({ words: 'plumber' }, down)).toEqual(['thane']);
  });
});
