import type { ActorIdentity } from '@dh/db';
import { addPlan, addRole, addUser, createTestDatabase, type TestDatabase } from '@dh/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  PlanRequiredError,
  ValidationError,
} from '../src/errors.ts';
import { admin, money, needs, promotions } from '../src/index.ts';

let database: TestDatabase;
let boss: ActorIdentity;
let indiaBoss: ActorIdentity;
let moderator: ActorIdentity;
let mumbai: string;
const provider = money.createTestProvider('http://localhost:3000');
const meta = { requestId: 'request-1' };
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const weak = (userId: string): ActorIdentity => ({ userId, authStrength: 'password' });
const strong = (userId: string): ActorIdentity => ({ userId, authStrength: 'mfa' });
const query = async (text: string, values: unknown[] = []) =>
  (await database.admin.query(text, values)).rows;

/** India is 5 hours and 30 minutes before UTC. Each test uses its own hour. */
let nextHour = 0;
const freshHour = () => {
  nextHour += 1;
  const start = Math.ceil((Date.now() + 3 * HOUR) / HOUR) * HOUR + HOUR / 2;
  return new Date(start + nextHour * HOUR);
};
type Buyer = ActorIdentity & { needId: string };
async function buyer({ hasPlan = true, countryCode = 'IN' } = {}): Promise<Buyer> {
  const identity = weak(await addUser(database, { countryCode }));
  await addPlan(database, identity.userId);
  const need = await needs.create(
    database.app,
    identity,
    {
      type: 'service',
      title: `A need of ${identity.userId.slice(0, 8)}`,
      description: 'We look for a team that can do it.',
      category: 'Software',
      countryCode,
      remote: true,
      rewardType: 'success',
      successFee: 500_000,
      successConditions: 'The contract is signed.',
      endsAt: new Date(Date.now() + 30 * DAY),
    },
    meta,
  );
  await needs.submit(database.app, identity, { needId: need.id, paymentConfirmed: true }, meta);
  if (!hasPlan)
    await query('update subscriptions set stopped_at = now() where user_id = $1', [
      identity.userId,
    ]);
  return { ...identity, needId: need.id };
}
const bid = (by: Buyer, startsAt: Date, amount: number, placeId?: string) =>
  promotions.bid(database.app, by, { needId: by.needId, startsAt, amount, placeId }, meta);
const buy = (by: Buyer, startsAt: Date, placeId?: string) =>
  promotions.buy(database.app, provider, by, { needId: by.needId, startsAt, placeId }, meta);
const close = () => promotions.closePeriods(database.app);
const mine = (by: ActorIdentity) => promotions.listMine(database.app, by, {});
const current = (by: ActorIdentity, placeId?: string) =>
  promotions.listCurrent(database.app, by, { placeId });

/** Moves a period in time. The rows of a period all have its start. */
async function move(from: Date, to: Date): Promise<Date> {
  for (const table of ['promotion_periods', 'promotion_bids', 'promotion_positions']) {
    await query(`update ${table} set starts_at = $2 where starts_at = $1`, [from, to]);
  }
  return to;
}
/** The half hour that comes next, 30 to 90 minutes from now. It is a full hour in India. */
const soon = () => {
  const half = Math.floor(Date.now() / HOUR) * HOUR + HOUR / 2;
  return new Date(half - Date.now() > HOUR / 2 ? half : half + HOUR);
};
/** The hour that operates now in India. */
const present = () => {
  const half = Math.floor(Date.now() / HOUR) * HOUR + HOUR / 2;
  return new Date(half <= Date.now() ? half : half - HOUR);
};
/** Removes the rows of one hour, thus a test can use the same hour again. */
async function clear(startsAt: Date): Promise<void> {
  await query(`update promotion_positions set status = 'ended' where starts_at = $1`, [startsAt]);
  await move(startsAt, new Date(startsAt.getTime() - (100 + nextHour++) * DAY));
}
const event = async (paymentId: string, type: 'paid' | 'reversed' = 'paid') => {
  const [{ amount, currency }] = await query('select * from payments where id = $1', [paymentId]);
  const id = `${paymentId}-${type}`;
  const signed = money.signTestEvent({ id, type, paymentId, amount: Number(amount), currency });
  await money.receiveEvent(database.app, provider, signed.body, signed.headers);
};
const balances = async (paymentId: string) =>
  Object.fromEntries(
    (
      await query(
        `select account, sum(amount)::int as total from ledger_entries where payment_id = $1
         group by account having sum(amount) <> 0`,
        [paymentId],
      )
    ).map((row) => [row.account, row.total]),
  );

