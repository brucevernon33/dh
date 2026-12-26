import { z } from 'zod';
import type { SearchFilters } from './filters.ts';
import type { IndexQuery, SearchIndex } from './index.ts';

export type MeilisearchOptions = { url: string; key: string; name?: string };

/** The search must be quick. The database answers if the index is slow. */
const SEARCH_MILLISECONDS = 1500;
const WRITE_MILLISECONDS = 10_000;
const SETTINGS = {
  searchableAttributes: ['title', 'category', 'description', 'city', 'locality', 'state'],
  filterableAttributes: [
    'type',
    'category',
    'country',
    'state',
    'city',
    'locality',
    'remote',
    'reward',
    'publishedAt',
    'endsAt',
    '_geo',
  ],
  sortableAttributes: ['publishedAt'],
};
const found = z.object({ hits: z.array(z.object({ id: z.uuid() })) });

const quote = (text: string) => `"${text.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;

function toFilter(filters: SearchFilters, center: IndexQuery['center']): string[] {
  const parts = [`endsAt > ${Date.now()}`];
  for (const name of ['type', 'category', 'country', 'state', 'city', 'locality'] as const) {
    const value = filters[name];
    if (value !== undefined) parts.push(`${name} = ${quote(value)}`);
  }
  if (filters.remote !== undefined) parts.push(`remote = ${filters.remote}`);
  if (filters.minReward !== undefined) parts.push(`reward >= ${filters.minReward}`);
  if (filters.publishedDays !== undefined) {
    parts.push(`publishedAt >= ${Date.now() - filters.publishedDays * 86_400_000}`);
  }
  if (center && filters.distanceKm !== undefined) {
    parts.push(`_geoRadius(${center.lat}, ${center.lng}, ${filters.distanceKm * 1000})`);
  }
  return parts;
}

/** Connects to Meilisearch. The first change also sends the settings of the index. */
export function createMeilisearch({ url, key, name = 'needs' }: MeilisearchOptions): SearchIndex {
  async function request(
    method: string,
    path: string,
    body: unknown,
    milliseconds = WRITE_MILLISECONDS,
  ): Promise<unknown> {
    const response = await fetch(new URL(`/indexes/${name}${path}`, url), {
      method,
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(milliseconds),
    });
    if (!response.ok) throw new Error(`The search index gave the status ${response.status}.`);
    return response.json();
  }

  let isReady = false;
  const prepare = async () => {
    if (isReady) return;
    await request('PATCH', '/settings', SETTINGS);
    isReady = true;
  };
  return {
    async search({ filters, center, offset, limit }) {
      const body = {
        q: filters.words ?? '',
        filter: toFilter(filters, center),
        ...(filters.words === undefined && { sort: ['publishedAt:desc'] }),
        offset,
        limit,
        attributesToRetrieve: ['id'],
      };
      const result = await request('POST', '/search', body, SEARCH_MILLISECONDS);
      return found.parse(result).hits.map((hit) => hit.id);
    },
    async put(documents) {
      await prepare();
      await request('POST', '/documents?primaryKey=id', documents);
    },
    async remove(ids) {
      await prepare();
      await request('POST', '/documents/delete-batch', ids);
    },
  };
}
