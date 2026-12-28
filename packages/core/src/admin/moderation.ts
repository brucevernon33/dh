import { type Actor, type ActorIdentity, type Db, schema, type Tx } from '@dh/db';
import { and, desc, eq, isNull, lt, ne, type SQL, sql } from 'drizzle-orm';
import { can, type Permission, rankIn } from '../access/index.ts';
import { type AuditAction, record } from '../audit/index.ts';
import { isUniqueViolation } from '../database-errors.ts';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../errors.ts';
import type { RequestMeta } from '../meta.ts';
import { type Item, type ItemType, itemLabel } from '../moderation/shared.ts';
import { enqueue, type OutboxTopic } from '../outbox/index.ts';
import { decodeCursor, type PageInput, pageLimit, toPage } from '../page.ts';
import { isUuid, uuidv7 } from '../uuid.ts';
import { asAdmin, checkReason, inScope } from './shared.ts';

const { appeals, needs, organisationMembers, removals, reports, reviewAppeals, reviews, users } =
  schema;

type Change = { id: string; reason: string };
type OpenFilter = PageInput & { status?: 'open' | 'resolved' | undefined };

/** Finds the country and the owner. Row-level security hides an item out of the scope. */
async function findItem(tx: Tx, { type, id }: Item) {
  if (!isUuid(id)) throw new NotFoundError();
  const { rows } = await tx.execute<{ country: string | null; owns: boolean }>(
    sql`select app.item_country(${type}, ${id}) as country, app.owns_item(${type}, ${id}) as owns`,
  );
  const country = rows[0]?.country;
  if (!country) throw new NotFoundError();
  return { country, owns: rows[0]?.owns ?? false };
}

function requireScope(actor: Actor, permission: Permission, read: Permission, country: string) {
  if (!can(actor, read, { countryCode: country })) throw new NotFoundError();
  if (!can(actor, permission, { countryCode: country })) throw new ForbiddenError();
}

/** The persons who get a message about an item. */
async function ownersOf(tx: Tx, { type, id }: Item): Promise<string[]> {
  if (type === 'user') return [id];
  if (type === 'need') {
    const rows = await tx.select({ id: needs.authorId }).from(needs).where(eq(needs.id, id));
    return rows.map((row) => row.id);
  }
  if (type === 'agent') {
    const { agents } = schema;
    const rows = await tx.select({ id: agents.userId }).from(agents).where(eq(agents.id, id));
    return rows.map((row) => row.id);
  }
  if (type === 'opportunity') {
    const { opportunities } = schema;
    const rows = await tx
      .select({ id: opportunities.authorId })
      .from(opportunities)
      .where(eq(opportunities.id, id));
    return rows.map((row) => row.id);
  }
  if (type === 'review') {
    const rows = await tx.select({ id: reviews.authorId }).from(reviews).where(eq(reviews.id, id));
    return rows.map((row) => row.id);
  }
  const rows = await tx
    .select({ id: organisationMembers.userId })
    .from(organisationMembers)
    .where(
      and(
        eq(organisationMembers.organisationId, id),
        eq(organisationMembers.role, 'owner'),
        isNull(organisationMembers.removedAt),
      ),
    );
  return rows.map((row) => row.id);
}

async function tell(tx: Tx, topic: OutboxTopic, key: string, people: string[]): Promise<void> {
  for (const userId of new Set(people)) {
    await enqueue(tx, {
      topic,
      payload: { userId },
      idempotencyKey: `${topic}:${key}:${userId}`,
    });
  }
}

/** The search index and the scores change after the item. */
async function tellSystem(tx: Tx, { type, id }: Item, removalId: string, isRemoved: boolean) {
  const step = isRemoved ? 'hidden' : 'restored';
  if (type === 'need') {
    await enqueue(tx, {
      topic: `need.${step}`,
      payload: { needId: id },
      idempotencyKey: `need.${step}:${removalId}`,
    });
  }
  if (type === 'user' || type === 'organisation') {
    // The needs of the owner can be in countries that the administrator cannot see.
    await enqueue(tx, {
      topic: 'owner.changed',
      payload: { ownerType: type, ownerId: id },
      idempotencyKey: `owner.changed:${step}:${removalId}`,
    });
  }
  if (type === 'review') {
    const [review] = await tx
      .select({ referralId: reviews.referralId })
      .from(reviews)
      .where(eq(reviews.id, id));
    await enqueue(tx, {
      topic: 'review.changed',
      payload: { referralId: review?.referralId ?? null },
      idempotencyKey: `review.changed:${step}:${removalId}`,
    });
  }
}

