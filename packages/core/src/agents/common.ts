import { contactData } from '@dh/db';
import { toScore, wilsonLow } from '../reviews/score.ts';

/** The database has only this value of a key. */
export const hashAgentKey = (key: string) => contactData.hash(`agent-key:${key}`);

/** An agent has a separate score, with the same method as a person (rules 12.2 to 12.5). */
export function agentScore(completed: number, successful: number) {
  const { score } = toScore({
    completed,
    successful,
    reviews: 0,
    stars: null,
    rank: wilsonLow(successful, completed),
  });
  return { completed, successful, score };
}
