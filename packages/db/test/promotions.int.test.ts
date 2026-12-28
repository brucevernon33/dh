import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Tx } from '../src/client.ts';
import { type ActorIdentity, withActor, withContext } from '../src/context.ts';
import {
  addPartner,
  addRole,
  addUser,
  createTestDatabase,
  type TestDatabase,
} from '../src/testing.ts';

let database: TestDatabase;
let owner: string;
let other: string;
let admin: string;
let needId: string;
let priceId: string;

const DENIED = '42501';
const CHECK = '23514';
const UNIQUE = '23505';
type Query = ReturnType<typeof sql>;
const as = (userId: string, partnerId?: string): ActorIdentity => ({
  userId,
  authStrength: 'mfa',
  ...(partnerId && { partnerId }),
});
const rows = async (tx: Tx, query: Query) => (await tx.execute(query)).rows;
const run = (identity: ActorIdentity, query: Query) =>
  withActor(database.app, identity, (tx) => rows(tx, query));
const system = (query: Query) => withContext(database.app, 'system', (tx) => rows(tx, query));
const code = async (work: Promise<unknown>) => {
  try {
    await work;
  } catch (error) {
    const cause = ((error as Error).cause ?? error) as { code?: string };
    return cause.code ?? String(error);
  }
  return 'no error';
};

let hour = 0;
async function addPeriod(isClosed = false): Promise<{ id: string; startsAt: string }> {
  hour += 1;
  const [row] = await system(sql`insert into promotion_periods (country_code, starts_at, price_id,
      minimum_price, price_step, currency)
    values ('IN', date_trunc('hour', now()) + make_interval(hours => ${hour}), ${priceId}, 100, 5,
      'INR') returning id, starts_at::text as "startsAt"`);
  const period = row as { id: string; startsAt: string };
  if (isClosed) await closePeriod(period.id);
  return period;
}
const closePeriod = (id: string) =>
  system(sql`update promotion_periods set closed_at = now() where id = ${id}`);
type Period = { id: string; startsAt: string };
const addBid = async (period: Period, amount = 200, userId = owner) =>
  (
    await system(sql`insert into promotion_bids (period_id, starts_at, user_id, need_id, amount)
      values (${period.id}, ${period.startsAt}, ${userId}, ${needId}, ${amount}) returning id`)
  )[0]?.id as string;
const addPosition = async (
  period: Period,
  { price = 100, number = 1, bidId = null as string | null, userId = owner } = {},
) =>
  (
    await system(sql`insert into promotion_positions (period_id, starts_at, number, user_id, need_id,
        bid_id, price, pay_before)
      values (${period.id}, ${period.startsAt}, ${number}, ${userId}, ${needId}, ${bidId}, ${price},
        now()) returning id`)
  )[0]?.id as string;

beforeAll(async () => {
  database = await createTestDatabase();
  owner = await addUser(database);
  other = await addUser(database);
  admin = await addUser(database);
  await addRole(database, admin, 'country_superadmin', 'IN');
  const { rows: prices } = await database.admin.query(
    `select id from country_prices where country_code = 'IN'`,
  );
  priceId = prices[0].id;
  const { rows: added } = await database.admin.query(
    `insert into needs (author_id, type, title, description, category, country_code, reward_type,
       success_fee, currency, success_conditions, ends_at, status, payment_confirmed_at)
     values ($1, 'service', 'A need', 'Text', 'Software', 'IN', 'success', 1000, 'INR', 'Done',
       now() + interval '30 days', 'published', now()) returning id`,
    [owner],
  );
  needId = added[0].id;
});
afterAll(() => database.drop());

