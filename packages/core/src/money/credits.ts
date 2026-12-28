import { type ActorIdentity, type Db, schema, type Tx, withActor } from '@dh/db';
import { and, desc, eq, lt, sql } from 'drizzle-orm';
import { decodeCursor, type PageInput, pageLimit, toPage } from '../page.ts';

const { creditEntries, needs } = schema;

/** A user cannot transfer credits or change them into money (rule 14.1). */
export async function readCredits(tx: Tx, userId: string): Promise<number> {
  const [row] = await tx
    .select({ total: sql<number>`coalesce(sum(${creditEntries.change}), 0)`.mapWith(Number) })
    .from(creditEntries)
    .where(eq(creditEntries.userId, userId));
  return row?.total ?? 0;
}

export const listCredits = (db: Db, identity: ActorIdentity, page: PageInput) =>
  withActor(db, identity, async (tx) => {
    const before = decodeCursor(page.cursor);
    const limit = pageLimit(page.limit);
    const rows = await tx
      .select({
        id: creditEntries.id,
        change: creditEntries.change,
        reason: creditEntries.reason,
        needTitle: needs.title,
        createdAt: creditEntries.createdAt,
      })
      .from(creditEntries)
      .leftJoin(
        needs,
        eq(needs.id, sql`coalesce(${creditEntries.needId}, ${creditEntries.bidNeedId})`),
      )
      .where(
        and(
          eq(creditEntries.userId, identity.userId),
          before ? lt(creditEntries.id, before) : undefined,
        ),
      )
      .orderBy(desc(creditEntries.id))
      .limit(limit + 1);
    return toPage(rows, limit);
  });
export type CreditEntry = Awaited<ReturnType<typeof listCredits>>['items'][number];
