import { type ActorIdentity, type Db, schema, type Tx, withActor, withContext } from '@dh/db';
import { and, asc, desc, eq, gt, gte, inArray, isNull, lt, lte, sql } from 'drizzle-orm';
import { record } from '../audit/index.ts';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../errors.ts';
import type { RequestMeta } from '../meta.ts';
import { requirePlan } from '../money/access.ts';
import { type Checkout, findOrAdd, openCheckout } from '../money/payments.ts';
import type { PaymentProvider, PaymentProviders } from '../money/provider.ts';
import { becomeSystem, DAY, forEachId, lockPerson, readPrices, share } from '../money/shared.ts';
import {
  isOpen,
  isPublicNeed,
  isRequester,
  type Need,
  readNeed,
  selectNeeds,
  toNeed,
} from '../needs/index.ts';
import { enqueue } from '../outbox/index.ts';
import { decodeCursor, type PageInput, pageLimit, toPage } from '../page.ts';
import { isUuid, uuidv7 } from '../uuid.ts';
import { minimumPrice, POSITIONS, priceStep, selectWinners } from './prices.ts';
import { lockPeriod, lockPosition, type Market, type Period } from './shared.ts';

const {
  countries,
  needs,
  places,
  promotionBids,
  promotionCities,
  promotionPeriods,
  promotionPositions,
  users,
} = schema;

const HOUR = 3_600_000;
const MINUTE = 60_000;
/** The bids close this time before the period. */
const CLOSE = 2 * HOUR;
const LONGEST_WAIT = 7 * DAY;
const WINNER_WAIT = HOUR;
const BUYER_WAIT = 15 * MINUTE;
const DEMAND_DAYS = 7;
const MAX_BID = 100_000_000_000;
const MAX_ACTIVE_BIDS = 100;

export type PeriodInput = {
  /** The need gives the country. */
  needId: string;
  /** No value means: the positions of the country. */
  placeId?: string | null | undefined;
  startsAt: Date;
};

type MarketRow = Market & { timeZone: string; providerMinimum: number };

/** Reads a market that is open. A city needs the decision of an administrator (rule 13.3). */
async function readMarket(
  tx: Tx,
  countryCode: string,
  placeId: string | null | undefined,
): Promise<MarketRow> {
  const [country] = await tx.select().from(countries).where(eq(countries.code, countryCode));
  if (country?.status !== 'active') {
    throw new ConflictError('Promotions are not available in this country.');
  }
  const { providerMinimum } = country;
  if (!placeId) return { countryCode, placeId: null, timeZone: country.timeZone, providerMinimum };
  const [city] = isUuid(placeId)
    ? await tx
        .select({ timeZone: places.timeZone })
        .from(promotionCities)
        .innerJoin(places, eq(places.id, promotionCities.placeId))
        .where(
          and(
            eq(promotionCities.placeId, placeId),
            eq(promotionCities.countryCode, countryCode),
            eq(promotionCities.isOpen, true),
          ),
        )
    : [];
  if (!city) throw new NotFoundError('This city does not have its own positions.');
  return { countryCode, placeId, timeZone: city.timeZone, providerMinimum };
}

const isMarket = ({ countryCode, placeId }: Market) =>
  and(
    eq(promotionPeriods.countryCode, countryCode),
    placeId === null ? isNull(promotionPeriods.placeId) : eq(promotionPeriods.placeId, placeId),
  );

