import { type ActorIdentity, contactData, type Db, schema, withActor } from '@dh/db';
import { and, eq, sql } from 'drizzle-orm';
import { ConflictError, ValidationError } from '../errors.ts';

const { idempotencyKeys } = schema;
const HOURS = 24;
const KEY = /^[\x21-\x7e]{8,200}$/;

/**
 * Does `work` one time for each key (rule 10.15). The key and the change save in one transaction.
 * A second call with the same input reads the first record again. The table never has the content.
 */
export async function once<T extends { id: string }>(
  db: Db,
  identity: ActorIdentity & { partnerId: string },
  request: { key: string | undefined; operation: string; input: unknown },
  work: (db: Db) => Promise<T>,
  read: (db: Db, id: string) => Promise<T>,
): Promise<T> {
  const { key, operation, input } = request;
  if (key === undefined) return work(db);
  if (!KEY.test(key)) {
    throw new ValidationError('The idempotency key must have 8 to 200 characters without spaces.');
  }
  const { userId, partnerId } = identity;
  const requestHash = contactData.hash(`request:${operation}:${JSON.stringify(input)}`);
  return withActor(db, identity, async (tx) => {
    // Two simultaneous requests with one key occur in sequence.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`dh.once:${userId}:${partnerId}:${key}`}, 0))`,
    );
    const isThis = and(
      eq(idempotencyKeys.userId, userId),
      eq(idempotencyKeys.partnerId, partnerId),
      eq(idempotencyKeys.key, key),
    );
    await tx.delete(idempotencyKeys).where(and(isThis, sql`${idempotencyKeys.expiresAt} <= now()`));
    const [found] = await tx.select().from(idempotencyKeys).where(isThis);
    // `withActor` in `work` and `read` makes a savepoint in this transaction.
    const inner = tx as unknown as Db;
    if (found) {
      if (found.requestHash !== requestHash) {
        throw new ConflictError('A different request used this idempotency key.');
      }
      return read(inner, found.resultId);
    }
    const result = await work(inner);
    await tx.insert(idempotencyKeys).values({
      userId,
      partnerId,
      key,
      requestHash,
      resultId: result.id,
      expiresAt: new Date(Date.now() + HOURS * 3_600_000),
    });
    return result;
  });
}
