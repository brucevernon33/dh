import type { ActorIdentity } from '@dh/db';
import { addPlan, addRole, addUser, createTestDatabase, type TestDatabase } from '@dh/db/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { admin, money, trades } from '../src/index.ts';

let database: TestDatabase;
let boss: ActorIdentity;
let second: ActorIdentity;
let country: ActorIdentity;
const provider = money.createTestProvider('http://localhost:3000');
const meta = { requestId: 'request-1' };
const reason = 'A test change';
const DAY = 86_400_000;
const query = async (text: string, values?: unknown[]) =>
  (await database.admin.query(text, values)).rows;
const strong = (userId: string): ActorIdentity => ({ userId, authStrength: 'mfa' });
const member = async (countryCode = 'IN'): Promise<ActorIdentity> => ({
  userId: await addUser(database, { countryCode }),
  authStrength: 'password',
});
const setLevels = (levels: { minPaidUsers: number; planPrice: number }[], by = boss, code = 'IN') =>
  admin.setPriceLevels(database.app, by, { code, levels, reason }, meta);
const settings = (input: Partial<admin.CountrySettingsInput>, by = boss, code = 'IN') =>
  admin.setCountrySettings(database.app, by, { code, reason, ...input }, meta);
const proposals = () =>
  query(
    `select id, plan_price::int, tax_bps, proposed_by, reason from country_prices
     where country_code = 'IN' and status = 'proposed'`,
  );
const indiaOf = async (by: ActorIdentity) =>
  (await admin.priceOverview(database.app, provider, by)).find((row) => row.countryCode === 'IN');
/** Adds an approved price that started this number of days ago. */
const addPrice = (planPrice: number, daysAgo: number) =>
  query(
    `insert into country_prices (country_code, plan_price, commission_bps, tax_bps, starts_at,
       status, reason) values ('IN', $1, 1000, 1800, now() - make_interval(days => $2),
       'approved', 'test')`,
    [planPrice, daysAgo],
  );
const plan = (by: ActorIdentity) => money.getPlan(database.app, by, provider);

beforeAll(async () => {
  database = await createTestDatabase();
  boss = strong(await addUser(database));
  second = strong(await addUser(database));
  country = strong(await addUser(database));
  await addRole(database, boss.userId, 'global_superadmin');
  await addRole(database, second.userId, 'global_superadmin');
  await addRole(database, country.userId, 'country_superadmin', 'IN');
  // The first price of the system is old.
  await query(`update country_prices set starts_at = now() - interval '1 year'`);
});
afterAll(() => database.drop());
beforeEach(() =>
  query(`delete from country_prices where reason in ('test') or status = 'proposed'`),
);

describe('price levels (rules 23.1 to 23.7)', () => {
  it('proposes the price of a level one time, and an administrator approves it', async () => {
    for (const _ of [1, 2]) await addPlan(database, (await member()).userId);
    await addPlan(database, (await member('US')).userId);
    await setLevels([
      { minPaidUsers: 3, planPrice: 900 },
      { minPaidUsers: 9, planPrice: 1200 },
    ]);
    expect((await indiaOf(country))?.paidUsers).toBe(2);
    expect(await admin.proposeLevelPrices(database.app)).toBe(0);
    await addPlan(database, (await member()).userId);
    expect(await admin.proposeLevelPrices(database.app)).toBe(1);
    expect(await admin.proposeLevelPrices(database.app)).toBe(0);
    const [proposal] = await proposals();
    expect(proposal).toMatchObject({ plan_price: 900, tax_bps: 1800, proposed_by: null });
    // The current price stays until the approval.
    expect((await indiaOf(boss))?.planPrice).toBe(500);
    // The same level saved again does not propose again.
    await setLevels([{ minPaidUsers: 3, planPrice: 900 }]);
    expect(await admin.proposeLevelPrices(database.app)).toBe(0);
    await admin.approvePrice(database.app, second, proposal.id, meta);
    expect((await indiaOf(boss))?.planPrice).toBe(900);
    await query('update country_prices set status = $1 where id = $2', ['cancelled', proposal.id]);
  });

  it('never proposes a lower price', async () => {
    await addPrice(2000, 100);
    await setLevels([{ minPaidUsers: 1, planPrice: 700 }]);
    expect(await admin.proposeLevelPrices(database.app)).toBe(0);
  });

  it('refuses levels that are not correct', async () => {
    const level = (minPaidUsers: number, planPrice: number) => ({ minPaidUsers, planPrice });
    await expect(setLevels([level(0, 900)])).rejects.toThrow('one paid user');
    await expect(setLevels([level(5, 900), level(9, 900)])).rejects.toThrow('higher price');
    await expect(setLevels([level(5, 900), level(5, 950)])).rejects.toThrow('more users');
    await expect(setLevels([level(5, 1)])).rejects.toThrow('The price must be');
    await expect(setLevels([level(5, 900)], country, 'US')).rejects.toThrow();
    await expect(setLevels([level(5, 900)], strong((await member()).userId))).rejects.toThrow();
  });
});

