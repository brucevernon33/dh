import { describe, expect, test } from 'vitest';
import { filterText, readFilters, toQuery } from '@/lib/search';
import { scoreText } from '@/lib/text';

const countries = [
  { code: 'IN', name: 'India', currency: 'INR', defaultLocale: 'en-IN', timeZone: 'Asia/Kolkata' },
  { code: 'US', name: 'USA', currency: 'USD', defaultLocale: 'en-US', timeZone: 'UTC' },
];
const place = { state: 'Maharashtra', timeZone: 'Asia/Kolkata', countryCode: 'IN' };
const places = [
  { ...place, id: 'p1', city: 'Mumbai' },
  { ...place, id: 'p2', city: 'Pune' },
];
const data = { countries, places };

describe('the filters in the address', () => {
  test('become filters of the API, and back', () => {
    const query = {
      words: 'accounting',
      type: 'job',
      country: 'IN',
      place: 'p2',
      distance: '50',
      state: 'Maharashtra',
      category: 'Software',
      locality: 'Baner',
      remote: 'true',
      reward: '1500.00',
      days: '7',
      score: '50',
    };
    const filters = readFilters(query, data);
    expect(filters).toEqual({
      words: 'accounting',
      type: 'job',
      country: 'IN',
      placeId: 'p2',
      distanceKm: 50,
      state: 'Maharashtra',
      category: 'Software',
      locality: 'Baner',
      remote: true,
      minReward: 150_000,
      publishedDays: 7,
      minScore: 50,
    });
    expect(toQuery(filters, data)).toEqual(query);
  });

  test('use the city itself without a distance', () => {
    const filters = readFilters({ place: 'p1' }, data);
    expect(filters).toEqual({ country: 'IN', city: 'Mumbai' });
    expect(toQuery(filters, data)).toEqual({ country: 'IN', place: 'p1' });
  });

  test('ignore values that are not correct', () => {
    expect(
      readFilters(
        {
          type: 'x',
          country: 'XX',
          place: 'x',
          distance: '50',
          remote: 'no',
          reward: '5',
          days: '-1',
          score: '900',
          words: ['  ', 'a'],
        },
        data,
      ),
    ).toEqual({});
    // The city is in a different country.
    expect(readFilters({ country: 'US', place: 'p1' }, data)).toEqual({ country: 'US' });
  });

  test('have a short text', () => {
    const filters = readFilters({ words: 'tax', place: 'p2', distance: '50', reward: '5' }, data);
    expect(filterText(filters, data)).toBe('“tax”, 50 km from Pune, India, ₹5 or more');
    expect(filterText({}, data)).toBe('All open needs');
  });
});

test('a new profile has no score', () => {
  expect(scoreText({ score: null })).toBe('New');
  expect(scoreText({ score: 84 })).toBe('Success score 84 of 100');
});
