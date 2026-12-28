import { type ActorIdentity, type Db, schema, withActor } from '@dh/db';
import { and, desc, eq, isNull, lt, sql } from 'drizzle-orm';
import { record } from '../audit/index.ts';
import { isUniqueViolation } from '../database-errors.ts';
import { ConflictError, NotFoundError } from '../errors.ts';
import type { RequestMeta } from '../meta.ts';
import { decodeCursor, type PageInput, pageLimit, toPage } from '../page.ts';
import { optionalPublicText, publicText } from '../text.ts';
import { isUuid, uuidv7 } from '../uuid.ts';
import { type Item, itemLabel } from './shared.ts';

export { eraseDue } from './erase.ts';
export type { Item, ItemType } from './shared.ts';

const { appeals, removals, reports, warnings } = schema;

export type ReportReason = (typeof schema.reportReason.enumValues)[number];

/** Reports a public item (rule 17.1). A person has one open report for each item. */
export async function report(
  db: Db,
  identity: ActorIdentity,
  input: Item & { reason: ReportReason; details?: string | null | undefined },
): Promise<{ id: string }> {
  const details = optionalPublicText('details', input.details, 1000);
  if (!isUuid(input.id)) throw new NotFoundError();
  return withActor(db, identity, async (tx) => {
    const { rows } = await tx.execute<{ country: string | null; owns: boolean }>(
      sql`select case when app.is_public_item(${input.type}, ${input.id})
          then app.item_country(${input.type}, ${input.id}) end as country,
        app.owns_item(${input.type}, ${input.id}) as owns`,
    );
    const { country, owns } = rows[0] ?? {};
    if (!country) throw new NotFoundError();
    if (owns) throw new ConflictError('You cannot report your own item.');
    const id = uuidv7();
    await tx.insert(reports).values({
      id,
      reporterId: identity.userId,
      targetType: input.type,
      targetId: input.id,
      countryCode: country,
      reason: input.reason,
      details,
    });
    return { id };
  }).catch((error) => {
    if (isUniqueViolation(error, 'reports_open_idx')) {
      throw new ConflictError('You reported this item. A moderator will examine it.');
    }
    throw error;
  });
}

/** The hidden and deleted items of the actor and of their organisations, with the reason. */
export const listOwnRemovals = (db: Db, identity: ActorIdentity, page: PageInput) =>
  withActor(db, identity, async (tx) => {
    const before = decodeCursor(page.cursor);
    const limit = pageLimit(page.limit);
    const rows = await tx
      .select({
        id: removals.id,
        type: removals.targetType,
        itemId: removals.targetId,
        label: itemLabel(removals.targetType, removals.targetId),
        kind: removals.kind,
        reason: removals.reason,
        createdAt: removals.createdAt,
        appealStatus: appeals.status,
        appealDecision: appeals.decision,
      })
      .from(removals)
      .leftJoin(appeals, eq(appeals.removalId, removals.id))
      .where(
        and(
          sql`app.owns_item(${removals.targetType}, ${removals.targetId})`,
          isNull(removals.endedAt),
          isNull(removals.erasedAt),
          before ? lt(removals.id, before) : undefined,
        ),
      )
      .orderBy(desc(removals.id))
      .limit(limit + 1);
    return toPage(rows, limit);
  });
export type OwnRemoval = Awaited<ReturnType<typeof listOwnRemovals>>['items'][number];

/** Asks a different administrator to examine a removal (rule 17.10). */
export async function appeal(
  db: Db,
  identity: ActorIdentity,
  input: { removalId: string; reason: string },
  meta: RequestMeta,
): Promise<{ id: string }> {
  const { userId } = identity;
  const reason = publicText('reason', input.reason, { min: 5, max: 1000 });
  if (!isUuid(input.removalId)) throw new NotFoundError();
  return withActor(db, identity, async (tx) => {
    const [removal] = await tx
      .select({ id: removals.id, countryCode: removals.countryCode })
      .from(removals)
      .where(
        and(
          eq(removals.id, input.removalId),
          isNull(removals.endedAt),
          isNull(removals.erasedAt),
          sql`app.owns_item(${removals.targetType}, ${removals.targetId})`,
        ),
      );
    if (!removal) throw new NotFoundError();
    const id = uuidv7();
    await tx
      .insert(appeals)
      .values({ id, removalId: removal.id, userId, countryCode: removal.countryCode, reason });
    await record(tx, {
      actorUserId: userId,
      action: 'removal.appealed',
      targetType: 'removal',
      targetId: removal.id,
      countryCode: removal.countryCode,
      requestId: meta.requestId,
    });
    return { id };
  }).catch((error) => {
    if (isUniqueViolation(error, 'appeals_removal_id_unique')) {
      throw new ConflictError('This removal has an appeal.');
    }
    throw error;
  });
}

export const listOwnWarnings = (db: Db, identity: ActorIdentity) =>
  withActor(db, identity, (tx) =>
    tx
      .select({
        id: warnings.id,
        reason: warnings.reason,
        isSerious: warnings.isSerious,
        createdAt: warnings.createdAt,
      })
      .from(warnings)
      .where(eq(warnings.userId, identity.userId))
      .orderBy(desc(warnings.id))
      .limit(50),
  );
export type OwnWarning = Awaited<ReturnType<typeof listOwnWarnings>>[number];
