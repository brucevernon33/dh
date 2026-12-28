import { type Actor, type ActorIdentity, type Db, schema, type Tx } from '@dh/db';
import { and, desc, eq, lt } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { can } from '../access/index.ts';
import { record } from '../audit/index.ts';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../errors.ts';
import type { RequestMeta } from '../meta.ts';
import { becomeSystem, readPrices } from '../money/shared.ts';
import { decodeCursor, type PageInput, pageLimit, toPage } from '../page.ts';
import { isUuid, uuidv7 } from '../uuid.ts';
import { asAdmin, checkReason, inScope } from './shared.ts';

const { countries, countryPrices, users } = schema;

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