describe('the promotion tables', () => {
  it('get no change from a person, also from an administrator', async () => {
    const period = await addPeriod();
    await addBid(period);
    for (const query of [
      sql`insert into promotion_bids (period_id, starts_at, user_id, need_id, amount)
        values (${period.id}, ${period.startsAt}, ${admin}, ${needId}, 200)`,
      sql`insert into promotion_cities (place_id, country_code, changed_by)
        select id, country_code, ${admin} from places limit 1`,
    ]) {
      expect(await code(run(as(admin), query))).toBe(DENIED);
    }
    const change = sql`update promotion_bids set amount = 300 returning id`;
    expect(await run(as(owner), change)).toEqual([]);
    expect(await code(system(sql`delete from promotion_bids`))).toBe(DENIED);
  });

  it('show a bid only to its owner, and after the close to an administrator', async () => {
    const period = await addPeriod();
    await addBid(period);
    const read = sql`select id from promotion_bids where period_id = ${period.id}`;
    const partnerId = await addPartner(database, other);
    expect(await run(as(owner), read)).toHaveLength(1);
    expect(await run(as(owner, partnerId), read)).toEqual([]);
    expect(await run(as(other), read)).toEqual([]);
    expect(await run(as(admin), read)).toEqual([]);
    await closePeriod(period.id);
    expect(await run(as(admin), read)).toHaveLength(1);
    expect(await run(as(other), read)).toEqual([]);
  });

  it('show an unpaid position only to its buyer and an administrator', async () => {
    const period = await addPeriod(true);
    await addPosition(period);
    const read = sql`select id from promotion_positions where period_id = ${period.id}`;
    expect(await run(as(other), read)).toEqual([]);
    expect(await run(as(owner), read)).toHaveLength(1);
    expect(await run(as(admin), read)).toHaveLength(1);
  });
});

describe('the rules of an auction', () => {
  it('refuse a bid below the minimum, after the close or with a different start', async () => {
    const period = await addPeriod();
    expect(await code(addBid(period, 99))).toBe(CHECK);
    expect(await code(addBid({ ...period, startsAt: '2030-01-01' }))).toBe(CHECK);
    await addBid(period);
    await closePeriod(period.id);
    expect(await code(addBid(period, 200, other))).toBe(CHECK);
  });

  it('refuse a second bid and a second position in one hour (rule 13.10)', async () => {
    const period = await addPeriod();
    await addBid(period);
    expect(await code(addBid(period, 300))).toBe(UNIQUE);
    await closePeriod(period.id);
    await addPosition(period);
    expect(await code(addPosition(period, { number: 2 }))).toBe(UNIQUE);
    expect(await code(addPosition(period, { number: 1, userId: other }))).toBe(UNIQUE);
    expect(await code(addPosition(period, { number: 6, userId: other }))).toBe(CHECK);
  });

  it('refuse a price below the minimum or above the bid (rules 13.7 and 13.8)', async () => {
    const period = await addPeriod();
    const bidId = await addBid(period, 200);
    expect(await code(addPosition(period, { bidId }))).toBe(CHECK);
    await closePeriod(period.id);
    expect(await code(addPosition(period, { bidId, price: 201 }))).toBe(CHECK);
    expect(await code(addPosition(period, { bidId, price: 99 }))).toBe(CHECK);
    expect(await code(addPosition(period, { bidId, price: 200, userId: other }))).toBe(CHECK);
    await addPosition(period, { bidId, price: 200 });
  });

  it('refuse a position without a payment, and a position that comes back', async () => {
    const id = await addPosition(await addPeriod(true));
    const set = (status: string) =>
      system(sql`update promotion_positions set status = ${status} where id = ${id}`);
    expect(await code(set('paid'))).toBe(DENIED);
    await set('ended');
    expect(await code(set('waiting'))).toBe(DENIED);
    expect(await code(set('paid'))).toBe(DENIED);
  });

  it('refuse a payment of a promotion without a position', async () => {
    const pay = sql`insert into payments (user_id, kind, price_id, country_code, amount, currency,
      provider, expires_at) values (${owner}, 'promotion', ${priceId}, 'IN', 100, 'INR', 'test', now())`;
    expect(await code(system(pay))).toBe(CHECK);
  });
});
