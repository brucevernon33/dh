import { describe, expect, it } from 'vitest';
import { toScore, wilsonLow } from './score.ts';

describe('the rank value', () => {
  it('is low for a small number of good results (rule 12.4)', () => {
    expect(wilsonLow(0, 0)).toBe(0);
    expect(wilsonLow(0, 9)).toBe(0);
    expect(wilsonLow(2, 2)).toBeCloseTo(0.342, 3);
    expect(wilsonLow(19, 20)).toBeCloseTo(0.764, 3);
    expect(wilsonLow(2, 2)).toBeLessThan(wilsonLow(19, 20));
  });
});

describe('the score of a profile', () => {
  const row = { successful: 4, reviews: 1, stars: 4.25, rank: 0.51 };
  it('is not shown before five results (rule 12.5)', () => {
    expect(toScore(null)).toEqual({
      completed: 0,
      successful: 0,
      reviews: 0,
      stars: null,
      score: null,
    });
    expect(toScore({ ...row, completed: 4 }).score).toBeNull();
    expect(toScore({ ...row, completed: 5 })).toEqual({
      completed: 5,
      successful: 4,
      reviews: 1,
      stars: 4.3,
      score: 51,
    });
  });
});
