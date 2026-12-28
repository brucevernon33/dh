import { contactData } from '@dh/db';
import { z } from 'zod';
import { ConflictError, ForbiddenError } from '../errors.ts';

/** A message of the provider about one payment. */
export type PaymentEvent = {
  id: string;
  type: 'paid' | 'failed' | 'reversed';
  paymentId: string;
  amount: number;
  currency: string;
};
type Money = { amount: number; currency: string };

/**
 * A payment provider. The id of the row is the idempotency key of each call.
 * Thus, a second call with the same id must not move money again.
 */
export type PaymentProvider = {
  name: string;
  createCheckout(payment: Money & { id: string; expiresAt: Date }): Promise<{
    ref: string;
    url: string;
  }>;
  /** Examines the signature. Throws a `ForbiddenError` if it is not correct. */
  readEvent(body: string, headers: Headers): PaymentEvent;
  refund(refund: Money & { id: string; paymentRef: string | null }): Promise<{ ref: string }>;
  payOut(payout: Money & { id: string; userId: string }): Promise<{ ref: string }>;
};

const SIGNATURE_HEADER = 'x-test-signature';
const sign = (body: string) => contactData.hash(`test-payment-event:${body}`);
const testEvent = z.strictObject({
  id: z.string().min(1).max(200),
  type: z.enum(['paid', 'failed', 'reversed']),
  paymentId: z.uuid(),
  amount: z.int().positive(),
  currency: z.string().length(3),
});

/** Makes a message as the test provider sends it. */
export function signTestEvent(event: PaymentEvent): { body: string; headers: Headers } {
  const body = JSON.stringify(event);
  return { body, headers: new Headers({ [SIGNATURE_HEADER]: sign(body) }) };
}

/** Moves no money. The API and the worker refuse it in production. */
export function createTestProvider(baseUrl: string): PaymentProvider {
  return {
    name: 'test',
    createCheckout: async ({ id }) => ({
      ref: `test_${id}`,
      url: new URL(`/checkout/test/${id}`, baseUrl).href,
    }),
    readEvent(body, headers) {
      if (headers.get(SIGNATURE_HEADER) !== sign(body)) {
        throw new ForbiddenError('The signature is not correct.');
      }
      return testEvent.parse(JSON.parse(body));
    },
    refund: async ({ id }) => ({ ref: `test_${id}` }),
    payOut: async ({ id }) => ({ ref: `test_${id}` }),
  };
}

/** For an environment without a provider account. A person sees that a payment is not possible. */
export function createNoProvider(): PaymentProvider {
  const refuse = () => {
    throw new ConflictError('Payments are not available yet.');
  };
  return {
    name: 'none',
    createCheckout: async () => refuse(),
    readEvent: refuse,
    refund: async () => refuse(),
    payOut: async () => refuse(),
  };
}
