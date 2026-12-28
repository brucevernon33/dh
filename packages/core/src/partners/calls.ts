import { type Db, schema, withContext } from '@dh/db';
import { and, inArray, lt, ne, sql } from 'drizzle-orm';
import { uuidv7 } from '../uuid.ts';

const { idempotencyKeys, partnerCalls, webhookDeliveries } = schema;
const KEEP_DAYS = 90;

/** Records one call. The row has no input text. */
export const saveCall = (
  db: Db,
  call: Omit<typeof partnerCalls.$inferInsert, 'id' | 'createdAt'>,
): Promise<void> =>
  withContext(db, 'system', async (tx) => {
    await tx.insert(partnerCalls).values({ id: uuidv7(), ...call });
  });

/** Removes old calls, old messages and old keys. The worker calls this function. */
export function removeOld(db: Db, limit = 1000): Promise<number> {
  const old = sql`now() - make_interval(days => ${KEEP_DAYS})`;
  return withContext(db, 'system', async (tx) => {
    const calls = tx
      .select({ id: partnerCalls.id })
      .from(partnerCalls)
      .where(lt(partnerCalls.createdAt, old))
      .limit(limit);
    const deliveries = tx
      .select({ id: webhookDeliveries.id })
      .from(webhookDeliveries)
      .where(and(lt(webhookDeliveries.createdAt, old), ne(webhookDeliveries.status, 'pending')))
      .limit(limit);
    const removed = [
      await tx.delete(partnerCalls).where(inArray(partnerCalls.id, calls)),
      await tx.delete(webhookDeliveries).where(inArray(webhookDeliveries.id, deliveries)),
      await tx.delete(idempotencyKeys).where(sql`${idempotencyKeys.expiresAt} <= now()`),
    ];
    return removed.reduce((total, { rowCount }) => total + (rowCount ?? 0), 0);
  });
}