beforeAll(async () => {
  database = await createTestDatabase();
  boss = strong(await addUser(database));
  indiaBoss = strong(await addUser(database));
  moderator = strong(await addUser(database));
  await addRole(database, boss.userId, 'global_superadmin');
  await addRole(database, indiaBoss.userId, 'country_superadmin', 'IN');
  await addRole(database, moderator.userId, 'moderator', 'IN');
  mumbai = (await query(`select id from places where city = 'Mumbai'`))[0].id;
});
afterAll(async () => {
  const [total] = await query('select coalesce(sum(amount), 0)::int as total from ledger_entries');
  expect(total.total).toBe(0);
  await database.drop();
});

describe('a bid', () => {
  it('is only possible with a plan, for an own public need', async () => {
    const owner = await buyer();
    const other = await buyer();
    const noPlan = await buyer({ hasPlan: false });
    const hour = freshHour();
    await expect(bid(noPlan, hour, 1000)).rejects.toThrow(PlanRequiredError);
    await expect(bid({ ...owner, needId: other.needId }, hour, 1000)).rejects.toThrow(
      ForbiddenError,
    );
    await needs.close(database.app, other, other.needId, meta);
    await expect(bid(other, hour, 1000)).rejects.toThrow(ConflictError);
  });

  it('needs a full local hour, the minimum price and an open period', async () => {
    const owner = await buyer();
    const hour = freshHour();
    await expect(bid(owner, new Date(hour.getTime() + HOUR / 2), 1000)).rejects.toThrow(
      ValidationError,
    );
    // The base price is 500. Without demand, the factor is 0.5.
    await expect(bid(owner, hour, 249)).rejects.toThrow(ValidationError);
    await expect(bid(owner, hour, 1.5)).rejects.toThrow(ValidationError);
    await expect(bid(owner, new Date(hour.getTime() + 8 * DAY), 1000)).rejects.toThrow(
      ConflictError,
    );
    await expect(bid(owner, soon(), 1000)).rejects.toThrow(ConflictError);
    await bid(owner, hour, 250);
  });

  it('replaces the old bid of the person, and one hour has one bid (rule 13.10)', async () => {
    const owner = await buyer();
    const hour = freshHour();
    const first = await bid(owner, hour, 1000);
    expect(await bid(owner, hour, 2000)).toEqual(first);
    await admin.setPromotionCity(
      database.app,
      indiaBoss,
      { id: mumbai, isOpen: true, reason: 'High demand' },
      meta,
    );
    await expect(bid(owner, hour, 2000, mumbai)).rejects.toThrow(ConflictError);
    expect((await mine(owner)).bids).toMatchObject([{ id: first.id, amount: 2000, city: null }]);
  });

  it('is one row if two requests come together', async () => {
    const owner = await buyer();
    const hour = freshHour();
    await Promise.all([bid(owner, hour, 1000), bid(owner, hour, 1100)]);
    expect((await mine(owner)).bids).toHaveLength(1);
  });

  it('is secret, and the owner can cancel it before the close', async () => {
    const owner = await buyer();
    const other = await buyer();
    const hour = freshHour();
    const { id } = await bid(owner, hour, 1000);
    await expect(promotions.cancelBid(database.app, other, id, meta)).rejects.toThrow(
      NotFoundError,
    );
    const list = await promotions.listPeriods(database.app, other, {
      countryCode: 'IN',
      from: hour,
    });
    expect(list.items[0]).toMatchObject({ startsAt: hour, state: 'bid', free: 5, ownBid: null });
    await promotions.cancelBid(database.app, owner, id, meta);
    expect((await mine(owner)).bids).toEqual([]);
    await expect(promotions.cancelBid(database.app, owner, id, meta)).rejects.toThrow(
      ConflictError,
    );
  });
});

