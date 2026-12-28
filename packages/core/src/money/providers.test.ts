import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ForbiddenError } from '../errors.ts';
import type { Fetch } from './provider-http.ts';
import { createProviders } from './providers.ts';
import { createRazorpay } from './razorpay.ts';
import { createStripe } from './stripe.ts';

const BASE = 'https://app.example.com';
const id = '01990000-0000-7000-8000-000000000001';
const stripeKeys = { secretKey: 'stripe-key', webhookSecret: 'stripe-secret' };
const razorpayKeys = { keyId: 'key-id', keySecret: 'key-secret', webhookSecret: 'razor-secret' };
const hmac = (secret: string, text: string) =>
  createHmac('sha256', secret).update(text).digest('hex');
const createdAt = new Date('2026-12-28T10:00:00Z');
const payment = {
  id,
  amount: 118_000,
  currency: 'INR',
  createdAt,
  expiresAt: new Date(createdAt.getTime() + 5 * 60_000),
  title: 'Plan for one year',
  returnPath: '/plan',
};
const END = createdAt.getTime() / 1000 + 3600;

type Call = { url: string; method: string; headers: Record<string, string>; body: string };
/** Gives the answers in sequence, and keeps the requests. */
function answers(...list: [number, unknown][]) {
  const calls: Call[] = [];
  const fetcher: Fetch = async (url, init) => {
    calls.push({ url, ...(init as Omit<Call, 'url'>) });
    const [status, body] = list.shift() ?? [500, {}];
    return Response.json(body, { status });
  };
  return { calls, fetcher };
}
afterEach(() => vi.useRealTimers());

describe('Stripe', () => {
  const signed = (event: object, { secret = 'stripe-secret', age = 0 } = {}) => {
    const body = JSON.stringify(event);
    const time = Math.floor(Date.now() / 1000) - age;
    const signature = `t=${time},v1=${'0'.repeat(64)},v1=${hmac(secret, `${time}.${body}`)}`;
    return [body, new Headers({ 'stripe-signature': signature })] as const;
  };
  const session = (type: string, status = 'paid') => ({
    id: 'evt_1',
    type,
    data: {
      object: {
        id: 'cs_1',
        payment_status: status,
        payment_intent: 'pi_1',
        amount_total: 118_000,
        currency: 'inr',
        metadata: { paymentId: id },
      },
    },
  });
  const provider = createStripe(stripeKeys, BASE);

  it('opens a checkout with the id of the payment as the key', async () => {
    const { calls, fetcher } = answers([200, { id: 'cs_1', url: 'https://checkout.example/1' }]);
    const stripe = createStripe(stripeKeys, BASE, fetcher);
    expect(await stripe.createCheckout(payment)).toEqual({
      ref: 'cs_1',
      url: 'https://checkout.example/1',
    });
    expect(calls[0]?.url).toBe('https://api.stripe.com/v1/checkout/sessions');
    expect(calls[0]?.headers).toMatchObject({
      Authorization: 'Bearer stripe-key',
      'Idempotency-Key': `checkout:${id}`,
    });
    const fields = Object.fromEntries(new URLSearchParams(calls[0]?.body));
    expect(fields).toMatchObject({
      mode: 'payment',
      'line_items[0][price_data][currency]': 'inr',
      'line_items[0][price_data][unit_amount]': '118000',
      'metadata[paymentId]': id,
      success_url: `${BASE}/plan`,
      // Stripe refuses an end that is less than 30 minutes from now.
      expires_at: String(END),
    });
  });

  it('reads a paid checkout and ignores a payment that is not complete', () => {
    const paid = {
      id: 'evt_1',
      paymentId: id,
      chargeRef: 'pi_1',
      amount: 118_000,
      currency: 'INR',
    };
    const read = (event: object) => provider.readEvent(...signed(event));
    expect(read(session('checkout.session.completed'))).toEqual({ ...paid, type: 'paid' });
    expect(read(session('checkout.session.completed', 'unpaid'))).toBeNull();
    expect(read(session('checkout.session.async_payment_succeeded'))).toMatchObject({
      type: 'paid',
    });
    expect(read(session('checkout.session.async_payment_failed', 'unpaid'))).toMatchObject({
      type: 'failed',
    });
    expect(read({ id: 'evt_2', type: 'customer.created', data: { object: {} } })).toBeNull();
  });

  it('reads the loss of money in a dispute', () => {
    const object = { payment_intent: 'pi_1', amount: 118_000, currency: 'inr' };
    const event = { id: 'evt_3', type: 'charge.dispute.funds_withdrawn', data: { object } };
    expect(provider.readEvent(...signed(event))).toEqual({
      id: 'evt_3',
      type: 'reversed',
      chargeRef: 'pi_1',
      amount: 118_000,
      currency: 'INR',
    });
  });

  it('refuses a false, old or changed message', () => {
    const event = session('checkout.session.completed');
    const refuses = (body: string, headers: Headers) =>
      expect(() => provider.readEvent(body, headers)).toThrow(ForbiddenError);
    refuses(...signed(event, { secret: 'other' }));
    refuses(...signed(event, { age: 301 }));
    const [body, headers] = signed(event);
    refuses(body.replace('118000', '118001'), headers);
    refuses(body, new Headers());
    refuses(body, new Headers({ 'stripe-signature': `v1=${hmac('stripe-secret', `.${body}`)}` }));
  });

  it('refunds the charge, and hides the text of an error', async () => {
    const { calls, fetcher } = answers(
      [200, { id: 're_1' }],
      [402, { error: { code: 'card_declined', message: 'secret text' } }],
    );
    const stripe = createStripe(stripeKeys, BASE, fetcher);
    const refund = { id, amount: 500, currency: 'INR', chargeRef: 'pi_1' };
    expect(await stripe.refund(refund)).toEqual({ ref: 're_1' });
    expect(calls[0]?.headers['Idempotency-Key']).toBe(`refund:${id}`);
    expect(calls[0]?.body).toContain('payment_intent=pi_1&amount=500');
    await expect(stripe.refund(refund)).rejects.toThrow('stripe answered 402 (card_declined).');
    await expect(stripe.refund({ ...refund, chargeRef: null })).rejects.toThrow('no charge');
    expect(calls).toHaveLength(2);
  });
});

