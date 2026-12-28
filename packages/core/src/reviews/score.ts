import { schema } from '@dh/db';

const { scores } = schema;

/** A profile with fewer results shows "New", and has no success score (rule 12.5). */
export const MIN_RESULTS = 5;
/** 95% confidence. */
const Z = 1.96;

/**
 * The lower limit of the Wilson interval, from 0 to 1. A small number of results gives a low
 * value, thus one or two good results cannot give a top rank (rule 12.4).
 */
export function wilsonLow(successful: number, completed: number): number {
  if (completed === 0) return 0;
  const share = successful / completed;
  const square = (Z * Z) / completed;
  const spread = Z * Math.sqrt((share * (1 - share) + square / 4) / completed);
  return Math.max(0, (share + square / 2 - spread) / (1 + square));
}

export const scoreColumns = {
  completed: scores.completed,
  successful: scores.successful,
  reviews: scores.reviews,
  stars: scores.stars,
  rank: scores.rank,
};
type ScoreRow = {
  completed: number;
  successful: number;
  reviews: number;
  stars: number | null;
  rank: number;
};

export function toScore(row: ScoreRow | null) {
  if (row === null) return { completed: 0, successful: 0, reviews: 0, stars: null, score: null };
  const { rank, stars, ...counts } = row;
  return {
    ...counts,
    stars: stars === null ? null : Math.round(stars * 10) / 10,
    /** From 0 to 100. `null`: the profile is new. */
    score: counts.completed < MIN_RESULTS ? null : Math.round(rank * 100),
  };
}
export type Score = ReturnType<typeof toScore>;