describe('the periods', () => {
  it('are 24 local hours, also with a half hour and on a day with a clock change', async () => {
    const owner = await buyer();
    const india = await promotions.listPeriods(database.app, owner, { countryCode: 'IN' });
    expect(india.items).toHaveLength(24);
    expect(india.items.every(({ startsAt }) => startsAt.getUTCMinutes() === 30)).toBe(true);
    expect(india).toMatchObject({ currency: 'INR', timeZone: 'Asia/Kolkata' });
    const usa = await promotions.listPeriods(database.app, owner, { countryCode: 'US' });
    expect(usa.items.every(({ startsAt }) => startsAt.getUTCMinutes() === 0)).toBe(true);
    expect(new Set(usa.items.map(({ startsAt }) => startsAt.getTime())).size).toBe(24);
  });

  it('cost more after days with many bids (rule 13.4)', async () => {
    const owner = await buyer();
    const hour = freshHour();
    const read = async () =>
      (await promotions.listPeriods(database.app, owner, { countryCode: 'IN', from: hour }))
        .items[0]?.minimumPrice;
    expect(await read()).toBe(250);
    const [price] = await query(`select id from country_prices where country_code = 'IN'`);
    // 70 bids for the same local hour in 7 days: an average of 10, and a factor of 1.5.
    const [period] = await query(
      `insert into promotion_periods (country_code, starts_at, price_id, minimum_price, price_step,
         currency, closed_at) values ('IN', $1, $2, 250, 13, 'INR', now()) returning id`,
      [new Date(hour.getTime() - 3 * DAY), price.id],
    );
    await query('alter table promotion_bids disable trigger user');
    await query(
      `insert into promotion_bids (period_id, starts_at, user_id, need_id, amount, status)
       select $1, $2, $3, $4, 250, 'lost' from generate_series(1, 70)`,
      [period.id, new Date(hour.getTime() - 3 * DAY), owner.userId, owner.needId],
    );
    await query('alter table promotion_bids enable trigger user');
    expect(await read()).toBe(750);
  });

  it('of a city need the decision of a superadmin of its country (rule 13.3)', async () => {
    const owner = await buyer();
    const [pune] = await query(`select id from places where city = 'Pune'`);
    const [boston] = await query(`select id from places where country_code = 'US' limit 1`);
    await expect(bid(owner, freshHour(), 1000, pune.id)).rejects.toThrow(NotFoundError);
    const open = (by: ActorIdentity, id: string) =>
      admin.setPromotionCity(database.app, by, { id, isOpen: true, reason: 'High demand' }, meta);
    await expect(open(moderator, pune.id)).rejects.toThrow(ForbiddenError);
    await expect(open(indiaBoss, boston.id)).rejects.toThrow(NotFoundError);
    await open(indiaBoss, pune.id);
    await bid(owner, freshHour(), 1000, pune.id);
    const cities = await promotions.listCities(database.app, owner, 'IN');
    expect(cities.map(({ city }) => city)).toContain('Pune');
    const all = await admin.listPromotionCities(database.app, indiaBoss);
    expect(all.find(({ placeId }) => placeId === pune.id)).toMatchObject({ isOpen: true });
    expect(all.every(({ countryCode }) => countryCode === 'IN')).toBe(true);
  });
});

