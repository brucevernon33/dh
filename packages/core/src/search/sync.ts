import { type Db, schema, type Tx, withContext } from '@dh/db';
import { and, asc, eq, gt, isNull, type SQL, sql } from 'drizzle-orm';
import { isPublicNeed } from '../needs/index.ts';
import { isUuid } from '../uuid.ts';
import type { NeedDocument, SearchIndex } from './index.ts';

const { needs, places } = schema;
const BATCH = 500;

async function readDocuments(tx: Tx, filter: SQL | undefined): Promise<NeedDocument[]> {
  const rows = await tx
    .select({
      need: needs,
      state: places.state,
      lat: sql<number | null>`st_y(${places.point}::geometry)`,
      lng: sql<number | null>`st_x(${places.point}::geometry)`,
    })
    .from(needs)
    .leftJoin(places, eq(places.id, needs.placeId))
    // Test needs are not in the index (rule 10.17).
    .where(and(isPublicNeed(), isNull(needs.testPartnerId), filter))
    .orderBy(asc(needs.id))
    .limit(BATCH);
  return rows.map(({ need, state, lat, lng }) => ({
    id: need.id,
    type: need.type,
    title: need.title,
    description: need.description,
    category: need.category,
    country: need.countryCode,
    state,
    city: need.city,
    locality: need.locality,
    remote: need.remote,
    reward: (need.acceptedFee ?? 0) + (need.successFee ?? 0),
    publishedAt: need.publishedAt?.getTime() ?? 0,
    endsAt: need.endsAt.getTime(),
    _geo: lat === null || lng === null ? null : { lat, lng },
  }));
}

/** Copies the state of one need to the index. The event can come late or two times. */
export async function syncNeed(db: Db, index: SearchIndex, needId: string): Promise<void> {
  if (!isUuid(needId)) return;
  const documents = await withContext(db, 'system', (tx) =>
    readDocuments(tx, eq(needs.id, needId)),
  );
  if (documents.length > 0) await index.put(documents);
  else await index.remove([needId]);
}

/** Copies all needs of a person or an organisation again, after a deletion or a restoration. */
export async function syncOwner(
  db: Db,
  index: SearchIndex,
  { type, id }: { type: string; id: string },
): Promise<void> {
  if (!isUuid(id)) return;
  const rows = await withContext(db, 'system', (tx) =>
    tx
      .select({ id: needs.id })
      .from(needs)
      .where(
        and(
          eq(needs.status, 'published'),
          type === 'user'
            ? and(eq(needs.authorId, id), isNull(needs.organisationId))
            : eq(needs.organisationId, id),
        ),
      ),
  );
  for (const row of rows) await syncNeed(db, index, row.id);
}

/** Copies all public needs to the index. The worker does this when it starts. */
export async function rebuild(db: Db, index: SearchIndex): Promise<number> {
  let last: string | undefined;
  let total = 0;
  while (true) {
    const documents = await withContext(db, 'system', (tx) =>
      readDocuments(tx, last ? gt(needs.id, last) : undefined),
    );
    if (documents.length === 0) return total;
    await index.put(documents);
    total += documents.length;
    last = documents.at(-1)?.id;
  }
}