type AuditInput = {
  action: AuditAction;
  item: Item;
  country: string;
  reason: string;
  meta: RequestMeta;
};
const audit = (tx: Tx, actor: Actor, { action, item, country, reason, meta }: AuditInput) =>
  record(tx, {
    actorUserId: actor.userId,
    action: action as 'item.hidden',
    targetType: item.type,
    targetId: item.id,
    countryCode: country,
    requestId: meta.requestId,
    metadata: { item: item.type, reason },
  });

/** Closes the open reports of an item. A person cannot decide their own report. */
export async function closeReports(
  tx: Tx,
  actor: Actor,
  item: Item,
  result: { isAccepted: boolean; decision: string },
): Promise<number> {
  const closed = await tx
    .update(reports)
    .set({ ...result, status: 'resolved', decidedBy: actor.userId, decidedAt: new Date() })
    .where(
      and(
        eq(reports.targetType, item.type),
        eq(reports.targetId, item.id),
        eq(reports.status, 'open'),
        ne(reports.reporterId, actor.userId),
      ),
    )
    .returning({ id: reports.id, reporterId: reports.reporterId });
  for (const { id, reporterId } of closed) await tell(tx, 'report.resolved', id, [reporterId]);
  return closed.length;
}

export const listReports = (db: Db, identity: ActorIdentity, input: OpenFilter) =>
  asAdmin(db, identity, 'moderation.read', async (tx, actor) => {
    const before = decodeCursor(input.cursor);
    const limit = pageLimit(input.limit);
    const rows = await tx
      .select({
        id: reports.id,
        type: reports.targetType,
        itemId: reports.targetId,
        label: itemLabel(reports.targetType, reports.targetId),
        countryCode: reports.countryCode,
        reason: reports.reason,
        details: reports.details,
        status: reports.status,
        isAccepted: reports.isAccepted,
        decision: reports.decision,
        createdAt: reports.createdAt,
      })
      .from(reports)
      .where(
        and(
          inScope(actor, 'moderation.read', reports.countryCode),
          input.status ? eq(reports.status, input.status) : undefined,
          before ? lt(reports.id, before) : undefined,
        ),
      )
      .orderBy(desc(reports.id))
      .limit(limit + 1);
    return toPage(rows, limit);
  });
export type AdminReport = Awaited<ReturnType<typeof listReports>>['items'][number];

/** Closes all open reports of the same item without a change of the item. */
export const dismissReport = (
  db: Db,
  identity: ActorIdentity,
  input: Change,
  meta: RequestMeta,
): Promise<{ id: string }> =>
  asAdmin(db, identity, 'moderation.hide', async (tx, actor) => {
    const reason = checkReason(input.reason);
    const [found] = isUuid(input.id)
      ? await tx.select().from(reports).where(eq(reports.id, input.id))
      : [];
    if (!found) throw new NotFoundError();
    requireScope(actor, 'moderation.hide', 'moderation.read', found.countryCode);
    const item = { type: found.targetType, id: found.targetId };
    if ((await findItem(tx, item)).owns || found.reporterId === actor.userId) {
      throw new ForbiddenError('You cannot decide this report.');
    }
    const count = await closeReports(tx, actor, item, { isAccepted: false, decision: reason });
    if (count === 0) throw new ConflictError('This report has a decision.');
    const country = found.countryCode;
    await audit(tx, actor, { action: 'report.dismissed', item, country, reason, meta });
    return { id: found.id };
  });

