import { contactData, schema, type Tx } from '@dh/db';
import { and, inArray, ne, type SQL } from 'drizzle-orm';

const { opportunities, opportunityCandidates } = schema;

/** The secret of the consent link. The database keeps only a hash of it. */
export const opportunityToken = (id: string) => contactData.hash(`opportunity-token:${id}`);

/** Stops opportunities, and deletes the data of their persons. It needs the `system` context. */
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
  }
  return ids;
}
