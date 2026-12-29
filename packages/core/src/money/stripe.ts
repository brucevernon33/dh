import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ForbiddenError } from '../errors.ts';
import type { PaymentProvider } from './provider.ts';
import { callProvider, checkoutEnd, type Fetch, isSigned, ProviderError } from './provider-http.ts';

/*
 * Stripe with a hosted Checkout Session. https://docs.stripe.com/api
 */

/** The endpoint of the webhook needs these events. */
export const STRIPE_EVENTS = [
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
  'checkout.session.async_payment_failed',
  'charge.dispute.funds_withdrawn',
  'payment_intent.succeeded',
  'payment_intent.payment_failed',
] as const;

export const STRIPE_API = 'https://api.stripe.com/v1';
/** The version of the documentation that we used. A new version can change the fields. */
export const STRIPE_VERSION = '2026-12-16.endive';
/** An old message is possibly a copy that a different person sends again. */
const TOLERANCE_SECONDS = 300;

const reference = z.object({ id: z.string().min(1) });
const link = z.object({ url: z.url({ protocol: /^https$/ }) });
const session = reference.extend({ url: z.url({ protocol: /^https$/ }) });
const upper = z.string().transform((text) => text.toUpperCase());
const sessionEvent = z.object({
  payment_status: z.string(),
  payment_intent: z.string().nullable(),
  amount_total: z.int(),
  currency: upper,
  customer_details: z
    .object({ address: z.object({ country: z.string().length(2).nullish() }).nullish() })
    .nullish(),
  metadata: z.object({ paymentId: z.uuid() }),
});
const dispute = z.object({ payment_intent: z.string(), amount: z.int(), currency: upper });
const intent = reference.extend({ status: z.string() });
const savedMethod = z.object({ customer: z.string(), payment_method: z.string() });
/** Only an automatic renewal has the value `renewal`. A checkout has its own messages. */
const renewalEvent = reference.extend({
  amount: z.int(),
  currency: upper,
  metadata: z.object({ paymentId: z.uuid(), renewal: z.literal('1') }),
});
const account = z.object({
  payouts_enabled: z.boolean(),
  capabilities: z.object({ transfers: z.string().optional() }).optional(),
});
/**
 * India needs a mandate of the bank for a later charge, and the documentation of Stripe does not
 * list India for transfers to persons.
 */
const isPossible = (countryCode: string) => countryCode !== 'IN';
const message = z.object({
  id: z.string().min(1).max(200),
  type: z.string(),
  data: z.object({ object: z.unknown() }),
});

export type StripeSettings = { secretKey: string; webhookSecret: string };