/** The caller gives a reason that `checkReason` examined. */
export async function applyRemoval(
  tx: Tx,
  actor: Actor,
  { item, kind, reason }: { item: Item; kind: 'hidden' | 'deleted'; reason: string },
  meta: RequestMeta,
): Promise<{ id: string }> {
  const permission = kind === 'deleted' ? 'content.delete' : 'moderation.hide';
  const { country, owns } = await findItem(tx, item);
  requireScope(actor, permission, 'moderation.read', country);
  if (owns) throw new ForbiddenError('You cannot remove your own item.');
  if (item.type === 'user') {
    // The lock comes first. Thus, the next statement sees a role that is new.
    await tx.select({ id: users.id }).from(users).where(eq(users.id, item.id)).for('update');
    const { rows } = await tx.execute<{ rank: number }>(
      sql`select app.user_rank(${item.id}) as rank`,
    );
    if ((rows[0]?.rank ?? 0) >= rankIn(actor, country)) {
      throw new ForbiddenError('This person has an equal or higher rank.');
    }
  }
  if (kind === 'deleted') {
    // The deletion replaces the hidden state.
    await tx
      .update(removals)
      .set({ endedAt: new Date(), endedBy: actor.userId })
      .where(and(activeRemoval(item), eq(removals.kind, 'hidden')));
  }
  const id = uuidv7();
  await tx.insert(removals).values({
    id,
    targetType: item.type,
    targetId: item.id,
    countryCode: country,
    kind,
    reason,
    createdBy: actor.userId,
  });
  await closeReports(tx, actor, item, { isAccepted: true, decision: reason });
  await audit(tx, actor, { action: `item.${kind}`, item, country, reason, meta });
  await tell(tx, 'item.removed', id, await ownersOf(tx, item));
  await tellSystem(tx, item, id, true);
  return { id };
}

/** Hides an item, or deletes it for 30 days before its erasure (rules 17.2 to 17.5). */
export async function removeItem(
  db: Db,
  identity: ActorIdentity,
  input: Item & { kind: 'hidden' | 'deleted'; reason: string },
  meta: RequestMeta,
): Promise<{ id: string }> {
  const { kind } = input;
  const item: Item = { type: input.type, id: input.id };
  const permission = kind === 'deleted' ? 'content.delete' : 'moderation.hide';
  if (item.type === 'agent') {
    throw new ValidationError('Stop the agent on the page "Agents".');
  }
  if (kind === 'hidden' && !['need', 'review', 'opportunity'].includes(item.type)) {
    throw new ValidationError('You can suspend or delete an account, but you cannot hide it.');
  }
  return asAdmin(db, identity, permission, (tx, actor) =>
    applyRemoval(tx, actor, { item, kind, reason: checkReason(input.reason) }, meta),
  ).catch((error) => {
    if (isUniqueViolation(error, 'removals_active_idx')) {
      throw new ConflictError('This item is hidden or deleted.');
    }
    throw error;
  });
}

const activeRemoval = ({ type, id }: Item): SQL | undefined =>
  and(eq(removals.targetType, type), eq(removals.targetId, id), isNull(removals.endedAt));

type RemovalRow = typeof removals.$inferSelect;
const itemOf = (row: { targetType: ItemType; targetId: string }): Item => ({
  type: row.targetType,
  id: row.targetId,
});

async function lockRemoval(tx: Tx, id: string): Promise<RemovalRow> {
  const [found] = isUuid(id)
    ? await tx.select().from(removals).where(eq(removals.id, id)).for('update')
    : [];
  if (!found) throw new NotFoundError();
  return found;
}

async function endRemoval(tx: Tx, actor: Actor, removal: RemovalRow): Promise<void> {
  if (removal.endedAt) throw new ConflictError('This item is not hidden.');
  if (removal.erasedAt) throw new ConflictError('The erasure is complete. It is permanent.');
  await tx
    .update(removals)
    .set({ endedAt: new Date(), endedBy: actor.userId })
    .where(eq(removals.id, removal.id));
  await tellSystem(tx, itemOf(removal), removal.id, false);
}