/** The average number of bids in the last days, for each local hour (rule 13.4). */
async function readDemand(tx: Tx, market: MarketRow): Promise<Map<number, number>> {
  const hour = sql<number>`extract(hour from ${promotionPeriods.startsAt}
    at time zone ${market.timeZone}::text)`.mapWith(Number);
  const rows = await tx
    .select({ hour, bids: sql<number>`count(*)`.mapWith(Number) })
    .from(promotionBids)
    .innerJoin(promotionPeriods, eq(promotionPeriods.id, promotionBids.periodId))
    .where(
      and(
        isMarket(market),
        gt(promotionPeriods.startsAt, new Date(Date.now() - DEMAND_DAYS * DAY)),
        lte(promotionPeriods.startsAt, new Date()),
        inArray(promotionBids.status, ['won', 'lost']),
      ),
    )
    // The number is the position in the list of columns.
    .groupBy(sql`1`);
  return new Map(rows.map((row) => [row.hour, row.bids / DEMAND_DAYS]));
}

const localHour = (time: Date, timeZone: string) =>
  Number(
    new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone }).format(time),
  );

/** A period starts at a full hour of the local time. India is 30 minutes different from UTC. */
const isLocalHour = (time: Date, timeZone: string) =>
  time.getTime() % MINUTE === 0 &&
  new Intl.DateTimeFormat('en-GB', { minute: 'numeric', timeZone }).format(time) === '0';

async function readPrice(tx: Tx, market: MarketRow) {
  const [price] = await readPrices(tx, market.countryCode);
  if (!price) throw new ConflictError('Promotions are not available in this country.');
  return price;
}

/** Reads the period, or makes it. The caller holds the lock and has the `system` context. */
async function openPeriod(tx: Tx, market: MarketRow, startsAt: Date): Promise<Period> {
  const [found] = await tx
    .select()
    .from(promotionPeriods)
    .where(and(isMarket(market), eq(promotionPeriods.startsAt, startsAt)));
  if (found) return found;
  const price = await readPrice(tx, market);
  const demand = (await readDemand(tx, market)).get(localHour(startsAt, market.timeZone)) ?? 0;
  const minimum = minimumPrice(price.promotionPrice, demand, market.providerMinimum);
  const [added] = await tx
    .insert(promotionPeriods)
    .values({
      countryCode: market.countryCode,
      placeId: market.placeId,
      startsAt,
      priceId: price.id,
      minimumPrice: minimum,
      priceStep: priceStep(minimum),
      currency: price.currency,
    })
    .returning();
  return added as Period;
}

/** The rules that are the same for a bid and a purchase. */
async function checkBuyer(tx: Tx, userId: string, input: PeriodInput) {
  await lockPerson(tx, userId);
  const need = await readNeed(tx, userId, input.needId);
  if (!isRequester(need)) throw new ForbiddenError('You can promote only your own needs.');
  if (!isOpen(need)) throw new ConflictError('You can promote only a public need.');
  if (need.testPartnerId !== null) throw new ConflictError('Test data has no promotion.');
  if (need.endsAt.getTime() <= input.startsAt.getTime()) {
    throw new ConflictError('The need ends before this period.');
  }
  await requirePlan(tx, userId);
  const market = await readMarket(tx, need.countryCode, input.placeId);
  const { startsAt } = input;
  if (!isLocalHour(startsAt, market.timeZone)) {
    throw new ValidationError('A period starts at a full hour of the local time.');
  }
  return { need, market };
}

const saveAction = (
  tx: Tx,
  userId: string,
  action: 'promotion.bid' | 'promotion.bid_cancelled' | 'promotion.bought',
  target: { id: string; countryCode: string },
  meta: RequestMeta,
) =>
  record(tx, {
    actorUserId: userId,
    action,
    targetType: 'promotion',
    targetId: target.id,
    countryCode: target.countryCode,
    requestId: meta.requestId,
  });