describe('Razorpay', () => {
  const signed = (event: object, secret = 'razor-secret') => {
    const body = JSON.stringify(event);
    const headers = { 'x-razorpay-signature': hmac(secret, body), 'x-razorpay-event-id': 'ev_1' };
    return [body, new Headers(headers)] as const;
  };
  const paid = {
    event: 'payment_link.paid',
    payload: {
      payment_link: {
        entity: { reference_id: id, amount_paid: 118_000, currency: 'INR', notes: null },
      },
      payment: { entity: { id: 'pay_1', notes: [] } },
    },
  };
  const provider = createRazorpay(razorpayKeys, BASE);

  it('opens a payment link', async () => {
    const { calls, fetcher } = answers([200, { id: 'plink_1', short_url: 'https://rzp.io/i/1' }]);
    const razorpay = createRazorpay(razorpayKeys, BASE, fetcher);
    expect(await razorpay.createCheckout(payment)).toEqual({
      ref: 'plink_1',
      url: 'https://rzp.io/i/1',
    });
    expect(calls[0]?.headers.Authorization).toBe(
      `Basic ${Buffer.from('key-id:key-secret').toString('base64')}`,
    );
    expect(JSON.parse(calls[0]?.body ?? '')).toMatchObject({
      amount: 118_000,
      currency: 'INR',
      reference_id: id,
      expire_by: END,
      callback_url: `${BASE}/plan`,
      notify: { sms: false, email: false },
    });
  });

  it('finds the link again if the first answer was lost', async () => {
    const refused: [number, unknown] = [400, { error: { code: 'BAD_REQUEST_ERROR' } }];
    const other = { id: 'plink_0', short_url: 'https://rzp.io/i/0', reference_id: 'other' };
    const own = { id: 'plink_1', short_url: 'https://rzp.io/i/1', reference_id: id };
    const found = answers(refused, [200, { payment_links: [other, own] }]);
    const open = (fetcher: Fetch) =>
      createRazorpay(razorpayKeys, BASE, fetcher).createCheckout(payment);
    expect(await open(found.fetcher)).toEqual({ ref: 'plink_1', url: 'https://rzp.io/i/1' });
    // A link of a different payment is never the answer.
    const missing = answers(refused, [200, { payment_links: [other] }]);
    await expect(open(missing.fetcher)).rejects.toThrow('BAD_REQUEST_ERROR');
  });

  it('reads a paid link and a lost dispute', () => {
    expect(provider.readEvent(...signed(paid))).toEqual({
      id: 'ev_1',
      type: 'paid',
      paymentId: id,
      chargeRef: 'pay_1',
      amount: 118_000,
      currency: 'INR',
    });
    const entity = { payment_id: 'pay_1', amount: 1, amount_deducted: 118_000, currency: 'INR' };
    const lost = { event: 'payment.dispute.lost', payload: { dispute: { entity } } };
    expect(provider.readEvent(...signed(lost))).toMatchObject({
      type: 'reversed',
      chargeRef: 'pay_1',
      amount: 118_000,
    });
    expect(provider.readEvent(...signed({ event: 'payment.failed', payload: {} }))).toBeNull();
  });

  it('refuses a false or changed message', () => {
    const refuses = (body: string, headers: Headers) =>
      expect(() => provider.readEvent(body, headers)).toThrow(ForbiddenError);
    refuses(...signed(paid, 'other'));
    const [body, headers] = signed(paid);
    refuses(body.replace('118000', '118001'), headers);
    refuses(body, new Headers());
  });

  it('refunds the charge', async () => {
    const { calls, fetcher } = answers([200, { id: 'rfnd_1' }]);
    const razorpay = createRazorpay(razorpayKeys, BASE, fetcher);
    const refund = { id, amount: 500, currency: 'INR', chargeRef: 'pay_1' };
    expect(await razorpay.refund(refund)).toEqual({ ref: 'rfnd_1' });
    expect(calls[0]?.url).toBe('https://api.razorpay.com/v1/payments/pay_1/refund');
    expect(calls[0]?.headers['X-Refund-Idempotency']).toBe(id);
  });
});

it('selects the provider of the country (rule 24.1)', () => {
  const providers = createProviders(
    {
      standard: 'stripe',
      countries: { IN: 'razorpay' },
      stripe: stripeKeys,
      razorpay: razorpayKeys,
    },
    BASE,
  );
  expect(providers.forCountry('IN').name).toBe('razorpay');
  expect(providers.forCountry('GB').name).toBe('stripe');
  expect(providers.all.map(({ name }) => name)).toEqual(['stripe', 'razorpay']);
  expect(() => createProviders({ standard: 'stripe', countries: {} }, BASE)).toThrow('no keys');
});
