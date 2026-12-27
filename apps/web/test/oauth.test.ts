import { expect, it } from 'vitest';
import { authorizeQuery } from '../src/lib/oauth';

it('keeps only the parameters of the request', () => {
  const query = new URLSearchParams(
    authorizeQuery({
      client_id: 'one',
      resource: ['a', 'b'],
      state: 'x&y=1',
      sig: 'signature',
      exp: '1',
      prompt: 'login',
      scope: undefined,
    }),
  );
  expect([...query.keys()]).toEqual(['client_id', 'state', 'resource', 'resource']);
  expect(query.get('state')).toBe('x&y=1');
});