/** Adds a bid, or changes the bid of the person for this hour (rule 13.5). */
export async function bid(
  db: Db,
  identity: ActorIdentity,
  input: PeriodInput & { amount: number },
  meta: RequestMeta,
): Promise<{ id: string }> {
  const { amount, startsAt, needId } = input;
  const { userId } = identity;
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount > MAX_BID) {
    throw new ValidationError('The bid is not correct.');
  }
  return withActor(db, identity, async (tx) => {
    const { market } = await checkBuyer(tx, userId, input);
    const wait = startsAt.getTime() - Date.now();
    if (wait > LONGEST_WAIT) {
      throw new ConflictError('The bids for this period start 7 days before it.');
    }
    if (wait <= CLOSE) throw new ConflictError('The bids for this period are closed.');
    const [old] = await tx
      .select()
      .from(promotionBids)
      .where(
        and(
          eq(promotionBids.userId, userId),
          eq(promotionBids.startsAt, startsAt),
          eq(promotionBids.status, 'active'),
        ),
      );
    const id = old?.id ?? uuidv7();
    await saveAction(tx, userId, 'promotion.bid', { id, countryCode: market.countryCode }, meta);
    await becomeSystem(tx);
    await lockPeriod(tx, { ...market, startsAt });
    const period = await openPeriod(tx, market, startsAt);
    if (period.closedAt) throw new ConflictError('The bids for this period are closed.');
    if (amount < period.minimumPrice) {
      throw new ValidationError(
        `The bid must be ${period.minimumPrice} or more in the smallest unit of ${period.currency}.`,
      );
    }
    if (old && old.periodId !== period.id) {
      throw new ConflictError('You have a bid for this hour in a different place.');
    }
    if (old) {
      await tx
        .update(promotionBids)
        .set({ needId, amount, ...(amount !== old.amount && { bidAt: new Date() }) })
        .where(eq(promotionBids.id, id));
      return { id };
    }
    const active = await tx.$count(
      promotionBids,
      and(eq(promotionBids.userId, userId), eq(promotionBids.status, 'active')),
    );
    if (active >= MAX_ACTIVE_BIDS) throw new ConflictError('You have too many open bids.');
    await tx
      .insert(promotionBids)
      .values({ id, periodId: period.id, startsAt, userId, needId, amount, bidAt: new Date() });
    return { id };
  });
}

export function cancelBid(
  db: Db,
  identity: ActorIdentity,
  id: string,
  meta: RequestMeta,
): Promise<{ id: string }> {
  return withActor(db, identity, async (tx) => {
    const { userId } = identity;
    const [found] = isUuid(id)
      ? await tx
          .select({ period: promotionPeriods })
          .from(promotionBids)
          .innerJoin(promotionPeriods, eq(promotionPeriods.id, promotionBids.periodId))
          .where(and(eq(promotionBids.id, id), eq(promotionBids.userId, userId)))
      : [];
    if (!found) throw new NotFoundError();
    const { period } = found;
    await saveAction(tx, userId, 'promotion.bid_cancelled', { ...period, id }, meta);
    await becomeSystem(tx);
    await lockPeriod(tx, period);
    const changed = await tx
      .update(promotionBids)
      .set({ status: 'cancelled' })
      .where(
        and(
          eq(promotionBids.id, id),
          eq(promotionBids.status, 'active'),
          // The worker possibly did not select the winners yet.
          gt(promotionBids.startsAt, new Date(Date.now() + CLOSE)),
        ),
      )
      .returning({ id: promotionBids.id });
    if (changed.length === 0) throw new ConflictError('The bids for this period are closed.');
    return { id };
  });
}

