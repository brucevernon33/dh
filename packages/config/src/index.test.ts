import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { EnvError, envText, isSearchSafe, loadEnv } from './index.ts';

describe('loadEnv', () => {
  const schema = z.object({
    SECRET: z.string().min(32),
    PORT: envText.port(4000),
    ORIGINS: envText.list(),
  });

  it('returns typed values and defaults', () => {
    const env = loadEnv(schema, { SECRET: 'x'.repeat(32), ORIGINS: 'a, b,,' });
    expect(env).toEqual({ SECRET: 'x'.repeat(32), PORT: 4000, ORIGINS: ['a', 'b'] });
  });

  it('refuses a missing variable and an empty variable', () => {
    expect(() => loadEnv(schema, {})).toThrow(EnvError);
    expect(() => loadEnv(schema, { SECRET: '' })).toThrow(/SECRET/);
  });

  it('does not show the value in the error', () => {
    try {
      loadEnv(schema, { SECRET: 'short-secret', PORT: 'not-a-port' });
      expect.unreachable();
    } catch (error) {
      expect(String(error)).toMatch(/SECRET/);
      expect(String(error)).toMatch(/PORT/);
      expect(String(error)).not.toMatch(/short-secret|not-a-port/);
    }
  });

  it('changes a web address into an origin', () => {
    expect(loadEnv(z.object({ URL: envText.webOrigin() }), { URL: 'http://a.test:1/x' })).toEqual({
      URL: 'http://a.test:1',
    });
  });
});

it.each([
  [true, {}],
  [true, { SEARCH_URL: 'http://index:7700', SEARCH_KEY: 'a-long-private-value' }],
  [false, { SEARCH_URL: 'http://index:7700' }],
  [false, { SEARCH_URL: 'http://index:7700', SEARCH_KEY: 'meili_local_master_key' }],
])('a public search index needs its own key: %s for %j', (expected, search) => {
  expect(isSearchSafe({ NODE_ENV: 'production', APP_URL: 'https://a.example', ...search })).toBe(
    expected,
  );
  expect(isSearchSafe({ NODE_ENV: 'development', APP_URL: 'http://localhost', ...search })).toBe(
    true,
  );
});
