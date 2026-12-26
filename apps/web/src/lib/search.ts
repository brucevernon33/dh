import {
  type Country,
  NEED_TYPES,
  type NeedType,
  type Place,
  type SearchFilters,
} from '@dh/api/client';
import { feeInput, formatMoney, parseMoney } from './money';
import { countryName, needTypeNames } from './text';

type Values = Record<string, string | string[] | undefined>;
/** The countries and cities that the filters can use. */
export type SearchData = { countries: Country[]; places: Place[] };

export const DISTANCES = [25, 50, 100, 250];
export const DAYS = [1, 7, 30];
export const SCORES = [25, 50, 75];

const read = (value: Values[string]) =>
  (Array.isArray(value) ? value[0] : value)?.trim().slice(0, 300) || undefined;
const choice = (value: Values[string], choices: number[]) =>
  choices.find((item) => String(item) === read(value));

const withoutEmpty = <T extends object>(value: T): T =>
  Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T;

/** Reads the filters of the address. An incorrect value is the same as no filter. */
export function readFilters(values: Values, { countries, places }: SearchData): SearchFilters {
  const asked = countries.find((item) => item.code === read(values.country))?.code;
  const found = places.find((item) => item.id === read(values.place));
  const place = asked && found?.countryCode !== asked ? undefined : found;
  const country = asked ?? place?.countryCode;
  const currency = countries.find((item) => item.code === country)?.currency;
  const distanceKm = choice(values.distance, DISTANCES);
  const reward = read(values.reward);
  return withoutEmpty<SearchFilters>({
    words: read(values.words),
    type: NEED_TYPES.find((item): item is NeedType => item === read(values.type)),
    country,
    ...(place && (distanceKm ? { placeId: place.id, distanceKm } : { city: place.city })),
    state: read(values.state),
    category: read(values.category),
    locality: read(values.locality),
    remote: read(values.remote) === 'true' ? true : undefined,
    minReward: (reward && currency && parseMoney(reward, currency)) || undefined,
    publishedDays: choice(values.days, DAYS),
    minScore: choice(values.score, SCORES),
  });
}

/** Makes the values of the address from filters, for example from a saved search. */
export function toQuery(
  filters: SearchFilters,
  { countries, places }: SearchData,
): Record<string, string> {
  const place = places.find((item) =>
    filters.placeId
      ? item.id === filters.placeId
      : item.city === filters.city && item.countryCode === filters.country,
  );
  const currency = countries.find((item) => item.code === filters.country)?.currency;
  return withoutEmpty({
    // A city that is not in the list is a word.
    words: [filters.words, place ? undefined : filters.city].filter(Boolean).join(' ') || undefined,
    type: filters.type,
    country: filters.country,
    place: place?.id,
    distance: filters.distanceKm?.toString(),
    state: filters.state,
    category: filters.category,
    locality: filters.locality,
    remote: filters.remote ? 'true' : undefined,
    reward: filters.minReward && currency ? feeInput(filters.minReward, currency) : undefined,
    days: filters.publishedDays?.toString(),
    score: filters.minScore?.toString(),
  }) as Record<string, string>;
}

/** Describes the filters in one line. */
export function filterText(filters: SearchFilters, { countries, places }: SearchData): string {
  const center = places.find((item) => item.id === filters.placeId)?.city;
  const currency = countries.find((item) => item.code === filters.country)?.currency;
  const parts = [
    filters.words && `“${filters.words}”`,
    filters.type && needTypeNames[filters.type],
    filters.category,
    center && `${filters.distanceKm} km from ${center}`,
    filters.locality,
    filters.city,
    filters.state,
    filters.country && countryName(filters.country),
    filters.remote && 'remote',
    filters.minReward && currency && `${formatMoney(filters.minReward, currency)} or more`,
    filters.publishedDays &&
      (filters.publishedDays === 1 ? 'last day' : `last ${filters.publishedDays} days`),
    filters.minScore && `success score ${filters.minScore} or more`,
  ].filter(Boolean);
  return parts.join(', ') || 'All open needs';
}
