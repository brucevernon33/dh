import { addPlan, addRole, createTestDatabase, type TestDatabase } from '@dh/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NeedInput } from '../src/client/index.ts';
import * as schemas from '../src/schemas.ts';
import { startApi } from './helpers.ts';

let database: TestDatabase;
let api: ReturnType<typeof startApi>;
let author: Awaited<ReturnType<ReturnType<typeof startApi>['member']>>;
let reader: typeof author;
let placeId: string;

const input = (extra: Partial<NeedInput> = {}): NeedInput => ({
  type: 'service',
  title: 'Accounting system for a shop',
  description: 'We look for a team that can install it.',
  category: 'Software',
  countryCode: 'IN',
  placeId,
  locality: 'Bandra',
  remote: false,
  rewardType: 'success',
  successFee: 500_000,
  successConditions: 'The contract is signed.',
  endsAt: new Date(Date.now() + 9 * 86_400_000).toISOString(),
  ...extra,
});
const publish = async (extra?: Partial<NeedInput>) => {
  const { data } = await author.client.needs.create(input(extra));
  return (await author.client.needs.submit(data.id)).data.id;
};
const query = async (text: string, values: unknown[] = []) =>
  (await database.admin.query(text, values)).rows;

beforeAll(async () => {
  database = await createTestDatabase();
  api = startApi(database, { rateLimit: true });
  author = await api.member();
  reader = await api.member();
  await addPlan(database, author.id);
  const places = (await api.person().client.places('IN')).data;
  placeId = places.find((place) => place.city === 'Mumbai')?.id as string;
});
afterAll(() => database.drop());

it('finds needs with filters, and shows the place and the requester', async () => {
  const id = await publish();
  await publish({ type: 'job', remote: true });
  const found = await reader.client.needs.list({
    words: 'account',
    placeId,
    distanceKm: 50,
    minReward: 500_000,
    country: 'IN',
    remote: false,
  });
  expect(found.data.map((need) => need.id)).toEqual([id]);
  expect(schemas.need.parse(found.data[0])).toMatchObject({
    city: 'Mumbai',
    state: 'Maharashtra',
    locality: 'Bandra',
    requester: { kind: 'person', id: author.id, score: { completed: 0, score: null } },
  });
  await expect(reader.client.needs.list({ distanceKm: 5 })).rejects.toMatchObject({ status: 400 });
});

it('shows needs that are almost the same as a draft', async () => {
  const id = await publish({
    title: 'A second plumber',
    description: 'Forty old baths need work.',
  });
  const { data } = await author.client.needs.create(
    input({ title: 'The second plumber', description: 'Forty old baths need work.' }),
  );
  const similar = (await author.client.needs.similar(data.id)).data;
  expect(similar.map((need) => need.id)).toEqual([id]);
});

it('shows opportunities that are related to a need, only to its requester', async () => {
  const needId = await publish({ category: 'Boat repair' });
  await addPlan(database, reader.id);
  const { data } = await reader.client.opportunities.create({
    title: 'A team that repairs boats',
    description: 'They have nine years of work.',
    category: 'Boat repair',
    endsAt: new Date(Date.now() + 9 * 86_400_000).toISOString(),
  });
  const related = (await author.client.needs.opportunities(needId)).data;
  expect(related.map((item) => schemas.opportunity.parse(item).id)).toEqual([data.id]);
  await expect(reader.client.needs.opportunities(needId)).rejects.toMatchObject({ status: 404 });
});

it('keeps saved searches', async () => {
  const { searches } = reader.client;
  const saved = await searches.create({ name: 'Jobs', filters: { type: 'job' }, alerts: true });
  expect(schemas.savedSearch.parse(saved.data)).toMatchObject({ filters: { type: 'job' } });
  expect((await searches.setAlerts(saved.data.id, false)).data.alerts).toBe(false);
  await expect(author.client.searches.remove(saved.data.id)).rejects.toMatchObject({ status: 404 });
  expect((await searches.list()).data).toHaveLength(1);
  await searches.remove(saved.data.id);
  expect((await searches.list()).data).toEqual([]);
});

it('gives reviews, replies, appeals and profiles', async () => {
  const needId = await publish();
  const [referral] = await query(
    `insert into referrals (need_id, referrer_id, country_code, status, source, candidate_key,
       expires_at, protected_until, consented_at, accepted_at)
     values ($1, $2, 'IN', 'successful', 'direct', 'key', now(), now(), now(), now()) returning id`,
    [needId, reader.id],
  );
  await query(
    `insert into payments (user_id, country_code, kind, referral_id, amount, currency, price_id,
       provider, status, expires_at, paid_at)
     select $1, 'IN', 'reward', $2, 500000, 'INR', id, 'test', 'paid', now(), now()
     from country_prices where country_code = 'IN' limit 1`,
    [author.id, referral.id],
  );
  const before = (await author.client.reviews.forReferral(referral.id)).data;
  expect(before).toEqual({
    items: [],
    canReview: true,
    referrer: { kind: 'person', id: reader.id, score: expect.objectContaining({ score: null }) },
  });
  const review = (
    await author.client.reviews.create(referral.id, { stars: 5, body: 'Good and quick work.' })
  ).data;
  expect(schemas.review.parse(review)).toMatchObject({ stars: 5, writtenBy: 'requester' });
  await reader.client.reviews.reply(review.id, 'Thank you.');
  const appealed = (await reader.client.reviews.appeal(review.id, 'A wrong person.')).data;
  expect(appealed).toMatchObject({ reply: 'Thank you.', appeal: 'open' });

  const subject = { kind: 'person', id: author.id } as const;
  expect(schemas.profile.parse((await reader.client.profiles.get(subject)).data).name).toMatch(
    /^Person/,
  );
  expect((await reader.client.profiles.reviews(subject)).data).toEqual([]);
});

describe('the assistant', () => {
  it('tells that it is not available without a setting', async () => {
    expect((await reader.client.assistant.status()).data).toEqual({ available: false });
    await expect(reader.client.assistant.draft('A shop needs help.')).rejects.toMatchObject({
      status: 409,
    });
    expect((await reader.client.assistant.question('Who needs a plumber?')).data).toEqual({
      words: 'Who needs a plumber?',
    });
  });

  it('has settings for a global superadmin only', async () => {
    await expect(reader.client.admin.assistant.get()).rejects.toMatchObject({ status: 403 });
    const boss = await api.strongMember();
    await addRole(database, boss.id, 'global_superadmin');
    const setting = { provider: 'openai', model: 'a-model', endpoint: null } as const;
    const { data } = await boss.client.admin.assistant.update({ ...setting, isEnabled: false });
    expect(schemas.assistantSettings.parse(data)).toMatchObject({
      providers: ['openai'],
      current: { ...setting, isEnabled: false },
    });
    expect((await boss.client.admin.assistant.get()).data).toEqual(data);
  });
});

it('limits the searches of one person (rule 16.3)', async () => {
  const person = await api.member();
  const calls = await Promise.allSettled(
    Array.from({ length: 62 }, () => person.client.needs.list({ limit: 1 })),
  );
  const refused = calls.filter((call) => call.status === 'rejected');
  expect(refused).toHaveLength(2);
  expect(refused[0]?.reason).toMatchObject({ status: 429, code: 'TOO_MANY_REQUESTS' });
  // A different person is not affected.
  expect((await author.client.needs.list({ limit: 1 })).data).toHaveLength(1);
});
