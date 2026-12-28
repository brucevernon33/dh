import { contactData, schema, type Tx } from '@dh/db';
import { and, eq, inArray, ne, type SQL } from 'drizzle-orm';
import { enqueue } from '../outbox/index.ts';

const { opportunities, opportunityCandidates, opportunityRequests } = schema;

/** The secret of the consent link. The database keeps only a hash of it. */
export const opportunityToken = (id: string) => contactData.hash(`opportunity-token:${id}`);

/**
 * Stops opportunities, deletes the data of their persons and refuses the open requests. It needs
 * the `system` context.
 */
export async function stopRows(
  tx: Tx,
  filter: SQL | undefined,
  stoppedBy: 'author' | 'candidate' | 'system',
): Promise<string[]> {
  const rows = await tx
    .update(opportunities)
    .set({ status: 'stopped', stoppedAt: new Date(), stoppedBy })
    .where(and(filter, ne(opportunities.status, 'stopped')))
    .returning({ id: opportunities.id });
  const ids = rows.map(({ id }) => id);
  if (ids.length > 0) {
    await tx.delete(opportunityCandidates).where(inArray(opportunityCandidates.opportunityId, ids));
    const refused = await tx
      .update(opportunityRequests)
      .set({ status: 'refused', decidedAt: new Date() })
      .where(
        and(
          inArray(opportunityRequests.opportunityId, ids),
          eq(opportunityRequests.status, 'waiting'),
        ),
      )
      .returning({
        id: opportunityRequests.id,
        createdBy: opportunityRequests.createdBy,
        opportunityId: opportunityRequests.opportunityId,
      });
    for (const { id, createdBy, opportunityId } of refused) {
      await enqueue(tx, {
        topic: 'opportunity.closed',
        payload: { userId: createdBy, opportunityId },
        idempotencyKey: `opportunity.closed:${id}`,
      });
    }
  }
  return ids;
}
