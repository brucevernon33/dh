/* The calculations of an auction. They use no database. */

export const POSITIONS = 5;
const LOWEST_FACTOR = 0.5;
const HIGHEST_FACTOR = 3;
const BIDS_FOR_ONE_FACTOR = 10;
const STEP_SHARE = 20;

/**
 * The minimum price of one hour. High demand increases it, and low demand decreases it (rule 13.4).
 * `demand` is the average number of bids for this hour in the last days.
 */
export function minimumPrice(base: number, demand: number, providerMinimum: number): number {
  const factor = Math.min(
    HIGHEST_FACTOR,
    Math.max(LOWEST_FACTOR, LOWEST_FACTOR + demand / BIDS_FOR_ONE_FACTOR),
  );
  return Math.max(providerMinimum, Math.round(base * factor));
}

/** 5% of the minimum price, and 1 or more. */
export const priceStep = (minimum: number) => Math.max(1, Math.round(minimum / STEP_SHARE));

type Bid = { id: string; amount: number; bidAt: Date };
export type Winner<T extends Bid> = { bid: T; number: number; price: number };

/**
 * The five highest bids win. Each winner pays the next lower bid plus one step, but not less than
 * the minimum and not more than its own bid (rules 13.5 to 13.8).
 */
export function selectWinners<T extends Bid>(
  bids: readonly T[],
  { minimum, step }: { minimum: number; step: number },
): Winner<T>[] {
  const sorted = bids
    .filter((bid) => bid.amount >= minimum)
    .sort(
      (a, b) =>
        b.amount - a.amount ||
        a.bidAt.getTime() - b.bidAt.getTime() ||
        // Two bids in one millisecond. The id then gives a fixed sequence.
        (a.id < b.id ? -1 : 1),
    );
  return sorted.slice(0, POSITIONS).map((bid, index) => {
    const next = sorted[index + 1];
    const price = next ? Math.min(bid.amount, next.amount + step) : minimum;
    return { bid, number: index + 1, price: Math.max(minimum, price) };
  });
}
