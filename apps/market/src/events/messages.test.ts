import { createHmac } from 'node:crypto';
import { expect, it } from 'vitest';
import { readEnv } from '../env';
import { toMainUnit } from './copy';
import { isSigned } from './signature';

const secret = `whsec_${Buffer.alloc(32, 'a').toString('base64')}`;
const databaseUrl = 'postgres://localhost/market';
const NOW = 1_800_000_000_000;
const body = Buffer.from('{"type":"offer"}');
const headers = (timestamp = NOW / 1000, key = Buffer.alloc(32, 'a')): Record<string, string> => ({
  'webhook-id': 'one',
  'webhook-timestamp': String(timestamp),
  'webhook-signature': `v1,${createHmac('sha256', key).update(`one.${timestamp}.`).update(body).digest('base64')}`,
});
const check = (values: Record<string, string>, text = body) =>
  isSigned(secret, (name) => values[name], text, NOW);

it('accepts only a new message with the correct signature', () => {
  expect(check(headers())).toBe(true);
  expect(check(headers(), Buffer.from('{"type":"order"}'))).toBe(false);
  expect(check({ ...headers(), 'webhook-id': 'two' })).toBe(false);
  expect(check(headers(NOW / 1000 - 301))).toBe(false);
  expect(check(headers(NOW / 1000 + 301))).toBe(false);
  expect(check(headers(undefined, Buffer.alloc(32, 'b')))).toBe(false);
  expect(check({})).toBe(false);
});

it.each([
  [49_950, 'INR', 499.5],
  [1, 'USD', 0.01],
  [500, 'JPY', 500],
  [1234, 'KWD', 1.234],
])('changes %i of %s to the main unit', (amount, currency, expected) => {
  expect(toMainUnit(amount, currency)).toBe(expected);
});

it('refuses an environment without a correct secret, and does not show the value', () => {
  expect(readEnv({ MARKET_DATABASE_URL: databaseUrl, MARKET_SECRET: secret }).secret).toBe(secret);
  expect(() => readEnv({ MARKET_DATABASE_URL: databaseUrl, MARKET_SECRET: 'short-one' })).toThrow(
    /^MARKET_SECRET must be whsec_ and 32 bytes as base64\.$/,
  );
  expect(() => readEnv({ MARKET_SECRET: secret })).toThrow(/MARKET_DATABASE_URL/);
  const local = 'whsec_bG9jYWwtb25seS1tYXJrZXQtc2VjcmV0LTAwMDAwMDE=';
  const values = { MARKET_DATABASE_URL: databaseUrl, MARKET_SECRET: local };
  expect(() => readEnv({ ...values, NODE_ENV: 'production' })).toThrow(/its own secret/);
  expect(readEnv(values).secret).toBe(local);
});
