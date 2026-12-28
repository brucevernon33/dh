import { z } from 'zod';
import { ForbiddenError } from '../errors.ts';
import type { PaymentProvider } from './provider.ts';
import { callProvider, checkoutEnd, type Fetch, isSigned } from './provider-http.ts';

/*
 * Stripe with a hosted Checkout Session. https://docs.stripe.com/api
 * The endpoint of the webhook needs these events:
 * checkout.session.completed, checkout.session.async_payment_succeeded,
 * checkout.session.async_payment_failed and charge.dispute.funds_withdrawn.
 */

const API = 'https://api.stripe.com/v1';
/** The version of the documentation that we used. A new version can change the fields. */
const VERSION = '2026-12-16.endive';
/** An old message is possibly a copy that a different person sends again. */
const TOLERANCE_SECONDS = 300;

const reference = z.object({ id: z.string().min(1) });
const session = reference.extend({ url: z.url({ protocol: /^https$/ }) });
const upper = z.string().transform((text) => text.toUpperCase());
const sessionEvent = z.object({
  payment_status: z.string(),
  payment_intent: z.string().nullable(),
  amount_total: z.int(),
  currency: upper,
  metadata: z.object({ paymentId: z.uuid() }),
});
const dispute = z.object({ payment_intent: z.string(), amount: z.int(), currency: upper });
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
    callProvider('stripe', fetcher, `${API}${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secretKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Idempotency-Key': key,
        'Stripe-Version': VERSION,
      },
      body: new URLSearchParams(fields).toString(),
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
  };
}