export function createStripe(
  { secretKey, webhookSecret }: StripeSettings,
  baseUrl: string,
  fetcher: Fetch = fetch,
): PaymentProvider {
  const post = (path: string, key: string, fields: Record<string, string>) =>
    callProvider('stripe', fetcher, `${STRIPE_API}${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secretKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Idempotency-Key': key,
        'Stripe-Version': STRIPE_VERSION,
      },
      body: new URLSearchParams(fields).toString(),
    });

  const get = (path: string) =>
    callProvider('stripe', fetcher, `${STRIPE_API}${path}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${secretKey}`, 'Stripe-Version': STRIPE_VERSION },
    });

  function examine(body: string, header: string): void {
    const parts = header.split(',').map((part) => part.trim().split('=', 2) as [string, string]);
    const time = parts.find(([name]) => name === 't')?.[1] ?? '';
    const isNew = Math.abs(Date.now() / 1000 - Number(time)) <= TOLERANCE_SECONDS;
    // During a change of the secret, there is one signature for each secret.
    const isCorrect = parts.some(
      ([name, value]) => name === 'v1' && isSigned(webhookSecret, `${time}.${body}`, value ?? ''),
    );
    if (time === '' || !isNew || !isCorrect) {
      throw new ForbiddenError('The signature is not correct.');
    }
  }

  return {
    name: 'stripe',
    async createCheckout(payment) {
      const { id, amount, currency, title, returnPath } = payment;
      const back = new URL(returnPath, baseUrl).href;
      const { id: ref, url } = session.parse(
        await post('/checkout/sessions', `checkout:${id}`, {
          mode: 'payment',
          'line_items[0][quantity]': '1',
          'line_items[0][price_data][currency]': currency.toLowerCase(),
          'line_items[0][price_data][unit_amount]': String(amount),
          'line_items[0][price_data][product_data][name]': title,
          client_reference_id: id,
          'metadata[paymentId]': id,
          'payment_intent_data[metadata][paymentId]': id,
          'payment_intent_data[transfer_group]': id,
          expires_at: String(checkoutEnd(payment)),
          ...(payment.savesMethod && {
            customer_creation: 'always',
            'payment_intent_data[setup_future_usage]': 'off_session',
          }),
          success_url: back,
          cancel_url: back,
        }),
      );
      return { ref, url };
    },
    readEvent(body, headers) {
      examine(body, headers.get('stripe-signature') ?? '');
      const { id, type, data } = message.parse(JSON.parse(body));
      if (type === 'charge.dispute.funds_withdrawn') {
        const { payment_intent: chargeRef, amount, currency } = dispute.parse(data.object);
        return { id, type: 'reversed', chargeRef, amount, currency };
      }
      if (type === 'payment_intent.succeeded' || type === 'payment_intent.payment_failed') {
        const renewal = renewalEvent.safeParse(data.object);
        if (!renewal.success) return null;
        const { id: chargeRef, amount, currency, metadata } = renewal.data;
        return {
          id,
          type: type === 'payment_intent.succeeded' ? 'paid' : 'failed',
          paymentId: metadata.paymentId,
          chargeRef,
          amount,
          currency,
        };
      }
      const isFailure = type === 'checkout.session.async_payment_failed';
      if (
        !isFailure &&
        type !== 'checkout.session.completed' &&
        type !== 'checkout.session.async_payment_succeeded'
      ) {
        return null;
      }
      const found = sessionEvent.parse(data.object);
      // A slow payment method completes the page first. A second message tells the result.
      if (!isFailure && found.payment_status !== 'paid') return null;
      return {
        id,
        type: isFailure ? 'failed' : 'paid',
        paymentId: found.metadata.paymentId,
        chargeRef: found.payment_intent ?? undefined,
        amount: found.amount_total,
        currency: found.currency,
        country: found.customer_details?.address?.country ?? undefined,
      };
    },
    async refund({ id, amount, chargeRef }) {
      if (!chargeRef) throw new Error(`The refund ${id} has no charge.`);
      const { id: ref } = reference.parse(
        await post('/refunds', `refund:${id}`, {
          payment_intent: chargeRef,
          amount: String(amount),
          'metadata[refundId]': id,
        }),
      );
      return { ref };
    },
    async payOut({ id, amount, currency, accountRef }) {
      if (!accountRef) throw new Error(`The payout ${id} has no account.`);
      const { id: ref } = reference.parse(
        await post('/transfers', `payout:${id}`, {
          amount: String(amount),
          currency: currency.toLowerCase(),
          destination: accountRef,
          'metadata[payoutId]': id,
        }),
      );
      return { ref };
    },
    accounts: {
      isPossible,
      async create({ userId, countryCode }) {
        const { id: ref } = reference.parse(
          await post('/accounts', `account:${userId}`, {
            country: countryCode,
            'controller[stripe_dashboard][type]': 'express',
            'controller[fees][payer]': 'application',
            'controller[losses][payments]': 'application',
            'capabilities[transfers][requested]': 'true',
            'metadata[userId]': userId,
          }),
        );
        return { ref };
      },
      async open(ref, returnPath) {
        const back = new URL(returnPath, baseUrl).href;
        // A link operates one time and only for some minutes. Thus, each call makes a new one.
        const answer = await post('/account_links', `link:${randomUUID()}`, {
          account: ref,
          type: 'account_onboarding',
          return_url: back,
          refresh_url: back,
        });
        return { url: link.parse(answer).url };
      },
      async isReady(ref) {
        const found = account.parse(await get(`/accounts/${encodeURIComponent(ref)}`));
        return found.payouts_enabled && found.capabilities?.transfers === 'active';
      },
    },
    renewals: {
      isPossible,
      async charge({ id, amount, currency, chargeRef }) {
        const saved = savedMethod.parse(
          await get(`/payment_intents/${encodeURIComponent(chargeRef)}`),
        );
        try {
          const { id: ref, status } = intent.parse(
            await post('/payment_intents', `renewal:${id}`, {
              amount: String(amount),
              currency: currency.toLowerCase(),
              customer: saved.customer,
              payment_method: saved.payment_method,
              off_session: 'true',
              confirm: 'true',
              'metadata[paymentId]': id,
              'metadata[renewal]': '1',
            }),
          );
          if (status === 'succeeded') return { status: 'paid', chargeRef: ref };
          return { status: status === 'processing' ? 'waiting' : 'failed' };
        } catch (error) {
          // The bank refused the payment, or the person must be present.
          const isRefusal =
            error instanceof ProviderError &&
            (error.status === 402 || error.reason === 'authentication_required');
          if (isRefusal) return { status: 'failed' };
          throw error;
        }
      },
    },
  };
}
