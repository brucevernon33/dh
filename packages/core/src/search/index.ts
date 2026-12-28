import { type ActorIdentity, type Db, schema, type Tx, withActor } from '@dh/db';
import { and, asc, desc, eq, inArray, type SQL, sql } from 'drizzle-orm';
import { ValidationError } from '../errors.ts';
import { isPublicNeed, type Need, selectNeeds, toNeed } from '../needs/index.ts';
import { type Page, type PageInput, pageLimit } from '../page.ts';
import { checkFilters, conditions, document, type SearchFilters, wordQuery } from './filters.ts';

export { sendAlerts } from './alerts.ts';
export type { SearchFilters } from './filters.ts';
export { createMeilisearch } from './meilisearch.ts';
export * as saved from './saved.ts';
export { rebuild, syncNeed, syncOwner } from './sync.ts';

const { needs: needsTable, places: placesTable } = schema;

type Point = { lat: number; lng: number };
export type IndexQuery = {
  filters: SearchFilters;
  /** The point of `filters.placeId`. */
  center?: Point | undefined;
  offset: number;
  limit: number;
};
export type NeedDocument = {
  id: string;
  type: string;
  title: string;
  description: string;
  category: string;
  country: string;
  state: string | null;
  city: string | null;
  locality: string | null;
  remote: boolean;
  reward: number;
  /** Milliseconds since 1970. */
  publishedAt: number;
  endsAt: number;
  _geo: Point | null;
};
/** A copy of the public needs that finds words quickly. The database stays the true record. */
export type SearchIndex = {
  /** Returns the ids of the best needs in their order. */
  search(query: IndexQuery): Promise<string[]>;
  put(documents: NeedDocument[]): Promise<void>;
  remove(ids: string[]): Promise<void>;
};
export type SearchOptions = {
  db: Db;
  /** `null`: the database does the search. */
  index: SearchIndex | null;
  /** Gets the error if the index does not answer. The database then does the search. */
  onIndexError?: ((error: unknown) => void) | undefined;
};
export type SearchInput = SearchFilters & PageInput;

/** A person who needs more results must use better filters. */
const MAX_OFFSET = 1000;

/** The order can depend on the words. Thus, the cursor is a position and not an id. */
function readOffset(cursor: string | undefined): number {
  if (cursor === undefined) return 0;
  const text = Buffer.from(cursor, 'base64url').toString('utf8');
  const offset = /^\d{1,4}$/.test(text) ? Number(text) : Number.NaN;
  if (!(offset <= MAX_OFFSET)) throw new ValidationError('The cursor is not correct.');
  return offset;
}

/**
 * The rank of a need is slow to calculate. With many matches, only the newest get a rank.
 * This must be more than `MAX_OFFSET` and one page.
 */
const MAX_RANKED = 2000;

async function searchDatabase(tx: Tx, { filters, offset, limit }: IndexQuery): Promise<string[]> {
  const newest = [desc(needsTable.publishedAt), desc(needsTable.id)];
  const find = (words?: SQL) =>
    tx
      .select({ id: needsTable.id })
      .from(needsTable)
      .leftJoin(placesTable, eq(placesTable.id, needsTable.placeId))
      .where(and(isPublicNeed(), conditions(filters), words))
      .orderBy(...newest)
      .$dynamic();
  const run = async (words: string, any: boolean) => {
    // Row-level security prevents the use of the word index here. The function can use it.
    const matches = find(
      sql`${needsTable.id} in (select need_id from app.find_needs(${words}, ${any}))`,
    ).limit(MAX_RANKED);
    const rows = await tx
      .select({ id: needsTable.id })
      .from(needsTable)
      .where(inArray(needsTable.id, matches))
      .orderBy(sql`ts_rank(${document}, ${wordQuery(words, any)}) desc`, ...newest)
      .offset(offset)
      .limit(limit);
    return rows.map((row) => row.id);
  };
  if (filters.words === undefined) {
    return (await find().offset(offset).limit(limit)).map((row) => row.id);
  }
  const ids = await run(filters.words, false);
  // A question contains words that no need has. Then one word is sufficient.
  return ids.length === 0 ? run(filters.words, true) : ids;
}

async function readPoint(db: Db, placeId: string): Promise<Point> {
  const [point] = await db
    .select({
      lat: sql<number>`st_y(${placesTable.point}::geometry)`,
      lng: sql<number>`st_x(${placesTable.point}::geometry)`,
    })
    .from(placesTable)
    .where(eq(placesTable.id, placeId));
  if (!point) throw new ValidationError('The place is not correct.');
  return point;
}

/** The index does not have the test needs. */
const isTestUser = (db: Db, identity: ActorIdentity) =>
  withActor(db, identity, async (tx) => {
    const { rows } = await tx.execute<{ test: boolean }>(
      sql`select app.test_partner_id() is not null as test`,
    );
    return rows[0]?.test === true;
  });

/**
 * Finds public needs. The index gives only ids. The database then examines each need again, thus
 * a closed or hidden need cannot show from an old index (rules 20.7 and 20.10).
 */
export async function needs(
  { db, index, onIndexError }: SearchOptions,
  identity: ActorIdentity,
  { cursor, limit: size, ...input }: SearchInput,
): Promise<Page<Need>> {
  const filters = checkFilters(input);
  const offset = readOffset(cursor);
  const limit = pageLimit(size);
  // The extra id shows that a page follows.
  const query = { filters, offset, limit: limit + 1 };
  let found: string[] | undefined;
  // The scores change frequently. Only the database has them.
  if (index && filters.minScore === undefined && !(await isTestUser(db, identity))) {
    try {
      const center = filters.placeId ? await readPoint(db, filters.placeId) : undefined;
      found = await index.search({ ...query, center });
    } catch (error) {
      if (error instanceof ValidationError) throw error;
      onIndexError?.(error);
    }
  }
  return withActor(db, identity, async (tx) => {
    const ids = found ?? (await searchDatabase(tx, query));
    const shown = ids.slice(0, limit);
    const rows = shown.length
      ? await selectNeeds(tx, identity.userId).where(
          and(inArray(needsTable.id, shown), isPublicNeed(), conditions(filters)),
        )
      : [];
    const items = shown.flatMap((id) => rows.filter((row) => row.id === id).map(toNeed));
    const next = offset + limit;
    return ids.length > limit && next <= MAX_OFFSET
      ? { items, nextCursor: Buffer.from(String(next)).toString('base64url') }
      : { items };
  });
}

/** The cities of one country. This is public data. */
export const places = (db: Db, countryCode: string) =>
  db
    .select({
      id: placesTable.id,
      countryCode: placesTable.countryCode,
      state: placesTable.state,
      city: placesTable.city,
      timeZone: placesTable.timeZone,
    })
    .from(placesTable)
    .where(eq(placesTable.countryCode, countryCode))
    .orderBy(asc(placesTable.city), asc(placesTable.state));
export type Place = Awaited<ReturnType<typeof places>>[number];
