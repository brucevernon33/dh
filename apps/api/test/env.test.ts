import { expect, it } from 'vitest';
import { loadApiEnv } from '../src/env.ts';

const local = {
  APP_URL: 'http://localhost:3000',
  DATABASE_URL: 'postgres://dh_app:secret@localhost:5432/dh',
  BETTER_AUTH_SECRET: 'local-only-secret-replace-this-value-0123456789',
  SMTP_URL: 'smtp://localhost:1025',
  MAIL_FROM: 'DH <no-reply@dh.localhost>',
};
const production = {
  ...local,
  NODE_ENV: 'production',
  APP_URL: 'https://app.example.com',
  BETTER_AUTH_SECRET: 'k3J9v0Qm2Xw7Rt5Lz8Bn4Hc6Fd1Gs0PaYeUiOoAq',
  SMTP_URL: 'smtps://mail.example.com:465',
};

it('always trusts the application address', () => {
  const env = loadApiEnv({ ...local, TRUSTED_ORIGINS: 'https://b.example.com/' });
  expect(env.trustedOrigins).toEqual(['http://localhost:3000', 'https://b.example.com']);
  expect(env.API_PORT).toBe(4000);
  expect(env.rateLimit).toBe(true);
});

it('refuses a missing variable', () => {
  expect(() => loadApiEnv({ ...local, DATABASE_URL: '' })).toThrow(/DATABASE_URL/);
});

it.each([
  ['BETTER_AUTH_SECRET', local.BETTER_AUTH_SECRET],
  ['AUTH_RATE_LIMIT', 'off'],
  ['SMS_ADAPTER', 'console'],
  ['APP_URL', 'http://app.example.com'],
])('refuses a local value of %s in production', (name, value) => {
  expect(() => loadApiEnv({ ...production, [name]: value })).toThrow(name);
});

it.each([
  ['BETTER_AUTH_SECRET', local.BETTER_AUTH_SECRET],
  ['AUTH_RATE_LIMIT', 'off'],
  ['SMS_ADAPTER', 'console'],
  ['APP_URL', 'http://app.example.com'],
])('refuses a local value of %s on a public address without NODE_ENV', (name, value) => {
  expect(() => loadApiEnv({ ...production, NODE_ENV: undefined, [name]: value })).toThrow(name);
});

it('does not show the value of a secret in an error', () => {
  const secret = 'short-secret';
  try {
    loadApiEnv({ ...local, BETTER_AUTH_SECRET: secret });
    expect.unreachable();
  } catch (error) {
    expect(String(error)).toContain('BETTER_AUTH_SECRET');
    expect(String(error)).not.toContain(secret);
  }
});