/** Selects the winners one time. The caller holds the lock and has the `system` context. */
async function closePeriod(tx: Tx, period: Period): Promise<void> {
  const now = Date.now();
  await tx
    .update(promotionPeriods)
    .set({ closedAt: new Date(now) })
    .where(eq(promotionPeriods.id, period.id));
  const bids = await tx
    .select({
      id: promotionBids.id,
      amount: promotionBids.amount,
      bidAt: promotionBids.bidAt,
      userId: promotionBids.userId,
      needId: promotionBids.needId,
      /** The state possibly changed after the bid. */
      isValid: sql<boolean>`${users.status} = 'active' and app.has_plan(${promotionBids.userId})
        and ${isPublicNeed()}`,
    })
    .from(promotionBids)
    .innerJoin(users, eq(users.id, promotionBids.userId))
    .innerJoin(needs, eq(needs.id, promotionBids.needId))
    .where(and(eq(promotionBids.periodId, period.id), eq(promotionBids.status, 'active')));
  // The worker was away for a long time. Nobody can pay for an hour that started.
  const isLate = period.startsAt.getTime() <= now;
  const winners = selectWinners(isLate ? [] : bids.filter((item) => item.isValid), {
    minimum: period.minimumPrice,
    step: period.priceStep,
  });
  const won = winners.map((winner) => winner.bid.id);
  const isActive = and(eq(promotionBids.periodId, period.id), eq(promotionBids.status, 'active'));
  if (won.length > 0) {
    await tx
      .update(promotionBids)
      .set({ status: 'won' })
      .where(and(isActive, inArray(promotionBids.id, won)));
    await tx.insert(promotionPositions).values(
      winners.map(({ bid: { id, userId, needId }, number, price }) => ({
        periodId: period.id,
        startsAt: period.startsAt,
        number,
        userId,
        needId,
        bidId: id,
        price,
        payBefore: new Date(Math.min(now + WINNER_WAIT, period.startsAt.getTime())),
      })),
    );
  }
  await tx.update(promotionBids).set({ status: 'lost' }).where(isActive);
  for (const { id, userId } of bids) {
    const topic = won.includes(id) ? 'promotion.won' : 'promotion.lost';
    await enqueue(tx, { topic, payload: { userId }, idempotencyKey: `${topic}:${id}` });
  }
}

/** Closes the bids of each period that starts soon. The worker calls this function. */
export async function closePeriods(
  db: Db,
  onError?: (error: unknown) => void,
  limit = 200,
): Promise<number> {
  const isDue = () =>
    and(
      isNull(promotionPeriods.closedAt),
      lte(promotionPeriods.startsAt, new Date(Date.now() + CLOSE)),
    );
  const due = await withContext(db, 'system', (tx) =>
    tx
      .select({ id: promotionPeriods.id })
      .from(promotionPeriods)
      .where(isDue())
      .orderBy(asc(promotionPeriods.startsAt))
      .limit(limit),
  );
  const read = (tx: Tx, id: string) =>
    tx
      .select()
      .from(promotionPeriods)
      .where(and(eq(promotionPeriods.id, id), isDue()));
  return forEachId(
    db,
    due.map(({ id }) => id),
    async (tx, id) => {
      const [first] = await read(tx, id);
      if (!first) return false;
      await lockPeriod(tx, first);
      const [period] = await read(tx, id);
      if (!period) return false;
      await closePeriod(tx, period);
      return true;
    },
    onError,
  );
}

/** Makes each position free that got no payment in time. The worker calls this function. */
export function endUnpaid(db: Db): Promise<number> {
  return withContext(db, 'system', async (tx) => {
    const ended = await tx
      .update(promotionPositions)
      .set({ status: 'ended' })
      .where(
        and(
          eq(promotionPositions.status, 'waiting'),
          lte(promotionPositions.payBefore, sql`now()`),
        ),
      )
      .returning({ id: promotionPositions.id });
    return ended.length;
  });
}

const addCheckout = async (
  tx: Tx,
  provider: PaymentProvider | PaymentProviders,
  positionId: string,
) => {
  const { position, period } = await lockPosition(tx, positionId);
  if (position.status !== 'waiting' || position.payBefore.getTime() <= Date.now()) {
    throw new ConflictError('The time for this payment ended.');
  }
  // The price of the period has the tax of that time.
  const [price] = await tx
    .select({ taxBps: schema.countryPrices.taxBps })
    .from(schema.countryPrices)
    .where(eq(schema.countryPrices.id, period.priceId));
  const tax = share(position.price, price?.taxBps ?? 0);
  return findOrAdd(tx, provider, {
    userId: position.userId,
    kind: 'promotion',
    positionId,
    priceId: period.priceId,
    countryCode: period.countryCode,
    amount: position.price + tax,
    tax,
    currency: period.currency,
    expiresAt: position.payBefore,
  });
};

