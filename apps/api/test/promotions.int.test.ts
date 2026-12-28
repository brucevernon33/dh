import { addPlan, addRole, createTestDatabase, type TestDatabase } from '@dh/db/testing';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startApi } from './helpers.ts';

let database: TestDatabase;
let api: ReturnType<typeof startApi>;
type Member = Awaited<ReturnType<typeof api.member>>;
let boss: Member;
let owner: Member;
let needId: string;

beforeAll(async () => {
  database = await createTestDatabase();
  api = startApi(database, { rateLimit: false });
  boss = await api.strongMember();
  owner = await api.member();
  await addRole(database, boss.id, 'global_superadmin');
  await addPlan(database, owner.id);
  const { data } = await owner.client.needs.create({
    type: 'service',
    title: 'A new accounting system',
    description: 'We look for a team that can install it.',
    category: 'Software',
    countryCode: 'IN',
    remote: true,
    rewardType: 'success',
    successFee: 500_000,
    successConditions: 'The contract is signed.',
    endsAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
  });
  await owner.client.needs.submit(data.id);
  needId = data.id;
});
afterAll(() => database.drop());

it('needs a session (rule 21.1.1)', async () => {
  const visitor = api.person().client;
  for (const call of [
    visitor.promotions.current(),
    visitor.promotions.periods({ country: 'IN' }),
    visitor.promotions.mine(),
  ]) {
    await expect(call).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
  }
});

it('takes a bid and cancels it', async () => {
  const { data } = await owner.client.promotions.periods({ country: 'IN' });
  const period = data.items.find(({ state }) => state === 'bid');
  const startsAt = period?.startsAt as string;
  const bid = await owner.client.promotions.bid({ needId, startsAt, amount: 1000 });
  expect((await owner.client.promotions.mine()).data).toMatchObject({
    bids: [{ id: bid.data.id, amount: 1000, startsAt, needTitle: 'A new accounting system' }],
    positions: [],
    nextCursor: null,
  });
  const read = async (by: Member) =>
    (await by.client.promotions.periods({ country: 'IN' })).data.items.find(
      (item) => item.startsAt === startsAt,
    )?.ownBid;
  expect(await read(owner)).toMatchObject({ amount: 1000 });
  // The bids of others are secret, also for an administrator.
  expect(await read(boss)).toBeNull();
  await owner.client.promotions.cancelBid(bid.data.id);
  expect((await owner.client.promotions.mine()).data.bids).toEqual([]);
});

it('sells a free position, shows it in its hour, and an administrator removes it', async () => {
  const { data } = await owner.client.promotions.periods({ country: 'IN' });
  const period = data.items.find(({ state }) => state === 'buy');
  const startsAt = period?.startsAt as string;
  const { data: checkout } = await owner.client.promotions.buy({ needId, startsAt });
  const [waiting] = (await owner.client.promotions.mine()).data.positions;
  const id = waiting?.id as string;
  expect(waiting).toMatchObject({ status: 'waiting', number: 1, price: period?.minimumPrice });
  expect((await owner.client.promotions.checkout(id)).data).toEqual(checkout);
  expect((await owner.client.testCheckout.get(checkout.paymentId)).data).toMatchObject({
    kind: 'promotion',
    positionId: id,
  });
  await owner.client.testCheckout.complete(checkout.paymentId, 'paid');
  expect((await boss.client.promotions.current()).data).toEqual([]);
  for (const table of ['promotion_periods', 'promotion_positions']) {
    await database.admin.query(
      `update ${table} set starts_at = now() - interval '1 minute' where starts_at = $1`,
      [startsAt],
    );
  }
  expect((await boss.client.promotions.current()).data).toMatchObject([
    { number: 1, need: { id: needId } },
  ]);
  expect((await boss.client.admin.promotions.list()).data).toMatchObject([
    { id, status: 'paid', canRemove: true },
  ]);
  await expect(owner.client.admin.promotions.list()).rejects.toMatchObject({ status: 403 });
  await boss.client.admin.promotions.remove(id, 'False information');
  expect((await boss.client.promotions.current()).data).toEqual([]);
});

it('opens the positions of a city', async () => {
  const { data: cities } = await boss.client.admin.promotions.cities();
  const mumbai = cities.find(({ city }) => city === 'Mumbai');
  expect(mumbai).toMatchObject({ isOpen: false, publicNeeds: 0, recentBids: 0 });
  const placeId = mumbai?.placeId as string;
  await boss.client.admin.promotions.setCity(placeId, true, 'High demand');
  expect((await owner.client.promotions.cities('IN')).data).toMatchObject([{ city: 'Mumbai' }]);
  await boss.client.admin.promotions.setCity(placeId, false, 'Low demand');
  await expect(owner.client.promotions.periods({ country: 'IN', placeId })).rejects.toMatchObject({
    code: 'NOT_FOUND',
  });
});
