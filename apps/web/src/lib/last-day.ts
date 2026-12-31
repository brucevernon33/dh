const DAY = 86_400_000;
const MAX_DAYS = 90;

/** The day ends in UTC, the same as for a need. Each person then sees the same last day. */
export const endOf = (day: string) => new Date(`${day}T23:59:59.000Z`);

/** The calendar day of the person, as the date control gives it. */
const localDay = (days: number) => new Date(Date.now() + days * DAY).toLocaleDateString('sv');

/** The API has the same limit for an opportunity. This check gives the message at the field. */
export function lastDayError(day: string): string | undefined {
  if (!day) return 'Select the last day.';
  return endOf(day).getTime() > Date.now() && day <= localDay(MAX_DAYS)
    ? undefined
    : `Select a day in the next ${MAX_DAYS} days.`;
}
