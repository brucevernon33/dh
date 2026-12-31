import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { endOf, lastDayError } from '@/lib/last-day';

const REFUSED = 'Select a day in the next 90 days.';
const DAY = 86_400_000;

describe('the last day of an opportunity', () => {
  const zone = process.env.TZ;
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });

  // Each time is on 31 December for the person.
  test.each([
    ['Asia/Kolkata', '2026-12-30T19:00:00Z'],
    ['UTC', '2026-12-31T12:00:00Z'],
    ['America/Los_Angeles', '2026-12-31T20:00:00Z'],
  ])('permits today to day 90 in %s', (timeZone, now) => {
    process.env.TZ = timeZone;
    vi.setSystemTime(new Date(now));
    expect(lastDayError('2026-12-31')).toBeUndefined();
    expect(lastDayError('2027-03-31')).toBeUndefined();
    expect(lastDayError('2027-04-01')).toBe(REFUSED);
    expect(lastDayError('2026-12-29')).toBe(REFUSED);
    // The API permits less than 92 times 24 hours.
    expect(endOf('2027-03-31').getTime() - Date.now()).toBeLessThan(92 * DAY);
  });

  test('refuses a day that ended in UTC, and an empty value', () => {
    process.env.TZ = 'America/Los_Angeles';
    vi.setSystemTime(new Date('2027-01-01T03:00:00Z'));
    expect(lastDayError('2026-12-31')).toBe(REFUSED);
    expect(lastDayError('')).toBe('Select the last day.');
  });

  test('ends in UTC', () => {
    expect(endOf('2027-01-30').toISOString()).toBe('2027-01-30T23:59:59.000Z');
  });
});
