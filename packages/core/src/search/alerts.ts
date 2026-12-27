import { type Db, schema, type Tx, withContext } from '@dh/db';
import { and, asc, eq, gt, isNull, ne, or, type SQL, sql } from 'drizzle-orm';
import { isPublicNeed } from '../needs/index.ts';
import { enqueue } from '../outbox/index.ts';
import { isUuid } from '../uuid.ts';
import { conditions, document, type SearchFilters, wordQuery } from './filters.ts';

const { needs, organisationMembers, places, savedSearches, searchAlerts } = schema;

const BATCH = 100;
const MAX_EACH_DAY = 10;

/** Returns the positions of the searches that agree with the need. One query examines all. */
async function findMatches(tx: Tx, needId: string, searches: SearchFilters[]): Promise<number[]> {
  const checks = searches.map((filters, position): SQL => {
    const words =
      filters.words === undefined
        ? undefined
        : sql`${document} @@ ${wordQuery(filters.words, false)}`;
    return sql`case when ${and(conditions(filters), words) ?? sql`true`} then ${position}::int end`;
  });
  const [row] = await tx
    .select({
      matches: sql<number[]>`array_remove(array[${sql.join(checks, sql`, `)}], null)`,
    })
    .from(needs)
    .leftJoin(places, eq(places.id, needs.placeId))
    .where(eq(needs.id, needId));
  return row?.matches ?? [];
}

/** Adds the alerts for these persons. Returns the number of persons that did not have one. */
async function addAlerts(tx: Tx, needId: string, people: string[]): Promise<number> {
  const added = await tx
    .insert(searchAlerts)
    .select(
      tx
        .select({
          userId: sql<string>`person.id`.as('user_id'),
          needId: sql<string>`${needId}::uuid`.as('need_id'),
          createdAt: sql<Date>`now()`.as('created_at'),
        })
        .from(sql`unnest(${sql.param(people)}::uuid[]) as person(id)`)
        .where(
          sql`(select count(*) from ${searchAlerts} old where old.user_id = person.id
            and old.created_at > now() - interval '1 day') < ${MAX_EACH_DAY}`,
        ),
    )
    .onConflictDoNothing()
    .returning({ userId: searchAlerts.userId });
  for (const { userId } of added) {
    await enqueue(tx, {
      topic: 'search.matched',
      payload: { userId, needId },
      idempotencyKey: `search.matched:${needId}:${userId}`,
    });
  }
  return added.length;
}

/**
 * Tells each person with a saved search about a new need. The worker calls this function.
 * A second call for the same need sends nothing. Returns the number of new alerts.
 */
export function sendAlerts(db: Db, needId: string): Promise<number> {
  if (!isUuid(needId)) return Promise.resolve(0);
  return withContext(db, 'system', async (tx) => {
    const [need] = await tx
      .select()
      .from(needs)
      .where(and(eq(needs.id, needId), isPublicNeed(), isNull(needs.testPartnerId)));
    if (!need) return 0;
    const members = tx
      .select({ id: organisationMembers.userId })
      .from(organisationMembers)
      .where(
        and(
          sql`${organisationMembers.organisationId} = ${need.organisationId}`,
          isNull(organisationMembers.removedAt),
        ),
      );
    const same = (key: string, value: string) =>
      or(
        isNull(sql`${savedSearches.filters} ->> ${key}`),
        sql`${savedSearches.filters} ->> ${key} = ${value}`,
      );
    let last: string | undefined;
    let sent = 0;
    while (true) {
      const batch = await tx
        .select({
          id: savedSearches.id,
          userId: savedSearches.userId,
          filters: sql<SearchFilters>`${savedSearches.filters}`,
        })
        .from(savedSearches)
        .where(
          and(
            eq(savedSearches.alerts, true),
            ne(savedSearches.userId, need.authorId),
            sql`${savedSearches.userId} not in ${members}`,
            // These two filters remove most searches before the full comparison.
            same('type', need.type),
            same('country', need.countryCode),
            last ? gt(savedSearches.id, last) : undefined,
          ),
        )
        .orderBy(asc(savedSearches.id))
        .limit(BATCH);
      if (batch.length === 0) return sent;
      const matches = await findMatches(
        tx,
        needId,
        batch.map((row) => row.filters),
      );
      const people = [...new Set(matches.map((position) => batch[position]?.userId as string))];
      if (people.length > 0) sent += await addAlerts(tx, needId, people);
      last = batch.at(-1)?.id;
    }
  });
}
