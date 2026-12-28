import { contactData, type Db, schema, withContext } from '@dh/db';
import { and, asc, eq, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { saveOfferEvent } from '../agents/shared.ts';
import { record } from '../audit/index.ts';

const { agentOffers, agents, removals } = schema;
const BATCH = 20;

/**
 * Erases the deleted items that have an approval and that are old enough (rules 17.6 to 17.9).
 * An item with open money or an open dispute waits. Returns the number of erased items.
 */
export async function eraseDue(db: Db): Promise<number> {
  const due = await withContext(db, 'system', (tx) =>
    tx
      .select({
        id: removals.id,
        type: removals.targetType,
        targetId: removals.targetId,
        countryCode: removals.countryCode,
      })
      .from(removals)
      .where(
        and(
          isNotNull(removals.erasureApprovedBy),
          isNull(removals.erasedAt),
          isNull(removals.endedAt),
          or(
            sql`${removals.erasureReason} <> 'time'`,
            sql`${removals.createdAt} <= now() - interval '30 days'`,
          ),
          // An item that must wait does not stop the items after it.
          sql`not app.has_open_business(${removals.targetType}, ${removals.targetId})`,
        ),
      )
      .orderBy(asc(removals.createdAt))
      .limit(BATCH),
  );
  let erased = 0;
  for (const { id, type, targetId, countryCode } of due) {
    // The address is unique, and nobody can get mail there.
    const email = `erased-${targetId}@example.invalid`;
    erased += await withContext(db, 'system', async (tx) => {
      const { rows } = await tx.execute<{ done: boolean }>(sql`select app.erase_item(${id},
        ${contactData.encryptForLookup('users.email', email)},
        ${contactData.encryptRandom('referral_candidates.name', 'Deleted person')},
        ${contactData.encryptRandom('referral_candidates.email', email)}) as done`);
      if (!rows[0]?.done) return 0;
      await record(tx, {
        actorUserId: null,
        action: 'item.erased',
        targetType: type,
        targetId,
        countryCode,
        requestId: null,
        metadata: { item: type },
      });
      if (type === 'user' || type === 'organisation') {
        const owner =
          type === 'user'
            ? and(eq(agents.userId, targetId), isNull(agents.organisationId))
            : eq(agents.organisationId, targetId);
        const offers = await tx
          .select({ id: agentOffers.id })
          .from(agentOffers)
          .innerJoin(agents, eq(agents.id, agentOffers.agentId))
          .where(owner);
        // The market then replaces the texts of its copies.
        for (const offer of offers) await saveOfferEvent(tx, offer.id, 'erased');
      }
      return 1;
    });
  }
  return erased;
}
