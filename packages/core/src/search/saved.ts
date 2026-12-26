import { type ActorIdentity, type Db, schema, withActor } from '@dh/db';
import { and, desc, eq, sql } from 'drizzle-orm';
import { ConflictError, NotFoundError } from '../errors.ts';
import { publicText } from '../text.ts';
import { isUuid, uuidv7 } from '../uuid.ts';
import { checkFilters, type SearchFilters } from './filters.ts';

const { savedSearches } = schema;
const MAX_SAVED = 20;

const columns = {
  id: savedSearches.id,
  name: savedSearches.name,
  filters: sql<SearchFilters>`${savedSearches.filters}`,
  alerts: savedSearches.alerts,
  createdAt: savedSearches.createdAt,
};
export type SavedSearch = Awaited<ReturnType<typeof list>>[number];

/** A person has a maximum of 20 searches. Thus, the list has no pages. */
export const list = (db: Db, identity: ActorIdentity) =>
  withActor(db, identity, (tx) =>
    tx
      .select(columns)
      .from(savedSearches)
      .where(eq(savedSearches.userId, identity.userId))
      .orderBy(desc(savedSearches.id)),
  );

export async function create(
  db: Db,
  identity: ActorIdentity,
  input: { name: string; filters: SearchFilters; alerts: boolean },
): Promise<SavedSearch> {
  const { userId } = identity;
  const values = {
    name: publicText('name', input.name, { max: 80 }),
    filters: checkFilters(input.filters),
    alerts: input.alerts,
  };
  return withActor(db, identity, async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`dh.saved-search:${userId}`}, 0))`,
    );
    if ((await tx.$count(savedSearches, eq(savedSearches.userId, userId))) >= MAX_SAVED) {
      throw new ConflictError(`You can save a maximum of ${MAX_SAVED} searches.`);
    }
    const [saved] = await tx
      .insert(savedSearches)
      .values({ id: uuidv7(), userId, ...values })
      .returning(columns);
    return saved as SavedSearch;
  });
}

const own = (identity: ActorIdentity, id: string) => {
  if (!isUuid(id)) throw new NotFoundError();
  return and(eq(savedSearches.id, id), eq(savedSearches.userId, identity.userId));
};

export const setAlerts = (
  db: Db,
  identity: ActorIdentity,
  { id, alerts }: { id: string; alerts: boolean },
): Promise<SavedSearch> =>
  withActor(db, identity, async (tx) => {
    const [saved] = await tx
      .update(savedSearches)
      .set({ alerts })
      .where(own(identity, id))
      .returning(columns);
    if (!saved) throw new NotFoundError();
    return saved;
  });

export const remove = (db: Db, identity: ActorIdentity, id: string): Promise<{ id: string }> =>
  withActor(db, identity, async (tx) => {
    const [removed] = await tx
      .delete(savedSearches)
      .where(own(identity, id))
      .returning({ id: savedSearches.id });
    if (!removed) throw new NotFoundError();
    return removed;
  });
