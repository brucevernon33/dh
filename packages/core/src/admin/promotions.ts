import { type ActorIdentity, type Db, schema } from '@dh/db';
import { and, asc, desc, eq, inArray, isNull, lt, sql } from 'drizzle-orm';
import { can } from '../access/index.ts';
import { record } from '../audit/index.ts';
import { ConflictError, ForbiddenError, NotFoundError } from '../errors.ts';
import type { RequestMeta } from '../meta.ts';
import { becomeSystem } from '../money/shared.ts';
import { decodeCursor, type PageInput, pageLimit, toPage } from '../page.ts';
import { isUuid } from '../uuid.ts';
import { asAdmin, checkReason, inScope } from './shared.ts';

const {
  needs,
  places,
  promotionBids,
  promotionCities,
  promotionPeriods,
  promotionPositions,
  users,
} = schema;

/** The sold positions, with the buyer. */
export const listPromotions = (db: Db, identity: ActorIdentity, input: PageInput) =>
  asAdmin(db, identity, 'moderation.read', async (tx, actor) => {
    const before = decodeCursor(input.cursor);
    const limit = pageLimit(input.limit);
    const rows = await tx
      .select({
        id: promotionPositions.id,
        needId: promotionPositions.needId,
        needTitle: needs.title,
        userName: users.name,
        countryCode: promotionPeriods.countryCode,
        city: places.city,
        startsAt: promotionPositions.startsAt,
        number: promotionPositions.number,
        price: promotionPositions.price,
        currency: promotionPeriods.currency,
        status: promotionPositions.status,
        isRemoved: sql<boolean>`${promotionPositions.removedAt} is not null`,
      })
      .from(promotionPositions)
      .innerJoin(promotionPeriods, eq(promotionPeriods.id, promotionPositions.periodId))
      .leftJoin(places, eq(places.id, promotionPeriods.placeId))
      .leftJoin(needs, eq(needs.id, promotionPositions.needId))
      .leftJoin(users, eq(users.id, promotionPositions.userId))
      .where(
        and(
          inScope(actor, 'moderation.read', promotionPeriods.countryCode),
          before ? lt(promotionPositions.id, before) : undefined,
        ),
      )
      .orderBy(desc(promotionPositions.id))
      .limit(limit + 1);
    return toPage(
      rows.map((row) => ({
        ...row,
        canRemove: !row.isRemoved && row.status !== 'ended' && can(actor, 'content.delete', row),
      })),
      limit,
    );
  });
export type AdminPromotion = Awaited<ReturnType<typeof listPromotions>>['items'][number];

/** Hides a promotion immediately (rules 17.3 and 17.5). A refund is a separate decision. */
export const removePromotion = (
  db: Db,
  identity: ActorIdentity,
  input: { id: string; reason: string },
  meta: RequestMeta,
): Promise<{ id: string }> =>
  asAdmin(db, identity, 'content.delete', async (tx, actor) => {
    const reason = checkReason(input.reason);
    const [found] = isUuid(input.id)
      ? await tx
          .select({ id: promotionPositions.id, countryCode: promotionPeriods.countryCode })
          .from(promotionPositions)
          .innerJoin(promotionPeriods, eq(promotionPeriods.id, promotionPositions.periodId))
          .where(eq(promotionPositions.id, input.id))
      : [];
    if (!found || !can(actor, 'moderation.read', found)) throw new NotFoundError();
    if (!can(actor, 'content.delete', found)) throw new ForbiddenError();
    await record(tx, {
      actorUserId: actor.userId,
      action: 'promotion.removed',
      targetType: 'promotion',
      targetId: found.id,
      countryCode: found.countryCode,
      requestId: meta.requestId,
      metadata: { reason },
    });
    await becomeSystem(tx);
    const changed = await tx
      .update(promotionPositions)
      .set({ removedAt: new Date() })
      .where(
        and(
          eq(promotionPositions.id, found.id),
          isNull(promotionPositions.removedAt),
          inArray(promotionPositions.status, ['waiting', 'paid']),
        ),
      )
      .returning({ id: promotionPositions.id });
    if (changed.length === 0) throw new ConflictError('This promotion is not active.');
    return { id: found.id };
  });

/** Each city with its state and the bids of the last 7 days. The demand helps with the decision. */
export const listPromotionCities = (db: Db, identity: ActorIdentity) =>
  asAdmin(db, identity, 'prices.read', (tx, actor) =>
    tx
      .select({
        placeId: places.id,
        countryCode: places.countryCode,
        state: places.state,
        city: places.city,
        isOpen: sql<boolean>`coalesce(${promotionCities.isOpen}, false)`,
        publicNeeds:
          sql<number>`(select count(*) from ${needs} where ${needs.placeId} = ${places.id}
          and ${needs.status} = 'published' and ${needs.endsAt} > now())`.mapWith(Number),
        recentBids: sql<number>`(select count(*) from ${promotionBids}
          join ${promotionPeriods} on ${promotionPeriods.id} = ${promotionBids.periodId}
          where ${promotionPeriods.placeId} = ${places.id}
            and ${promotionBids.startsAt} between now() - interval '7 days' and now())`.mapWith(
          Number,
        ),
      })
      .from(places)
      .leftJoin(promotionCities, eq(promotionCities.placeId, places.id))
      .where(inScope(actor, 'prices.read', places.countryCode))
      .orderBy(asc(places.countryCode), asc(places.city)),
  );
export type PromotionCity = Awaited<ReturnType<typeof listPromotionCities>>[number];

/** Opens or closes the positions of a city (rule 13.3). A sold position stays. */
export const setPromotionCity = (
  db: Db,
  identity: ActorIdentity,
  input: { id: string; isOpen: boolean; reason: string },
  meta: RequestMeta,
): Promise<{ id: string }> =>
  asAdmin(db, identity, 'prices.update', async (tx, actor) => {
    const reason = checkReason(input.reason);
    const { id, isOpen } = input;
    const [place] = isUuid(id) ? await tx.select().from(places).where(eq(places.id, id)) : [];
    if (!place || !can(actor, 'prices.read', place)) throw new NotFoundError();
    if (!can(actor, 'prices.update', place)) throw new ForbiddenError();
    await record(tx, {
      actorUserId: actor.userId,
      action: 'promotion.city_changed',
      targetType: 'place',
      targetId: id,
      countryCode: place.countryCode,
      requestId: meta.requestId,
      metadata: { isOpen, reason },
    });
    await becomeSystem(tx);
    const values = { isOpen, changedBy: actor.userId, updatedAt: new Date() };
    await tx
      .insert(promotionCities)
      .values({ placeId: id, countryCode: place.countryCode, ...values })
      .onConflictDoUpdate({ target: promotionCities.placeId, set: values });
    return { id };
  });
