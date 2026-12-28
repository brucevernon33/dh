import { describe, expect, it } from 'vitest';
import { loadApiEnv } from '../src/env.ts';

const local = {
  APP_URL: 'http://localhost:3000',
  DATABASE_URL: 'postgres://dh_app:secret@localhost:5432/dh',
  BETTER_AUTH_SECRET: 'local-only-secret-replace-this-value-0123456789',
  CONTACT_DATA_KEY: Buffer.from('local-only-contact-data-key-0001').toString('base64'),
  SMTP_URL: 'smtp://localhost:1025',
  MAIL_FROM: 'DH <no-reply@dh.localhost>',
};
const production = {
  ...local,
  NODE_ENV: 'production',
  APP_URL: 'https://app.example.com',
  BETTER_AUTH_SECRET: 'k3J9v0Qm2Xw7Rt5Lz8Bn4Hc6Fd1Gs0PaYeUiOoAq',
  CONTACT_DATA_KEY: 'p7Vq0mXyB3sKcR9tLw2ZfHn6Jd8UgAe1QoTi5NbSxWk=',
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
  ['CONTACT_DATA_KEY', local.CONTACT_DATA_KEY],
  ['AUTH_RATE_LIMIT', 'off'],
  ['SMS_ADAPTER', 'console'],
  ['PAYMENT_PROVIDER', 'test'],
  ['APP_URL', 'http://app.example.com'],
])('refuses a local value of %s in production', (name, value) => {
  expect(() => loadApiEnv({ ...production, [name]: value })).toThrow(name);
});

it.each([
  ['BETTER_AUTH_SECRET', local.BETTER_AUTH_SECRET],
  ['CONTACT_DATA_KEY', local.CONTACT_DATA_KEY],
  ['AUTH_RATE_LIMIT', 'off'],
  ['SMS_ADAPTER', 'console'],
  ['PAYMENT_PROVIDER', 'test'],
  ['APP_URL', 'http://app.example.com'],
])('refuses a local value of %s on a public address without NODE_ENV', (name, value) => {
  expect(() => loadApiEnv({ ...production, NODE_ENV: undefined, [name]: value })).toThrow(name);
});

it('accepts the production values', () => {
  expect(loadApiEnv(production).NODE_ENV).toBe('production');
});

it.each(['', 'c2hvcnQ=', 'not base64 at all, but it is a long text'])(
  'refuses the contact data key "%s"',
  (key) => {
    expect(() => loadApiEnv({ ...local, CONTACT_DATA_KEY: key })).toThrow('CONTACT_DATA_KEY');
  },
);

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

describe('the payment providers', () => {
  const stripe = { STRIPE_SECRET_KEY: 'sk_test_1', STRIPE_WEBHOOK_SECRET: 'secret' };
  it('can be different in each country', () => {
    const env = loadApiEnv({ ...local, ...stripe, PAYMENT_COUNTRIES: 'IN=test, GB=stripe' });
    expect(env.PAYMENT_COUNTRIES).toEqual({ IN: 'test', GB: 'stripe' });
    expect(env.PAYMENT_PROVIDER).toBe('none');
  });
  it('need their keys', () => {
    expect(() => loadApiEnv({ ...local, PAYMENT_PROVIDER: 'stripe' })).toThrow('STRIPE_SECRET_KEY');
    expect(() => loadApiEnv({ ...local, PAYMENT_COUNTRIES: 'IN=razorpay' })).toThrow(
      'RAZORPAY_KEY_ID',
    );
    expect(() => loadApiEnv({ ...local, PAYMENT_COUNTRIES: 'India' })).toThrow('PAYMENT_COUNTRIES');
  });
  it('never use test payments in production or a live key on a local address', () => {
    expect(() => loadApiEnv({ ...production, PAYMENT_COUNTRIES: 'IN=test' })).toThrow(
      'PAYMENT_COUNTRIES',
    );
    const live = { ...stripe, PAYMENT_PROVIDER: 'stripe', STRIPE_SECRET_KEY: 'sk_live_1' };
    expect(() => loadApiEnv({ ...local, ...live })).toThrow('live key');
    expect(loadApiEnv({ ...production, ...live }).PAYMENT_PROVIDER).toBe('stripe');
  });
});
