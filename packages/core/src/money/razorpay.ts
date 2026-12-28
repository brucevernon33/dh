import { z } from 'zod';
import { ForbiddenError } from '../errors.ts';
import type { PaymentProvider } from './provider.ts';
import {
  basicAuth,
  callProvider,
  checkoutEnd,
  type Fetch,
  isSigned,
  ProviderError,
} from './provider-http.ts';

/*
 * Razorpay with a payment link. https://razorpay.com/docs/api/payments/payment-links
 * The webhook needs these events: payment_link.paid and payment.dispute.lost.
 */

const API = 'https://api.razorpay.com/v1';

const reference = z.object({ id: z.string().min(1) });
const link = reference.extend({ short_url: z.url({ protocol: /^https$/ }) });
const links = z.object({ payment_links: z.array(link.extend({ reference_id: z.string() })) });
const entity = <Shape extends z.ZodType>(shape: Shape) => z.object({ entity: shape });
const message = z.object({ event: z.string(), payload: z.unknown() });
const paid = z.object({
  payment_link: entity(
    z.object({ reference_id: z.uuid(), amount_paid: z.int(), currency: z.string() }),
  ),
  payment: entity(reference.extend({ international: z.boolean().nullish() })),
});
const lost = z.object({
  dispute: entity(
    z.object({ payment_id: z.string(), amount_deducted: z.int(), currency: z.string() }),
  ),
});

export type RazorpaySettings = { keyId: string; keySecret: string; webhookSecret: string };

export function createRazorpay(
  { keyId, keySecret, webhookSecret }: RazorpaySettings,
  baseUrl: string,
  fetcher: Fetch = fetch,
): PaymentProvider {
  const headers = { Authorization: basicAuth(keyId, keySecret) };
  const post = (path: string, body: object, extra: Record<string, string> = {}) =>
    callProvider('razorpay', fetcher, `${API}${path}`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json', ...extra },
      body: JSON.stringify(body),
    });

  /** The answer of the first call is lost, or a second call came at the same time. */
  async function findLink(id: string) {
    const answer = await callProvider(
      'razorpay',
      fetcher,
      `${API}/payment_links?reference_id=${id}`,
      { method: 'GET', headers },
    );
    return links.parse(answer).payment_links.find((item) => item.reference_id === id);
  }

  return {
    name: 'razorpay',
    async createCheckout(payment) {
      const { id, amount, currency, title, returnPath } = payment;
      const input = {
        amount,
        currency,
        description: title,
        // Razorpay refuses a second link with the same reference.
        reference_id: id,
        expire_by: checkoutEnd(payment),
        callback_url: new URL(returnPath, baseUrl).href,
        callback_method: 'get',
        // The platform sends its own messages, and gives no contact data to the provider.
        notify: { sms: false, email: false },
        reminder_enable: false,
      };
      try {
        const { id: ref, short_url: url } = link.parse(await post('/payment_links', input));
        return { ref, url };
      } catch (error) {
        if (!(error instanceof ProviderError && error.status === 400)) throw error;
        const found = await findLink(id);
        if (!found) throw error;
        return { ref: found.id, url: found.short_url };
      }
    },
    readEvent(body, requestHeaders) {
      if (!isSigned(webhookSecret, body, requestHeaders.get('x-razorpay-signature') ?? '')) {
        throw new ForbiddenError('The signature is not correct.');
      }
      const { event, payload } = message.parse(JSON.parse(body));
      const id = z.string().min(1).max(200).parse(requestHeaders.get('x-razorpay-event-id'));
      if (event === 'payment_link.paid') {
        const { payment_link, payment } = paid.parse(payload);
        const { reference_id: paymentId, amount_paid: amount, currency } = payment_link.entity;
        const { id: chargeRef, international } = payment.entity;
        // Razorpay does not name the country of an international card.
        const country = international ? 'ZZ' : 'IN';
        return { id, type: 'paid', paymentId, chargeRef, amount, currency, country };
      }
      if (event === 'payment.dispute.lost') {
        const { payment_id, amount_deducted, currency } = lost.parse(payload).dispute.entity;
        return { id, type: 'reversed', chargeRef: payment_id, amount: amount_deducted, currency };
      }
      return null;
    },
    async refund({ id, amount, chargeRef }) {
      if (!chargeRef) throw new Error(`The refund ${id} has no charge.`);
      const { id: ref } = reference.parse(
        await post(
          `/payments/${encodeURIComponent(chargeRef)}/refund`,
          { amount, speed: 'normal', receipt: id },
          { 'X-Refund-Idempotency': id },
        ),
      );
      return { ref };
    },
  };
}