describe('the price of a renewal (rule 23.6)', () => {
  it('stays the same for 34 days after a higher price starts', async () => {
    const [user, visitor] = [await member(), await member()];
    await addPlan(database, user.userId, { endsAt: new Date(Date.now() + 20 * DAY) });
    await addPrice(1000, 10);
    expect((await plan(visitor)).price?.total).toBe(1180);
    const own = await plan(user);
    expect(own.price?.total).toBe(590);
    expect(own.higherPrice?.total).toBe(1180);
    expect(own.higherPrice?.from.getTime()).toBeGreaterThan(Date.now() + 23 * DAY);
    const { paymentId } = await money.startPlan(database.app, provider, user);
    expect((await query('select amount::int from payments where id = $1', [paymentId]))[0]).toEqual(
      { amount: 590 },
    );
  });

  it('is the higher price after this time, and a lower price immediately', async () => {
    const user = await member();
    await addPlan(database, user.userId);
    await addPrice(1000, 35);
    expect(await plan(user)).toMatchObject({ price: { total: 1180 }, higherPrice: null });
    await addPrice(600, 1);
    expect(await plan(user)).toMatchObject({ price: { total: 708 }, higherPrice: null });
  });
});

describe('the settings of a country', () => {
  it('has public refund rules (rule 24.5)', async () => {
    const refundRules = 'We give the money back in the first 14 days.';
    await settings({ refundRules, freeAction: false }, country);
    const price = (await money.listPrices(database.app)).find((row) => row.countryCode === 'IN');
    expect(price).toMatchObject({ refundRules, freeAction: false });
    await settings({ freeAction: true }, country);
    await expect(settings({ refundRules: 'short' })).rejects.toThrow('20 to 4,000');
    await expect(settings({})).rejects.toThrow('one value or more');
  });

  it('has limits that only a global superadmin changes (rule 22.6)', async () => {
    await expect(settings({ maxPlanPrice: 5000 }, country)).rejects.toThrow('global superadmin');
    await settings({ minPlanPrice: 400, maxPlanPrice: 900_000 });
    expect(await indiaOf(country)).toMatchObject({ minPlanPrice: 400, maxPlanPrice: 900_000 });
    await expect(settings({ minPlanPrice: 1_000_000 })).rejects.toThrow('above the lowest');
  });

  it('shows only the countries of the administrator', async () => {
    const list = await admin.priceOverview(database.app, provider, country);
    expect(list.map((row) => row.countryCode)).toEqual(['IN']);
    expect(list[0]).toMatchObject({ provider: 'test', status: 'active' });
  });
});

describe('completed trades (rules 21.1.6 and 21.1.9)', () => {
  it('has a range and no exact amount', async () => {
    const rows = await query(
      `select a, r.lowest::int, r.highest::int from unnest(array[1, 199, 200, 499, 500, 999, 510001]::bigint[]) a,
         lateral app.price_range(a) r`,
    );
    expect(rows.map(({ lowest, highest }) => [lowest, highest])).toEqual([
      [1, 2],
      [100, 200],
      [200, 500],
      [200, 500],
      [500, 1000],
      [500, 1000],
      [500_000, 1_000_000],
    ]);
  });

  it('shows only a paid success, in pages, and only to a signed-in person', async () => {
    const [author, referrer, reader] = [await member(), await member(), await member()];
    const add = async (status: string, isPaid: boolean, fee: number) => {
      const [{ id: needId }] = await query('select uuidv7() as id');
      const [{ id }] = await query('select uuidv7() as id');
      // Only the rows that the view reads. The steps of a referral have their own tests.
      await query(`set session_replication_role = replica;
        insert into needs (id, author_id, type, title, description, category, country_code,
          reward_type, success_fee, currency, success_conditions, ends_at, status,
          payment_confirmed_at)
        values ('${needId}', '${author.userId}', 'service', 'Private title', 'text', 'Software',
          'IN', 'success', ${fee}, 'INR', 'done', now(), 'closed', now());
        insert into referrals (id, need_id, referrer_id, country_code, status, source,
          candidate_key, expires_at, protected_until)
        values ('${id}', '${needId}', '${referrer.userId}', 'IN', '${status}', 'direct', '${id}',
          now(), now());
        ${
          isPaid
            ? `insert into payments (user_id, kind, referral_id, price_id, country_code, amount, currency,
          status, provider, expires_at, paid_at)
        values ('${author.userId}', 'reward', '${id}',
          (select id from country_prices where country_code = 'IN' limit 1), 'IN', ${fee}, 'INR', 'paid', 'test', now(),
          now());`
            : ''
        }
        set session_replication_role = origin`);
    };
    await add('successful', true, 510_001);
    await add('successful', false, 1000);
    await add('rejected', true, 1000);
    await add('successful', true, 300);
    const first = await trades.list(database.app, reader, { limit: 1 });
    expect(first.items).toMatchObject([{ kind: 'referral', lowest: 200, highest: 500 }]);
    const next = await trades.list(database.app, reader, { limit: 5, cursor: first.nextCursor });
    expect(next.items).toMatchObject([
      { category: 'Software', countryCode: 'IN', lowest: 500_000, highest: 1_000_000 },
    ]);
    expect(JSON.stringify(next.items)).not.toMatch(/Private title|510001/);
    expect((await trades.list(database.app, reader, { countryCode: 'US' })).items).toEqual([]);
    const { rows } = await database.app.$client.query(
      'select * from app.completed_trades(null, null, 5)',
    );
    expect(rows).toEqual([]);
  });
});