describe('the close', () => {
  it('gives five positions with the correct prices, one time (rules 13.5 to 13.8)', async () => {
    const buyers = await Promise.all(Array.from({ length: 6 }, () => buyer()));
    const amounts = [1000, 900, 800, 700, 600, 500];
    const hour = freshHour();
    for (const [index, amount] of amounts.entries())
      await bid(buyers[index] as Buyer, hour, amount);
    const start = await move(hour, soon());
    const closed = await Promise.all([close(), close()]);
    expect(closed[0] + closed[1]).toBe(1);
    const rows = await query(
      `select number, price::int, status, user_id from promotion_positions where starts_at = $1
       order by number`,
      [start],
    );
    // The step is 5% of 250.
    expect(rows).toEqual(
      [913, 813, 713, 613, 513].map((price, index) => ({
        number: index + 1,
        price,
        status: 'waiting',
        user_id: buyers[index]?.userId,
      })),
    );
    const topics = await query(
      `select topic from outbox_events where topic like 'promotion.%' order by topic`,
    );
    expect(topics.map(({ topic }) => topic)).toEqual([
      'promotion.lost',
      ...Array(5).fill('promotion.won'),
    ]);
    await clear(start);
  });

  it('refuses a winner who is suspended, has no plan or closed the need', async () => {
    const [good, suspended, noPlan, closed] = (await Promise.all(
      Array.from({ length: 4 }, () => buyer()),
    )) as [Buyer, Buyer, Buyer, Buyer];
    const hour = freshHour();
    for (const by of [good, suspended, noPlan, closed]) await bid(by, hour, 1000);
    await query(`update users set status = 'suspended' where id = $1`, [suspended.userId]);
    await query('update subscriptions set stopped_at = now() where user_id = $1', [noPlan.userId]);
    await needs.close(database.app, closed, closed.needId, meta);
    const start = await move(hour, soon());
    await close();
    const rows = await query(
      'select user_id, price::int from promotion_positions where starts_at = $1',
      [start],
    );
    expect(rows).toEqual([{ user_id: good.userId, price: 250 }]);
    await clear(start);
  });

  it('gives no position if the hour started', async () => {
    const owner = await buyer();
    const hour = freshHour();
    await bid(owner, hour, 1000);
    const start = await move(hour, present());
    await close();
    expect((await mine(owner)).positions.items).toEqual([]);
    await clear(start);
  });
});