/** Shows a hidden item again. A deleted item needs a superadmin (rules 17.2 and 17.6). */
export const restoreItem = (
  db: Db,
  identity: ActorIdentity,
  input: Change,
  meta: RequestMeta,
): Promise<{ id: string }> =>
  asAdmin(db, identity, 'moderation.hide', async (tx, actor) => {
    const reason = checkReason(input.reason);
    const removal = await lockRemoval(tx, input.id);
    const country = removal.countryCode;
    const permission = removal.kind === 'deleted' ? 'content.delete' : 'moderation.hide';
    requireScope(actor, permission, 'moderation.read', country);
    const item = itemOf(removal);
    if ((await findItem(tx, item)).owns) {
      throw new ForbiddenError('You cannot restore your own item.');
    }
    await endRemoval(tx, actor, removal);
    await audit(tx, actor, { action: 'item.restored', item, country, reason, meta });
    await tell(tx, 'item.restored', removal.id, await ownersOf(tx, item));
    return { id: removal.id };
  });

export const listRemovals = (
  db: Db,
  identity: ActorIdentity,
  input: PageInput & { kind?: 'hidden' | 'deleted' | undefined },
) =>
  asAdmin(db, identity, 'moderation.read', async (tx, actor) => {
    const before = decodeCursor(input.cursor);
    const limit = pageLimit(input.limit);
    const rows = await tx
      .select({
        id: removals.id,
        type: removals.targetType,
        itemId: removals.targetId,
        label: itemLabel(removals.targetType, removals.targetId),
        countryCode: removals.countryCode,
        kind: removals.kind,
        reason: removals.reason,
        erasureReason: removals.erasureReason,
        isErasureApproved: sql<boolean>`${removals.erasureApprovedBy} is not null`,
        requestedByMe: sql<boolean>`coalesce(${removals.erasureRequestedBy} = ${actor.userId}, false)`,
        erasedAt: removals.erasedAt,
        createdAt: removals.createdAt,
      })
      .from(removals)
      .where(
        and(
          inScope(actor, 'moderation.read', removals.countryCode),
          isNull(removals.endedAt),
          input.kind ? eq(removals.kind, input.kind) : undefined,
          before ? lt(removals.id, before) : undefined,
        ),
      )
      .orderBy(desc(removals.id))
      .limit(limit + 1);
    return toPage(rows, limit);
  });
export type AdminRemoval = Awaited<ReturnType<typeof listRemovals>>['items'][number];

export const listAppeals = (db: Db, identity: ActorIdentity, input: OpenFilter) =>
  asAdmin(db, identity, 'appeals.decide', async (tx, actor) => {
    const before = decodeCursor(input.cursor);
    const limit = pageLimit(input.limit);
    const rows = await tx
      .select({
        id: appeals.id,
        type: removals.targetType,
        itemId: removals.targetId,
        label: itemLabel(removals.targetType, removals.targetId),
        countryCode: appeals.countryCode,
        kind: removals.kind,
        removalReason: removals.reason,
        reason: appeals.reason,
        status: appeals.status,
        isAccepted: appeals.isAccepted,
        decision: appeals.decision,
        /** The person who removed the item cannot decide. */
        canDecide: sql<boolean>`${appeals.status} = 'open' and ${removals.createdBy} <> ${actor.userId}`,
        createdAt: appeals.createdAt,
      })
      .from(appeals)
      .innerJoin(removals, eq(removals.id, appeals.removalId))
      .where(
        and(
          inScope(actor, 'appeals.decide', appeals.countryCode),
          input.status ? eq(appeals.status, input.status) : undefined,
          before ? lt(appeals.id, before) : undefined,
        ),
      )
      .orderBy(desc(appeals.id))
      .limit(limit + 1);
    return toPage(rows, limit);
  });
export type AdminAppeal = Awaited<ReturnType<typeof listAppeals>>['items'][number];

type Decision = { id: string; isAccepted: boolean; reason: string };
const decided = (actor: Actor, isAccepted: boolean, decision: string) => ({
  status: 'resolved' as const,
  isAccepted,
  decision,
  decidedBy: actor.userId,
  decidedAt: new Date(),
});