/** Buys a free position at the minimum price after the bids close (rule 13.9). */
export async function buy(
  db: Db,
  provider: PaymentProvider | PaymentProviders,
  identity: ActorIdentity,
  input: PeriodInput,
  meta: RequestMeta,
): Promise<Checkout> {
  const { userId } = identity;
  const { startsAt, needId } = input;
  const payment = await withActor(db, identity, async (tx) => {
    const { market } = await checkBuyer(tx, userId, input);
    const wait = startsAt.getTime() - Date.now();
    if (wait > CLOSE) throw new ConflictError('The bids for this period are open. Make a bid.');
    if (wait <= 0) throw new ConflictError('This period started.');
    const id = uuidv7();
    const target = { id, countryCode: market.countryCode };
    await saveAction(tx, userId, 'promotion.bought', target, meta);
    await becomeSystem(tx);
    await lockPeriod(tx, { ...market, startsAt });
    const period = await openPeriod(tx, market, startsAt);
    if (!period.closedAt) await closePeriod(tx, period);
    // An old position without a payment must not stop this purchase.
    await tx
      .update(promotionPositions)
      .set({ status: 'ended' })
      .where(
        and(
          eq(promotionPositions.periodId, period.id),
          eq(promotionPositions.status, 'waiting'),
          lte(promotionPositions.payBefore, new Date()),
        ),
      );
    const taken = await tx
      .select({ number: promotionPositions.number })
      .from(promotionPositions)
      .where(
        and(
          eq(promotionPositions.periodId, period.id),
          inArray(promotionPositions.status, ['waiting', 'paid']),
        ),
      );
    const own = await tx.$count(
      promotionPositions,
      and(
        eq(promotionPositions.userId, userId),
        eq(promotionPositions.startsAt, startsAt),
        inArray(promotionPositions.status, ['waiting', 'paid']),
      ),
    );
    if (own > 0) throw new ConflictError('You have a position for this hour.');
    const number = Array.from({ length: POSITIONS }, (_, index) => index + 1).find(
      (value) => !taken.some((item) => item.number === value),
    );
    if (number === undefined) throw new ConflictError('All positions of this hour are sold.');
    await tx.insert(promotionPositions).values({
      id,
      periodId: period.id,
      startsAt,
      number,
      userId,
      needId,
      price: period.minimumPrice,
      payBefore: new Date(Math.min(Date.now() + BUYER_WAIT, startsAt.getTime())),
    });
    return addCheckout(tx, provider, id);
  });
  return openCheckout(db, provider, payment);
}

/** Opens the payment page for a position that the person won or selected. */
export async function pay(
  db: Db,
  provider: PaymentProvider | PaymentProviders,
  identity: ActorIdentity,
  positionId: string,
): Promise<Checkout> {
  const payment = await withActor(db, identity, async (tx) => {
    const [own] = isUuid(positionId)
      ? await tx
          .select({ id: promotionPositions.id })
          .from(promotionPositions)
          .where(
            and(
              eq(promotionPositions.id, positionId),
              eq(promotionPositions.userId, identity.userId),
            ),
          )
      : [];
    if (!own) throw new NotFoundError();
    await becomeSystem(tx);
    return addCheckout(tx, provider, own.id);
  });
  return openCheckout(db, provider, payment);
}

export type PeriodView = {
  startsAt: Date;
  /** `bid`: bids are open. `buy`: a person can buy a free position. `closed`: nothing is possible. */
  state: 'bid' | 'buy' | 'closed';
  minimumPrice: number;
  priceStep: number;
  tax: number;
  free: number;
  /** The highest price of the active bid of the actor. */
  ownBid: { id: string; amount: number; needId: string } | null;
};

