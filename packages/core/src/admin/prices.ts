import { type Actor, type ActorIdentity, type Db, schema, type Tx, withContext } from '@dh/db';
import { and, asc, desc, eq, isNull, lt, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { can, scopeOf } from '../access/index.ts';
import { record } from '../audit/index.ts';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../errors.ts';
import type { RequestMeta } from '../meta.ts';
import { asProviders, type PaymentProvider, type PaymentProviders } from '../money/provider.ts';
import { becomeSystem, readPrices } from '../money/shared.ts';
import { decodeCursor, type PageInput, pageLimit, toPage } from '../page.ts';
import { isUuid, uuidv7 } from '../uuid.ts';
import { asAdmin, checkReason, inScope } from './shared.ts';

const { countries, countryPrices, ledgerEntries, priceLevels, subscriptions, users } = schema;

const MAX_BPS = 5000;
const MAX_WAIT_DAYS = 366;
const MAX_PROMOTION_PRICE = 1_000_000_000;

export type ProposePriceInput = {
  countryCode: string;
  planPrice: number;
  commissionBps: number;
  taxBps: number;
  /** The base price of a sponsored position. No value means: the price stays the same. */
  promotionPrice?: number | undefined;
  /** No value means: immediately after the approval. */
  startsAt?: Date | undefined;
  reason: string;
};

const columns = {
  id: countryPrices.id,
  countryCode: countryPrices.countryCode,
  currency: countries.currency,
  planPrice: countryPrices.planPrice,
  commissionBps: countryPrices.commissionBps,
  taxBps: countryPrices.taxBps,
  promotionPrice: countryPrices.promotionPrice,
  startsAt: countryPrices.startsAt,
  status: countryPrices.status,
  reason: countryPrices.reason,
  createdAt: countryPrices.createdAt,
};

/** The price history with the date, the persons and the reason (rule 22.3). */
export function listPrices(
  db: Db,
  identity: ActorIdentity,
  input: PageInput & { countryCode?: string | undefined },
) {
  const proposer = alias(users, 'proposer');
  const approver = alias(users, 'approver');
  return asAdmin(db, identity, 'prices.read', async (tx, actor) => {
    const before = decodeCursor(input.cursor);
    const limit = pageLimit(input.limit);
    const rows = await tx
      .select({
        ...columns,
        proposedBy: countryPrices.proposedBy,
        proposedByName: proposer.name,
        approvedByName: approver.name,
      })
      .from(countryPrices)
      .innerJoin(countries, eq(countries.code, countryPrices.countryCode))
      .leftJoin(proposer, eq(proposer.id, countryPrices.proposedBy))
      .leftJoin(approver, eq(approver.id, countryPrices.approvedBy))
      .where(
        and(
          inScope(actor, 'prices.read', countryPrices.countryCode),
          input.countryCode ? eq(countryPrices.countryCode, input.countryCode) : undefined,
          before ? lt(countryPrices.id, before) : undefined,
        ),
      )
      .orderBy(desc(countryPrices.id))
      .limit(limit + 1);
    const isEnded = (row: (typeof rows)[number]) =>
      row.status === 'cancelled' ||
      (row.status === 'approved' && row.startsAt.getTime() <= Date.now());
    return toPage(
      rows.map(({ proposedBy, ...row }) => ({
        ...row,
        canApprove: row.status === 'proposed' && proposedBy !== actor.userId,
        canCancel: !isEnded(row as (typeof rows)[number]),
      })),
      limit,
    );
  });
}

async function checkLimits(
  tx: Tx,
  { countryCode, planPrice }: { countryCode: string; planPrice: number },
): Promise<void> {
  const [country] = await tx.select().from(countries).where(eq(countries.code, countryCode));
  if (!country) throw new NotFoundError();
  const lowest = Math.max(country.minPlanPrice, country.providerMinimum);
  if (!Number.isSafeInteger(planPrice) || planPrice < lowest || planPrice > country.maxPlanPrice) {
    throw new ValidationError(
      `The price must be ${lowest} to ${country.maxPlanPrice} in the smallest unit of ${country.currency}.`,
    );
  }
}

const savePriceEvent = (
  tx: Tx,
  actor: Actor,
  action: 'price.proposed' | 'price.approved' | 'price.cancelled',
  price: { id: string; countryCode: string },
  meta: RequestMeta,
  metadata: { planPrice?: number; promotionPrice?: number; reason?: string },
) =>
  record<'price.proposed' | 'price.approved' | 'price.cancelled'>(tx, {
    actorUserId: actor.userId,
    action,
    targetType: 'price',
    targetId: price.id,
    countryCode: price.countryCode,
    requestId: meta.requestId,
    metadata,
  });

export function proposePrice(
  db: Db,
  identity: ActorIdentity,
  input: ProposePriceInput,
  meta: RequestMeta,
): Promise<{ id: string }> {
  return asAdmin(db, identity, 'prices.update', async (tx, actor) => {
    const { countryCode, planPrice, commissionBps, taxBps } = input;
    const reason = checkReason(input.reason);
    if (!can(actor, 'prices.update', { countryCode })) throw new ForbiddenError();
    for (const [name, bps] of [
      ['commission', commissionBps],
      ['tax', taxBps],
    ] as const) {
      if (!Number.isInteger(bps) || bps < 0 || bps > MAX_BPS) {
        throw new ValidationError(`The ${name} must be 0% to 50%.`);
      }
    }
    await checkLimits(tx, input);
    const promotionPrice =
      input.promotionPrice ?? (await readPrices(tx, countryCode))[0]?.promotionPrice ?? 500;
    if (
      !Number.isSafeInteger(promotionPrice) ||
      promotionPrice <= 0 ||
      promotionPrice > MAX_PROMOTION_PRICE
    ) {
      throw new ValidationError('The promotion price is not correct.');
    }
    const wait = input.startsAt ? input.startsAt.getTime() - Date.now() : 0;
    if (!(wait >= 0 && wait <= MAX_WAIT_DAYS * 86_400_000)) {
      throw new ValidationError('The start time must be in the next 12 months.');
    }
    const id = uuidv7();
    await savePriceEvent(tx, actor, 'price.proposed', { id, countryCode }, meta, {
      planPrice,
      promotionPrice,
      reason,
    });
    await becomeSystem(tx);
    await tx.insert(countryPrices).values({
      id,
      countryCode,
      planPrice,
      commissionBps,
      taxBps,
      promotionPrice,
      startsAt: input.startsAt ?? new Date(),
      reason,
      proposedBy: actor.userId,
    });
    return { id };
  });
}

async function readPrice(tx: Tx, actor: Actor, id: string) {
  const [price] = isUuid(id)
    ? await tx.select().from(countryPrices).where(eq(countryPrices.id, id))
    : [];
  if (!price || !can(actor, 'prices.read', price)) throw new NotFoundError();
  if (!can(actor, 'prices.update', price)) throw new ForbiddenError();
  return price;
}

/** Changes the state only if it is still the state that the actor saw. */
async function setStatus(
  tx: Tx,
  price: Pick<typeof countryPrices.$inferSelect, 'id' | 'status'>,
  values: { status: 'approved' | 'cancelled'; approvedBy?: string },
): Promise<void> {
  await becomeSystem(tx);
  const changed = await tx
    .update(countryPrices)
    .set(values)
    .where(and(eq(countryPrices.id, price.id), eq(countryPrices.status, price.status)))
    .returning({ id: countryPrices.id });
  if (changed.length === 0) throw new ConflictError('The state of this price changed.');
}

/** A price change needs a second person (rule 22.5). */
export function approvePrice(
  db: Db,
  identity: ActorIdentity,
  id: string,
  meta: RequestMeta,
): Promise<{ id: string }> {
  return asAdmin(db, identity, 'prices.update', async (tx, actor) => {
    const price = await readPrice(tx, actor, id);
    if (price.status !== 'proposed') throw new ConflictError('This price is not a proposal.');
    if (price.proposedBy === actor.userId) {
      throw new ForbiddenError('A second person must approve this price.');
    }
    // The limits possibly changed after the proposal.
    await checkLimits(tx, price);
    await savePriceEvent(tx, actor, 'price.approved', price, meta, {
      planPrice: price.planPrice,
      promotionPrice: price.promotionPrice,
    });
    await setStatus(tx, price, { status: 'approved', approvedBy: actor.userId });
    return { id };
  });
}

/** Stops a proposal, or an approved price before its start. */
export function cancelPrice(
  db: Db,
  identity: ActorIdentity,
  input: { id: string; reason: string },
  meta: RequestMeta,
): Promise<{ id: string }> {
  return asAdmin(db, identity, 'prices.update', async (tx, actor) => {
    const reason = checkReason(input.reason);
    const price = await readPrice(tx, actor, input.id);
    const isStarted = price.status === 'approved' && price.startsAt.getTime() <= Date.now();
    if (price.status === 'cancelled' || isStarted) {
      throw new ConflictError('You can cancel a price only before it starts.');
    }
    await savePriceEvent(tx, actor, 'price.cancelled', price, meta, { reason });
    await setStatus(tx, price, { status: 'cancelled' });
    return { id: price.id };
  });
}

/** The persons with a paid plan now. */
const paidUsers = (tx: Tx) =>
  tx
    .select({
      countryCode: subscriptions.countryCode,
      count: sql<number>`count(distinct ${subscriptions.userId})::int`,
    })
    .from(subscriptions)
    .where(
      and(
        isNull(subscriptions.stoppedAt),
        sql`${subscriptions.startsAt} <= now() and ${subscriptions.endsAt} > now()`,
      ),
    )
    .groupBy(subscriptions.countryCode);

/** The list of the countries with their price, users, income and provider (rule 22.1). */
export function priceOverview(
  db: Db,
  providers: PaymentProvider | PaymentProviders,
  identity: ActorIdentity,
) {
  return asAdmin(db, identity, 'prices.read', async (tx, actor) => {
    const rows = await tx
      .select()
      .from(countries)
      .where(inScope(actor, 'prices.read', countries.code))
      .orderBy(asc(countries.name));
    const users = await paidUsers(tx);
    const incomes = await tx
      .select({
        countryCode: ledgerEntries.countryCode,
        total: sql<string>`-sum(${ledgerEntries.amount})`,
      })
      .from(ledgerEntries)
      .where(
        sql`${ledgerEntries.account} in ('plan_income', 'commission_income', 'promotion_income')
          and ${ledgerEntries.createdAt} > now() - interval '365 days'`,
      )
      .groupBy(ledgerEntries.countryCode);
    const levels = await tx.select().from(priceLevels).orderBy(asc(priceLevels.minPaidUsers));
    const list = [];
    for (const country of rows) {
      const { code } = country;
      const [price] = await readPrices(tx, code);
      list.push({
        countryCode: code,
        countryName: country.name,
        currency: country.currency,
        status: country.status,
        provider: asProviders(providers).forCountry(code).name,
        planPrice: price?.planPrice ?? null,
        paidUsers: users.find((item) => item.countryCode === code)?.count ?? 0,
        income: Number(incomes.find((item) => item.countryCode === code)?.total ?? 0),
        minPlanPrice: country.minPlanPrice,
        maxPlanPrice: country.maxPlanPrice,
        providerMinimum: country.providerMinimum,
        freeAction: country.freeActionEnabled,
        refundRules: country.refundRules,
        invoiceSeller: country.invoiceSeller,
        levels: levels
          .filter((level) => level.countryCode === code)
          .map(({ minPaidUsers, planPrice, proposedAt }) => ({
            minPaidUsers,
            planPrice,
            isProposed: proposedAt !== null,
          })),
      });
    }
    return list;
  });
}
export type CountryPriceOverview = Awaited<ReturnType<typeof priceOverview>>[number];

function requireCountry(actor: Actor, countryCode: string): void {
  if (!can(actor, 'prices.read', { countryCode })) throw new NotFoundError();
  if (!can(actor, 'prices.update', { countryCode })) throw new ForbiddenError();
}

/** Replaces the price levels of a country. A level only makes a proposal (rules 23.1 to 23.4). */
export function setPriceLevels(
  db: Db,
  identity: ActorIdentity,
  input: { code: string; levels: { minPaidUsers: number; planPrice: number }[]; reason: string },
  meta: RequestMeta,
): Promise<{ code: string }> {
  return asAdmin(db, identity, 'prices.update', async (tx, actor) => {
    const { code } = input;
    const reason = checkReason(input.reason);
    requireCountry(actor, code);
    const levels = [...input.levels].sort((a, b) => a.minPaidUsers - b.minPaidUsers);
    for (const [index, level] of levels.entries()) {
      const before = levels[index - 1];
      if (!Number.isSafeInteger(level.minPaidUsers) || level.minPaidUsers < 1) {
        throw new ValidationError('A level needs one paid user or more.');
      }
      if (
        before &&
        (before.minPaidUsers === level.minPaidUsers || before.planPrice >= level.planPrice)
      ) {
        throw new ValidationError('Each level needs more users and a higher price.');
      }
      await checkLimits(tx, { countryCode: code, planPrice: level.planPrice });
    }
    await record(tx, {
      actorUserId: actor.userId,
      action: 'price.levels_changed',
      targetType: 'country',
      targetId: code,
      countryCode: code,
      requestId: meta.requestId,
      metadata: { reason },
    });
    await becomeSystem(tx);
    const old = await tx.delete(priceLevels).where(eq(priceLevels.countryCode, code)).returning();
    if (levels.length > 0) {
      await tx.insert(priceLevels).values(
        levels.map((level) => ({
          ...level,
          countryCode: code,
          proposedAt:
            old.find(
              (item) =>
                item.minPaidUsers === level.minPaidUsers && item.planPrice === level.planPrice,
            )?.proposedAt ?? null,
        })),
      );
    }
    return { code };
  });
}

export type CountrySettingsInput = {
  code: string;
  minPlanPrice?: number | undefined;
  maxPlanPrice?: number | undefined;
  providerMinimum?: number | undefined;
  freeAction?: boolean | undefined;
  refundRules?: string | undefined;
  invoiceSeller?: string | undefined;
  reason: string;
};

/** The limits (rule 22.6), the free action (rule 21.6.10) and the refund rules (rule 24.5). */
export function setCountrySettings(
  db: Db,
  identity: ActorIdentity,
  input: CountrySettingsInput,
  meta: RequestMeta,
): Promise<{ code: string }> {
  return asAdmin(db, identity, 'prices.update', async (tx, actor) => {
    const { code, minPlanPrice, maxPlanPrice, providerMinimum, freeAction } = input;
    const reason = checkReason(input.reason);
    requireCountry(actor, code);
    const [country] = await tx
      .select()
      .from(countries)
      .where(eq(countries.code, code))
      .for('update');
    if (!country) throw new NotFoundError();
    const limits = [minPlanPrice, maxPlanPrice, providerMinimum];
    if (limits.some((value) => value !== undefined)) {
      if (scopeOf(actor, 'prices.update') !== 'global') {
        throw new ForbiddenError('Only a global superadmin can change the limits.');
      }
      const lowest = minPlanPrice ?? country.minPlanPrice;
      const highest = maxPlanPrice ?? country.maxPlanPrice;
      const provider = providerMinimum ?? country.providerMinimum;
      if (
        ![lowest, highest, provider].every((value) => Number.isSafeInteger(value) && value > 0) ||
        highest < Math.max(lowest, provider)
      ) {
        throw new ValidationError('The highest price must be above the lowest price.');
      }
    }
    const refundRules = input.refundRules?.trim();
    if (refundRules !== undefined && (refundRules.length < 20 || refundRules.length > 4000)) {
      throw new ValidationError('The refund rules must have 20 to 4,000 characters.');
    }
    const invoiceSeller = input.invoiceSeller?.trim();
    if (invoiceSeller !== undefined && (invoiceSeller.length < 10 || invoiceSeller.length > 1000)) {
      throw new ValidationError('The seller must have 10 to 1,000 characters.');
    }
    const values = {
      ...(minPlanPrice !== undefined && { minPlanPrice }),
      ...(maxPlanPrice !== undefined && { maxPlanPrice }),
      ...(providerMinimum !== undefined && { providerMinimum }),
      ...(freeAction !== undefined && { freeActionEnabled: freeAction }),
      ...(refundRules !== undefined && { refundRules }),
      ...(invoiceSeller !== undefined && { invoiceSeller }),
    };
    if (Object.keys(values).length === 0) throw new ValidationError('Change one value or more.');
    await tx.update(countries).set(values).where(eq(countries.code, code));
    await record(tx, {
      actorUserId: actor.userId,
      action: 'country.settings_changed',
      targetType: 'country',
      targetId: code,
      countryCode: code,
      requestId: meta.requestId,
      metadata: { reason },
    });
    return { code };
  });
}

/**
 * Proposes the price of a level that a country reached (rule 23.3). A superadmin must approve it.
 * A lower number of users changes nothing (rule 23.7). The worker calls this function.
 */
export function proposeLevelPrices(db: Db): Promise<number> {
  return withContext(db, 'system', async (tx) => {
    let proposed = 0;
    for (const { countryCode, count } of await paidUsers(tx)) {
      const [level] = await tx
        .select()
        .from(priceLevels)
        .where(
          and(
            eq(priceLevels.countryCode, countryCode),
            sql`${priceLevels.minPaidUsers} <= ${count}`,
          ),
        )
        .orderBy(desc(priceLevels.minPaidUsers))
        .limit(1)
        .for('update');
      if (!level || level.proposedAt) continue;
      const [current] = await readPrices(tx, countryCode);
      if (!current || current.planPrice >= level.planPrice) continue;
      // The limits possibly changed after the level. Then an administrator must change the level.
      const [country] = await tx.select().from(countries).where(eq(countries.code, countryCode));
      if (!country || level.planPrice > country.maxPlanPrice) continue;
      const id = uuidv7();
      const reason = `The country reached ${level.minPaidUsers} paid users.`;
      await tx.insert(countryPrices).values({
        id,
        countryCode,
        planPrice: level.planPrice,
        commissionBps: current.commissionBps,
        taxBps: current.taxBps,
        promotionPrice: current.promotionPrice,
        startsAt: new Date(),
        reason,
      });
      await tx
        .update(priceLevels)
        .set({ proposedAt: new Date() })
        .where(
          and(
            eq(priceLevels.countryCode, countryCode),
            eq(priceLevels.minPaidUsers, level.minPaidUsers),
          ),
        );
      await record(tx, {
        actorUserId: null,
        action: 'price.proposed',
        targetType: 'price',
        targetId: id,
        countryCode,
        requestId: null,
        metadata: { planPrice: level.planPrice, reason },
      });
      proposed += 1;
    }
    return proposed;
  });
}