/** Decides an appeal. An accepted appeal restores the item. */
export const resolveAppeal = (
  db: Db,
  identity: ActorIdentity,
  input: Decision,
  meta: RequestMeta,
): Promise<{ id: string }> =>
  asAdmin(db, identity, 'appeals.decide', async (tx, actor) => {
    const reason = checkReason(input.reason);
    const [found] = isUuid(input.id)
      ? await tx.select().from(appeals).where(eq(appeals.id, input.id))
      : [];
    if (!found) throw new NotFoundError();
    requireScope(actor, 'appeals.decide', 'moderation.read', found.countryCode);
    // The lock of the removal also stops a second decision.
    const removal = await lockRemoval(tx, found.removalId);
    if (input.isAccepted && removal.kind === 'deleted') {
      requireScope(actor, 'content.delete', 'moderation.read', found.countryCode);
    }
    if (removal.createdBy === actor.userId || (await findItem(tx, itemOf(removal))).owns) {
      throw new ForbiddenError('A different administrator must decide this appeal.');
    }
    const changed = await tx
      .update(appeals)
      .set(decided(actor, input.isAccepted, reason))
      .where(and(eq(appeals.id, found.id), eq(appeals.status, 'open')))
      .returning({ id: appeals.id });
    if (changed.length === 0) throw new ConflictError('This appeal has a decision.');
    if (input.isAccepted && !removal.endedAt) await endRemoval(tx, actor, removal);
    await record(tx, {
      actorUserId: actor.userId,
      action: 'appeal.resolved',
      targetType: 'removal',
      targetId: removal.id,
      countryCode: found.countryCode,
      requestId: meta.requestId,
      metadata: { isAccepted: input.isAccepted, reason },
    });
    await tell(tx, 'appeal.resolved', found.id, [found.userId]);
    return { id: found.id };
  });

/** The appeals of persons against reviews about them (rule 12.6). */
export const listReviewAppeals = (db: Db, identity: ActorIdentity, input: OpenFilter) =>
  asAdmin(db, identity, 'appeals.decide', async (tx, actor) => {
    const before = decodeCursor(input.cursor);
    const limit = pageLimit(input.limit);
    const rows = await tx
      .select({
        id: reviewAppeals.id,
        reviewId: reviews.id,
        stars: reviews.stars,
        body: reviews.body,
        reply: reviews.reply,
        countryCode: reviewAppeals.countryCode,
        reason: reviewAppeals.reason,
        status: reviewAppeals.status,
        isAccepted: reviewAppeals.isAccepted,
        decision: reviewAppeals.decision,
        createdAt: reviewAppeals.createdAt,
      })
      .from(reviewAppeals)
      .innerJoin(reviews, eq(reviews.id, reviewAppeals.reviewId))
      .where(
        and(
          inScope(actor, 'appeals.decide', reviewAppeals.countryCode),
          input.status ? eq(reviewAppeals.status, input.status) : undefined,
          before ? lt(reviewAppeals.id, before) : undefined,
        ),
      )
      .orderBy(desc(reviewAppeals.id))
      .limit(limit + 1);
    return toPage(rows, limit);
  });
export type AdminReviewAppeal = Awaited<ReturnType<typeof listReviewAppeals>>['items'][number];

