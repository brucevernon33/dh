import { schema } from '@dh/db';
import { and, eq, gte, type SQL, sql } from 'drizzle-orm';
import { ValidationError } from '../errors.ts';
import type { NeedType } from '../needs/index.ts';
import { MIN_RESULTS } from '../reviews/score.ts';
import { isUuid } from '../uuid.ts';

const { needs, places, scores } = schema;

export type SearchFilters = {
  words?: string | undefined;
  type?: NeedType | undefined;
  category?: string | undefined;
  country?: string | undefined;
  state?: string | undefined;
  city?: string | undefined;
  locality?: string | undefined;
  /** The center of the search. It needs `distanceKm`. */
  placeId?: string | undefined;
  distanceKm?: number | undefined;
  remote?: boolean | undefined;
  /** In the smallest unit of the currency. It needs `country`, which gives the currency. */
  minReward?: number | undefined;
  /** Needs that became public in the last days. */
  publishedDays?: number | undefined;
  /** The success score of the requester, from 1 to 100. */
  minScore?: number | undefined;
};

const TEXTS = ['words', 'category', 'country', 'state', 'city', 'locality'] as const;
const MAX_TEXT = 300;

const between = (value: number | undefined, min: number, max: number) =>
  value === undefined || (Number.isInteger(value) && value >= min && value <= max);

/** Examines the filters. Removes empty texts. */
export function checkFilters(input: SearchFilters): SearchFilters {
  const filters = { ...input };
  for (const name of TEXTS) {
    filters[name] = input[name]?.trim() || undefined;
    if ((filters[name]?.length ?? 0) > MAX_TEXT) {
      throw new ValidationError(`The ${name} must have a maximum of ${MAX_TEXT} characters.`);
    }
  }
  if ((filters.placeId === undefined) !== (filters.distanceKm === undefined)) {
    throw new ValidationError('A distance needs a city, and a city center needs a distance.');
  }
  if (filters.placeId !== undefined && !isUuid(filters.placeId)) {
    throw new ValidationError('The place is not correct.');
  }
  if (filters.minReward !== undefined && !filters.country) {
    throw new ValidationError('A filter for the reward needs a country.');
  }
  if (
    !between(filters.distanceKm, 1, 1000) ||
    !between(filters.minReward, 1, Number.MAX_SAFE_INTEGER) ||
    !between(filters.publishedDays, 1, 366) ||
    !between(filters.minScore, 1, 100)
  ) {
    throw new ValidationError('A number in the filters is not correct.');
  }
  return Object.fromEntries(
    Object.entries(filters).filter(([, value]) => value !== undefined),
  ) as SearchFilters;
}

const sameText = (column: SQL | typeof needs.city | typeof places.state, value?: string) =>
  value === undefined ? undefined : sql`lower(${column}) = lower(${value})`;

/** This expression is the same as in the index `needs_words_idx`. */
export const document = sql`to_tsvector('simple', ${needs.title} || ' ' || ${needs.category} || ' ' || ${needs.description})`;
export const wordQuery = (words: string, any: boolean) => sql`app.word_query(${words}, ${any})`;

/** All filters without the words. The query must join `places` to `needs`. */
export const conditions = (filters: SearchFilters): SQL | undefined =>
  and(
    filters.type && eq(needs.type, filters.type),
    sameText(sql`${needs.category}`, filters.category),
    filters.country ? eq(needs.countryCode, filters.country) : undefined,
    sameText(places.state, filters.state),
    sameText(needs.city, filters.city),
    sameText(sql`${needs.locality}`, filters.locality),
    filters.placeId === undefined
      ? undefined
      : sql`st_dwithin(${places.point}, (select c.point from ${places} c
          where c.id = ${filters.placeId}), ${(filters.distanceKm ?? 0) * 1000})`,
    filters.remote === undefined ? undefined : eq(needs.remote, filters.remote),
    filters.minReward === undefined
      ? undefined
      : sql`coalesce(${needs.acceptedFee}, 0) + coalesce(${needs.successFee}, 0) >= ${filters.minReward}`,
    filters.publishedDays === undefined
      ? undefined
      : gte(needs.publishedAt, new Date(Date.now() - filters.publishedDays * 86_400_000)),
    filters.minScore === undefined
      ? undefined
      : sql`exists (select 1 from ${scores} s where s.completed >= ${MIN_RESULTS}
          and round(s.rank::numeric * 100) >= ${filters.minScore}
          and case when ${needs.organisationId} is null then s.user_id = ${needs.authorId}
            else s.organisation_id = ${needs.organisationId} end)`,
  );