/** Shows 24 hours of one market with their prices (rule 13.2). */
export function listPeriods(
  db: Db,
  identity: ActorIdentity,
  input: { countryCode: string; placeId?: string | undefined; from?: Date | undefined },
) {
  const { userId } = identity;
  return withActor(db, identity, async (tx) => {
    const market = await readMarket(tx, input.countryCode, input.placeId);
    const now = Date.now();
    const from = Math.min(Math.max(input.from?.getTime() ?? now, now), now + LONGEST_WAIT);
    const { rows } = await tx.execute<{ first: Date | string }>(
      sql`select date_trunc('hour', ${new Date(from).toISOString()}::timestamptz,
        ${market.timeZone}::text) as first`,
    );
    const first = new Date(rows[0]?.first as string).getTime();
    const hours = Array.from({ length: 24 }, (_, index) => new Date(first + index * HOUR));
    const inRange = and(
      gte(promotionPeriods.startsAt, new Date(first)),
      lt(promotionPeriods.startsAt, new Date(first + 24 * HOUR)),
    );
    // After this line, select only the rows of the actor, and totals without a person.
    await becomeSystem(tx);
    const price = await readPrice(tx, market);
    const demand = await readDemand(tx, market);
    const periods = await tx
      .select({
        period: promotionPeriods,
        taken: sql<number>`(select count(*) from ${promotionPositions}
          where ${promotionPositions.periodId} = ${promotionPeriods.id}
            and (${promotionPositions.status} = 'paid' or (${promotionPositions.status} = 'waiting'
              and ${promotionPositions.payBefore} > now())))`.mapWith(Number),
      })
      .from(promotionPeriods)
      .where(and(isMarket(market), inRange));
    const own = await tx
      .select({
        id: promotionBids.id,
        amount: promotionBids.amount,
        needId: promotionBids.needId,
        periodId: promotionBids.periodId,
      })
      .from(promotionBids)
      .innerJoin(promotionPeriods, eq(promotionPeriods.id, promotionBids.periodId))
      .where(
        and(
          isMarket(market),
          inRange,
          eq(promotionBids.userId, userId),
          eq(promotionBids.status, 'active'),
        ),
      );
    const items = hours.map((startsAt): PeriodView => {
      const found = periods.find(({ period }) => period.startsAt.getTime() === startsAt.getTime());
      const wait = startsAt.getTime() - now;
      const minimum =
        found?.period.minimumPrice ??
        minimumPrice(
          price.promotionPrice,
          demand.get(localHour(startsAt, market.timeZone)) ?? 0,
          market.providerMinimum,
        );
      const ownBid = own.find((item) => item.periodId === found?.period.id);
      const isClosed = wait <= 0 || wait > LONGEST_WAIT;
      return {
        startsAt,
        state: isClosed ? 'closed' : wait > CLOSE ? 'bid' : 'buy',
        minimumPrice: minimum,
        priceStep: found?.period.priceStep ?? priceStep(minimum),
        tax: share(minimum, price.taxBps),
        free: POSITIONS - (found?.taken ?? 0),
        ownBid: ownBid ? { id: ownBid.id, amount: ownBid.amount, needId: ownBid.needId } : null,
      };
    });
    return { timeZone: market.timeZone, currency: price.currency, taxBps: price.taxBps, items };
  });
}
export type PeriodList = Awaited<ReturnType<typeof listPeriods>>;

/** The cities that have their own positions. */
export const listCities = (db: Db, identity: ActorIdentity, countryCode: string) =>
  withActor(db, identity, (tx) =>
    tx
      .select({ placeId: places.id, city: places.city, state: places.state })
      .from(promotionCities)
      .innerJoin(places, eq(places.id, promotionCities.placeId))
      .where(and(eq(promotionCities.countryCode, countryCode), eq(promotionCities.isOpen, true)))
      .orderBy(asc(places.city)),
  );

