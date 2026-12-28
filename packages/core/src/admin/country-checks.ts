import { type ActorIdentity, type Db, schema } from '@dh/db';
import { and, desc, eq, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import { can } from '../access/index.ts';
import { record } from '../audit/index.ts';
import { ConflictError, ForbiddenError, NotFoundError } from '../errors.ts';
import type { RequestMeta } from '../meta.ts';
import { becomeSystem } from '../money/shared.ts';
import { enqueue } from '../outbox/index.ts';
import { decodeCursor, type PageInput, pageLimit, toPage } from '../page.ts';
import { isUuid } from '../uuid.ts';
import { asAdmin, checkReason, inScope } from './shared.ts';

const { countries, countryChecks, users } = schema;

/** Users with a phone number or a payment method of a different country (rule 21.3.6). */
export const listCountryChecks = (
  db: Db,
  identity: ActorIdentity,
  input: PageInput & { status?: 'open' | 'resolved' | undefined },
) =>
  asAdmin(db, identity, 'sign_ups.manage', async (tx, actor) => {
    const before = decodeCursor(input.cursor);
    const limit = pageLimit(input.limit);
    const rows = await tx
      .select({
        id: countryChecks.id,
        userId: countryChecks.userId,
        userName: users.name,
        countryCode: countryChecks.countryCode,
        source: countryChecks.source,
        foundCountry: countryChecks.foundCountry,
        // The platform must operate in the new country.
        canMove: sql<boolean>`exists (select 1 from ${countries}
          where ${countries.code} = ${countryChecks.foundCountry}
            and ${countries.status} = 'active')`,
        decision: countryChecks.decision,
        reason: countryChecks.reason,
        createdAt: countryChecks.createdAt,
      })
      .from(countryChecks)
      .leftJoin(users, eq(users.id, countryChecks.userId))
      .where(
        and(
          inScope(actor, 'sign_ups.manage', countryChecks.countryCode),
          input.status === 'open' ? isNull(countryChecks.decidedAt) : undefined,
          input.status === 'resolved' ? isNotNull(countryChecks.decidedAt) : undefined,
          before ? lt(countryChecks.id, before) : undefined,
        ),
      )
      .orderBy(desc(countryChecks.id))
      .limit(limit + 1);
    return toPage(rows, limit);
  });
export type AdminCountryCheck = Awaited<ReturnType<typeof listCountryChecks>>['items'][number];

/**
 * Keeps the country, or moves the account to the country that the check found. The plan that is
 * paid does not change. The new price applies at the next renewal (rule 21.5.2).
 */
export const resolveCountryCheck = (
  db: Db,
  identity: ActorIdentity,
  input: { id: string; isAccepted: boolean; reason: string },
  meta: RequestMeta,
): Promise<{ id: string }> =>
  asAdmin(db, identity, 'sign_ups.manage', async (tx, actor) => {
    const reason = checkReason(input.reason);
    const [found] = isUuid(input.id)
      ? await tx.select().from(countryChecks).where(eq(countryChecks.id, input.id))
      : [];
    if (!found || !can(actor, 'sign_ups.manage', found)) throw new NotFoundError();
    const { userId, countryCode, foundCountry } = found;
    if (userId === actor.userId) throw new ForbiddenError('You cannot decide your own check.');
    const decision = input.isAccepted ? ('move' as const) : ('keep' as const);
    await record(tx, {
      actorUserId: actor.userId,
      action: 'user.country_checked',
      targetType: 'user',
      targetId: userId,
      countryCode,
      requestId: meta.requestId,
      metadata: { from: countryCode, to: decision === 'move' ? foundCountry : countryCode, reason },
    });
    await becomeSystem(tx);
    const changed = await tx
      .update(countryChecks)
      .set({ decision, reason, decidedBy: actor.userId, decidedAt: new Date() })
      .where(and(eq(countryChecks.id, found.id), isNull(countryChecks.decidedAt)))
      .returning({ id: countryChecks.id });
    if (changed.length === 0) throw new ConflictError('This check has a decision.');
    if (decision === 'move') {
      const { rows } = await tx.execute<{ ok: boolean }>(
        sql`select app.move_user(${userId}, ${foundCountry}) as ok`,
      );
      if (!rows[0]?.ok) throw new ConflictError('The platform does not operate in this country.');
    }
    await enqueue(tx, {
      topic: 'country.checked',
      payload: { userId },
      idempotencyKey: `country.checked:${found.id}`,
    });
    return { id: found.id };
  });
