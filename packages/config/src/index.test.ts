import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { EnvError, envText, loadEnv } from './index.ts';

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