/**
 * The sponsored needs of this hour, for the country of the actor or for one city (rule 13.1).
 * Row-level security and the filter remove a need that is hidden, closed or test data.
 */
export function listCurrent(
  db: Db,
  identity: ActorIdentity,
  input: { placeId?: string | undefined } = {},
): Promise<{ number: number; need: Need }[]> {
  return withActor(db, identity, async (tx) => {
    const { placeId } = input;
    if (placeId !== undefined && !isUuid(placeId)) throw new NotFoundError();
    const rows = await tx
      .select({ number: promotionPositions.number, needId: promotionPositions.needId })
      .from(promotionPositions)
      .innerJoin(promotionPeriods, eq(promotionPeriods.id, promotionPositions.periodId))
      .where(
        and(
          eq(promotionPositions.status, 'paid'),
          isNull(promotionPositions.removedAt),
          lte(promotionPositions.startsAt, sql`now()`),
          gt(promotionPositions.startsAt, sql`now() - interval '1 hour'`),
          placeId
            ? eq(promotionPeriods.placeId, placeId)
            : and(
                isNull(promotionPeriods.placeId),
                eq(promotionPeriods.countryCode, sql`app.user_country(${identity.userId})`),
              ),
        ),
      )
      .orderBy(asc(promotionPositions.number));
    if (rows.length === 0) return [];
    const found = await selectNeeds(tx, identity.userId).where(
      and(
        inArray(
          needs.id,
          rows.map((row) => row.needId),
        ),
        isPublicNeed(),
      ),
    );
    return rows.flatMap(({ number, needId }) => {
      const need = found.find((item) => item.id === needId);
      return need ? [{ number, need: toNeed(need) }] : [];
    });
  });
}

/** The active bids and the positions of the actor. */
export function listMine(db: Db, identity: ActorIdentity, page: PageInput) {
  return withActor(db, identity, async (tx) => {
    const { userId } = identity;
    const before = decodeCursor(page.cursor);
    const limit = pageLimit(page.limit);
    const common = {
      startsAt: promotionPeriods.startsAt,
      countryCode: promotionPeriods.countryCode,
      city: places.city,
      currency: promotionPeriods.currency,
      needTitle: needs.title,
    };
    const bids = await tx
      .select({
        id: promotionBids.id,
        needId: promotionBids.needId,
        amount: promotionBids.amount,
        ...common,
      })
      .from(promotionBids)
      .innerJoin(promotionPeriods, eq(promotionPeriods.id, promotionBids.periodId))
      .leftJoin(places, eq(places.id, promotionPeriods.placeId))
      .leftJoin(needs, eq(needs.id, promotionBids.needId))
      .where(and(eq(promotionBids.userId, userId), eq(promotionBids.status, 'active')))
      .orderBy(asc(promotionPeriods.startsAt));
    const rows = await tx
      .select({
        id: promotionPositions.id,
        needId: promotionPositions.needId,
        number: promotionPositions.number,
        price: promotionPositions.price,
        status: promotionPositions.status,
        payBefore: promotionPositions.payBefore,
        isRemoved: sql<boolean>`${promotionPositions.removedAt} is not null`,
        ...common,
      })
      .from(promotionPositions)
      .innerJoin(promotionPeriods, eq(promotionPeriods.id, promotionPositions.periodId))
      .leftJoin(places, eq(places.id, promotionPeriods.placeId))
      .leftJoin(needs, eq(needs.id, promotionPositions.needId))
      .where(
        and(
          eq(promotionPositions.userId, userId),
          before ? lt(promotionPositions.id, before) : undefined,
        ),
      )
      .orderBy(desc(promotionPositions.id))
      .limit(limit + 1);
    return { bids, positions: toPage(rows, limit) };
  });
}
export type OwnPromotions = Awaited<ReturnType<typeof listMine>>;
