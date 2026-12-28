import { describe, expect, it } from 'vitest';
import { minimumPrice, priceStep, selectWinners } from './prices.ts';

const bid = (id: string, amount: number, second = 0) => ({
  id,
  amount,
  bidAt: new Date(1_800_000_000_000 + second * 1000),
});
const prices = (...amounts: number[]) =>
  selectWinners(
    amounts.map((amount, index) => bid(String(index), amount, index)),
    { minimum: 100, step: 5 },
  ).map(({ bid: { id }, price }) => [id, price]);

describe('the minimum price (rule 13.4)', () => {
  it('increases with the demand, between two limits', () => {
    expect([0, 5, 15, 1000].map((demand) => minimumPrice(1000, demand, 100))).toEqual([
      500, 1000, 2000, 3000,
    ]);
  });
  it('is not less than the smallest payment', () => {
    expect(minimumPrice(100, 0, 80)).toBe(80);
  });
  it('gives a step of 1 or more', () => {
    expect([priceStep(1000), priceStep(3)]).toEqual([50, 1]);
  });
});

describe('the winners (rules 13.5 to 13.8)', () => {
  it('are the five highest bids, and each pays the next bid plus one step', () => {
    expect(prices(200, 700, 300, 600, 400, 500)).toEqual([
      ['1', 605],
      ['3', 505],
      ['5', 405],
      ['4', 305],
      ['2', 205],
    ]);
  });
  it('never pay more than their own bid', () => {
    expect(prices(302, 300)).toEqual([
      ['0', 302],
      ['1', 100],
    ]);
  });
  it('are in the sequence of the time if the bids are equal', () => {
    const bids = [bid('late', 200, 2), bid('early', 200, 1)];
    const winners = selectWinners(bids, { minimum: 100, step: 5 });
    expect(winners.map((winner) => [winner.bid.id, winner.price])).toEqual([
      ['early', 200],
      ['late', 100],
    ]);
  });
  it('pay the minimum if there is no lower bid', () => {
    expect(prices(900)).toEqual([['0', 100]]);
  });
  it('do not include a bid below the minimum', () => {
    expect(prices(99)).toEqual([]);
    expect(prices(200, 99)).toEqual([['0', 100]]);
  });
});