/** An accepted appeal hides the review. Its author can then appeal against that. */
export const resolveReviewAppeal = (
  db: Db,
  identity: ActorIdentity,
  input: Decision,
  meta: RequestMeta,
): Promise<{ id: string }> =>
  asAdmin(db, identity, 'appeals.decide', async (tx, actor) => {
    const reason = checkReason(input.reason);
    const [found] = isUuid(input.id)
      ? await tx.select().from(reviewAppeals).where(eq(reviewAppeals.id, input.id))
      : [];
    if (!found) throw new NotFoundError();
    const country = found.countryCode;
    requireScope(actor, 'appeals.decide', 'moderation.read', country);
    if (found.status !== 'open') throw new ConflictError('This appeal has a decision.');
    // Row-level security refuses a decision by a party of the review.
    const changed = await tx
      .update(reviewAppeals)
      .set(decided(actor, input.isAccepted, reason))
      .where(and(eq(reviewAppeals.id, found.id), eq(reviewAppeals.status, 'open')))
      .returning({ id: reviewAppeals.id });
    if (changed.length === 0) throw new ForbiddenError('You cannot decide this appeal.');
    const item: Item = { type: 'review', id: found.reviewId };
    const [active] = await tx.select({ id: removals.id }).from(removals).where(activeRemoval(item));
    if (input.isAccepted && !active) {
      const id = uuidv7();
      await tx.insert(removals).values({
        id,
        targetType: 'review',
        targetId: item.id,
        countryCode: country,
        kind: 'hidden',
        reason,
        createdBy: actor.userId,
      });
      await audit(tx, actor, { action: 'item.hidden', item, country, reason, meta });
      await tell(tx, 'item.removed', id, await ownersOf(tx, item));
      await tellSystem(tx, item, id, true);
    }
    await record(tx, {
      actorUserId: actor.userId,
      action: 'review.appeal_resolved',
      targetType: 'review',
      targetId: item.id,
      countryCode: country,
      requestId: meta.requestId,
      metadata: { isAccepted: input.isAccepted, reason },
    });
    await tell(tx, 'appeal.resolved', found.id, [found.userId]);
    return { id: found.id };
  });

export type ErasureReason = (typeof schema.erasureReason.enumValues)[number];

/**
 * Asks for the permanent erasure of a deleted item. `time` waits for 30 days after the deletion.
 * A privacy request or illegal content permits an earlier erasure (rule 17.7).
 */
export const requestErasure = (
  db: Db,
  identity: ActorIdentity,
  input: Change & { erasureReason: ErasureReason },
  meta: RequestMeta,
): Promise<{ id: string }> =>
  asAdmin(db, identity, 'content.delete', async (tx, actor) => {
    const reason = checkReason(input.reason);
    const { removal, item, country } = await findDeleted(tx, actor, input.id);
    if (removal.erasureRequestedBy) throw new ConflictError('This erasure has a request.');
    await tx
      .update(removals)
      .set({ erasureReason: input.erasureReason, erasureRequestedBy: actor.userId })
      .where(eq(removals.id, removal.id));
    await audit(tx, actor, { action: 'erasure.requested', item, country, reason, meta });
    return { id: removal.id };
  });

/** A second superadmin approves the erasure (rule 17.9). The worker then erases the item. */
export const approveErasure = (
  db: Db,
  identity: ActorIdentity,
  id: string,
  meta: RequestMeta,
): Promise<{ id: string }> =>
  asAdmin(db, identity, 'content.delete', async (tx, actor) => {
    const { removal, item, country } = await findDeleted(tx, actor, id);
    if (!removal.erasureRequestedBy) throw new ConflictError('Nobody asked for this erasure.');
    if (removal.erasureApprovedBy) throw new ConflictError('This erasure has an approval.');
    if (removal.erasureRequestedBy === actor.userId) {
      throw new ForbiddenError('A second administrator must approve this erasure.');
    }
    await tx
      .update(removals)
      .set({ erasureApprovedBy: actor.userId })
      .where(eq(removals.id, removal.id));
    await record(tx, {
      actorUserId: actor.userId,
      action: 'erasure.approved',
      targetType: item.type,
      targetId: item.id,
      countryCode: country,
      requestId: meta.requestId,
      metadata: { item: item.type },
    });
    return { id: removal.id };
  });

async function findDeleted(tx: Tx, actor: Actor, id: string) {
  const removal = await lockRemoval(tx, id);
  const country = removal.countryCode;
  requireScope(actor, 'content.delete', 'moderation.read', country);
  if (removal.kind !== 'deleted' || removal.endedAt || removal.erasedAt) {
    throw new ConflictError('Only a deleted item can have an erasure.');
  }
  const item = itemOf(removal);
  if ((await findItem(tx, item)).owns) throw new ForbiddenError('This is your own item.');
  return { removal, item, country };
}