describe('a position', () => {
  /** One paid position. */
  async function sold(by: Buyer, startsAt = soon()) {
    const { paymentId } = await buy(by, startsAt);
    await event(paymentId);
    return { paymentId, startsAt };
  }

  it('shows after the payment, in its hour, and only to a user of the country', async () => {
    const owner = await buyer();
    const reader = weak(await addUser(database));
    const foreigner = weak(await addUser(database, { countryCode: 'US' }));
    const { paymentId, startsAt } = await sold(owner);
    // The minimum price and 18% tax.
    expect((await query('select amount::int from payments where id = $1', [paymentId]))[0]).toEqual(
      { amount: 295 },
    );
    expect(await balances(paymentId)).toEqual({
      provider: 295,
      promotion_income: -250,
      tax_payable: -45,
    });
    expect(await current(reader)).toEqual([]);
    const start = await move(startsAt, present());
    const shown = await current(reader);
    expect(shown).toMatchObject([{ number: 1, need: { id: owner.needId } }]);
    expect(await current(foreigner)).toEqual([]);
    expect(await current(reader, mumbai)).toEqual([]);
    // A need that is closed does not show.
    await needs.close(database.app, owner, owner.needId, meta);
    expect(await current(reader)).toEqual([]);
    await clear(start);
  });

  it('can be bought by five persons only, also at the same time (rule 13.9)', async () => {
    const buyers = await Promise.all(Array.from({ length: 7 }, () => buyer()));
    const start = soon();
    const results = await Promise.allSettled(buyers.map((by) => buy(by, start)));
    expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(5);
    const winner = buyers[results.findIndex(({ status }) => status === 'fulfilled')] as Buyer;
    await expect(buy(winner, start)).rejects.toThrow(ConflictError);
    const [taken] = await query(
      `select count(distinct number)::int as total from promotion_positions
       where starts_at = $1 and status <> 'ended'`,
      [start],
    );
    expect(taken.total).toBe(5);
    await clear(start);
  });

  it('is not for sale while the bids are open, or after the start', async () => {
    const owner = await buyer();
    await expect(buy(owner, freshHour())).rejects.toThrow(ConflictError);
    await expect(buy(owner, present())).rejects.toThrow(ConflictError);
  });

  it('becomes free without a payment, and a late payment goes back', async () => {
    const [late, next] = (await Promise.all([buyer(), buyer()])) as [Buyer, Buyer];
    const start = soon();
    const { paymentId } = await buy(late, start);
    expect(await promotions.endUnpaid(database.app)).toBe(0);
    await query(`update promotion_positions set pay_before = now() where user_id = $1`, [
      late.userId,
    ]);
    expect(await promotions.endUnpaid(database.app)).toBe(1);
    const position = (await mine(late)).positions.items[0];
    await expect(
      promotions.pay(database.app, provider, late, position?.id as string),
    ).rejects.toThrow(ConflictError);
    await sold(next, start);
    await event(paymentId);
    await event(paymentId);
    expect((await query('select status from payments where id = $1', [paymentId]))[0].status).toBe(
      'refunded',
    );
    expect(await balances(paymentId)).toEqual({ provider: 295, refund_payable: -295 });
    await clear(start);
  });

  it('uses one checkout if a winner opens the payment page two times', async () => {
    const owner = await buyer();
    const other = await buyer();
    const start = soon();
    const first = await buy(owner, start);
    const id = (await mine(owner)).positions.items[0]?.id as string;
    expect(await promotions.pay(database.app, provider, owner, id)).toEqual(first);
    await expect(promotions.pay(database.app, provider, other, id)).rejects.toThrow(NotFoundError);
    await clear(start);
  });

  it('ends with a refund before the start, but not after it', async () => {
    const owner = await buyer();
    const { paymentId, startsAt } = await sold(owner);
    const refund = (id: string) =>
      admin.refundPayment(database.app, boss, { id, reason: 'An error' }, meta);
    await refund(paymentId);
    expect((await mine(owner)).positions.items[0]?.status).toBe('ended');
    expect(await balances(paymentId)).toEqual({ provider: 295, refund_payable: -295 });
    const second = await sold(owner, startsAt);
    const start = await move(startsAt, present());
    await expect(refund(second.paymentId)).rejects.toThrow(ConflictError);
    await clear(start);
  });

  it('ends if the bank takes the money back', async () => {
    const owner = await buyer();
    const { paymentId, startsAt } = await sold(owner);
    await event(paymentId, 'reversed');
    expect((await mine(owner)).positions.items[0]?.status).toBe('ended');
    await clear(startsAt);
  });

  it('disappears immediately if a superadmin removes it (rules 17.3 and 17.5)', async () => {
    const owner = await buyer();
    const { startsAt } = await sold(owner);
    const start = await move(startsAt, present());
    const [item] = (await admin.listPromotions(database.app, indiaBoss, {})).items;
    expect(item).toMatchObject({ needId: owner.needId, status: 'paid', canRemove: true });
    const id = item?.id as string;
    const remove = (by: ActorIdentity) =>
      admin.removePromotion(database.app, by, { id, reason: 'False information' }, meta);
    await expect(remove(moderator)).rejects.toThrow(ForbiddenError);
    expect(await current(owner)).toHaveLength(1);
    await remove(indiaBoss);
    expect(await current(owner)).toEqual([]);
    await expect(remove(indiaBoss)).rejects.toThrow(ConflictError);
    await clear(start);
  });
});

describe('the base price', () => {
  it('changes with an approved country price (rule 22.2)', async () => {
    const values = {
      countryCode: 'US',
      planPrice: 500,
      commissionBps: 1000,
      taxBps: 0,
      reason: 'More demand',
    };
    const propose = (promotionPrice?: number) =>
      admin.proposePrice(database.app, boss, { ...values, promotionPrice }, meta);
    const second = strong(await addUser(database));
    await addRole(database, second.userId, 'country_superadmin', 'US');
    await expect(propose(0)).rejects.toThrow(ValidationError);
    for (const promotionPrice of [2000, undefined]) {
      const { id } = await propose(promotionPrice);
      await admin.approvePrice(database.app, second, id, meta);
      const list = await promotions.listPeriods(database.app, boss, { countryCode: 'US' });
      expect(list.items[5]?.minimumPrice).toBe(1000);
    }
  });
});
