import { createHash } from 'node:crypto';
import { type Db, schema } from '@dh/db';
import { sql } from 'drizzle-orm';

const { rateLimits } = schema;

/** The key has a hash, so the table does not contain an email address. */
export const limitKey = (name: string, value: string) =>
  `${name}:${createHash('sha256').update(value).digest('base64url')}`;

/**
 * Counts one use in a fixed window. Returns the seconds to wait, or `null` if it is permitted.
 *
 * Better Auth uses the same table, and deletes rows with an old `last_request`. Its windows are
 * shorter. Thus, `last_request` contains the end of the window here, not the start.
 */
export async function consumeLimit(
  db: Db,
  key: string,
  { max, windowSeconds }: { max: number; windowSeconds: number },
): Promise<number | null> {
  const now = Date.now();
  const end = now + windowSeconds * 1000;
  const expired = sql`${rateLimits.lastRequest} <= ${now}`;
  const [row] = await db
    .insert(rateLimits)
    .values({ key, count: 1, lastRequest: end })
    .onConflictDoUpdate({
      target: rateLimits.key,
      set: {
        count: sql`case when ${expired} then 1 else ${rateLimits.count} + 1 end`,
        lastRequest: sql`case when ${expired} then ${end}::bigint else ${rateLimits.lastRequest} end`,
      },
    })
    .returning({ count: rateLimits.count, end: rateLimits.lastRequest });
  if (!row || row.count <= max) return null;
  return Math.max(1, Math.ceil((row.end - now) / 1000));
}
