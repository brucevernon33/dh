import { describe, expect, it } from 'vitest';
import { checkRazorpayKeys, checkStripeKeys } from './key-check.ts';
import type { Fetch } from './provider-http.ts';
import { STRIPE_EVENTS } from './stripe.ts';

const BASE = 'https://app.example.com';
const ADDRESS = `${BASE}/api/v1/webhooks/payments/stripe`;
const live = { secretKey: 'sk_live_1', webhookSecret: 'whsec_1' };
const razorpay = { keyId: 'rzp_live_1', keySecret: 'secret', webhookSecret: 'hook' };

/** Answers by the path of the request, and refuses each path that is not in the list. */
const answers =
  (list: Record<string, [number, unknown]>): Fetch =>
  async (url) => {
    const [status, body] = list[new URL(url).pathname] ?? [500, {}];
    return Response.json(body, { status });
  };
const stripe = (endpoints: unknown[], keys = live) =>
  checkStripeKeys(
    keys,
    BASE,
    answers({ '/v1/balance': [200, {}], '/v1/webhook_endpoints': [200, { data: endpoints }] }),
  );
const endpoint = { url: ADDRESS, status: 'enabled', enabled_events: [...STRIPE_EVENTS] };
const states = (checks: { state: string }[]) => checks.map(({ state }) => state);

describe('Stripe', () => {
  it('accepts a live key with a complete webhook', async () => {
    expect(states(await stripe([endpoint]))).toEqual(['ok', 'ok']);
    expect(states(await stripe([{ ...endpoint, enabled_events: ['*'] }]))).toEqual(['ok', 'ok']);
  });

  it('tells that a test key moves no true money', async () => {
    const [key] = await stripe([endpoint], { ...live, secretKey: 'sk_test_1' });
    expect(key).toMatchObject({ state: 'warning', text: expect.stringContaining('test key') });
  });

  it('refuses a key that Stripe does not know, and does not show it', async () => {
    const checks = await checkStripeKeys(
      live,
      BASE,
      answers({ '/v1/balance': [401, { error: { type: 'invalid_request_error' } }] }),
    );
    expect(states(checks)).toEqual(['error']);
    expect(JSON.stringify(checks)).toContain('401');
    expect(JSON.stringify(checks)).not.toContain('sk_live_1');
  });

  it('names the address of a missing webhook', async () => {
    const other = { ...endpoint, url: 'https://other.example.com/hook' };
    const [, webhook] = await stripe([other]);
    expect(webhook).toMatchObject({ state: 'error', text: expect.stringContaining(ADDRESS) });
  });

  it('refuses a webhook that is off', async () => {
    const [, webhook] = await stripe([{ ...endpoint, status: 'disabled' }]);
    expect(webhook?.state).toBe('error');
  });

  it('names the missing events of a webhook', async () => {
    const [, webhook] = await stripe([
      { ...endpoint, enabled_events: STRIPE_EVENTS.filter((name) => !name.includes('dispute')) },
    ]);
    expect(webhook).toMatchObject({
      state: 'error',
      text: expect.stringMatching(/: charge\.dispute\.funds_withdrawn\.$/),
    });
  });

  it('gives a warning if the key cannot read the webhooks', async () => {
    const checks = await checkStripeKeys(
      live,
      BASE,
      answers({ '/v1/balance': [200, {}], '/v1/webhook_endpoints': [403, {}] }),
    );
    expect(states(checks)).toEqual(['ok', 'warning']);
  });
});

describe('Razorpay', () => {
  it('accepts the keys, and asks for a look at the webhook', async () => {
    const checks = await checkRazorpayKeys(
      razorpay,
      BASE,
      answers({ '/v1/payments': [200, { items: [] }] }),
    );
    expect(states(checks)).toEqual(['ok', 'warning']);
    expect(checks[1]?.text).toContain(`${BASE}/api/v1/webhooks/payments/razorpay`);
  });

  it('refuses wrong keys', async () => {
    const checks = await checkRazorpayKeys(razorpay, BASE, answers({ '/v1/payments': [401, {}] }));
    expect(states(checks)).toEqual(['error']);
  });
});
