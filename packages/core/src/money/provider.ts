import { contactData } from '@dh/db';
import { z } from 'zod';
import { ConflictError, ForbiddenError } from '../errors.ts';

/** A message of the provider about one payment. */
export type PaymentEvent = {
  id: string;
  type: 'paid' | 'failed' | 'reversed';
  /** A reversal of a true provider has only the charge. */
  paymentId?: string | undefined;
  chargeRef?: string | undefined;
  amount: number;
  currency: string;
  /** The country of the payment method. `ZZ`: a different country that the provider does not name. */
  country?: string | undefined;
};
type Money = { amount: number; currency: string };
export type CheckoutInput = Money & {
  id: string;
  createdAt: Date;
  expiresAt: Date;
  /** The text on the payment page. */
  title: string;
  /** The page of the application after the payment. */
  returnPath: string;
  /** The person permits later charges with the same payment method. */
  savesMethod: boolean;
};

/**
 * A payment provider. The id of the row is the idempotency key of each call.
 * Thus, a second call with the same id must not move money again.
 */
export type PaymentProvider = {
  name: string;
  createCheckout(payment: CheckoutInput): Promise<{ ref: string; url: string }>;
  /**
   * Examines the signature. Throws a `ForbiddenError` if it is not correct.
   * Gives `null` for a message that has no effect.
   */
  readEvent(body: string, headers: Headers): PaymentEvent | null;
  refund(refund: Money & { id: string; chargeRef: string | null }): Promise<{ ref: string }>;
  /** A provider without this function cannot pay a person yet. */
  payOut?(
    payout: Money & { id: string; userId: string; accountRef: string | null },
  ): Promise<{ ref: string }>;
  /** Without this part, `payOut` needs no account. */
  accounts?: {
    isPossible(countryCode: string): boolean;
    create(person: { userId: string; countryCode: string }): Promise<{ ref: string }>;
    /** The page of the provider where the person gives the bank data. */
    open(ref: string, returnPath: string): Promise<{ url: string }>;
    isReady(ref: string): Promise<boolean>;
  };
  /** Charges a person who is not present, with the payment method of an earlier charge. */
  renewals?: {
    isPossible(countryCode: string): boolean;
    /** `waiting`: a message of the provider gives the result later. */
    charge(
      payment: Money & { id: string; chargeRef: string },
    ): Promise<{ status: 'paid'; chargeRef: string } | { status: 'failed' | 'waiting' }>;
  };
};

/** Each country can have its own provider (rule 24.1). */
export type PaymentProviders = {
  all: readonly PaymentProvider[];
  forCountry(countryCode: string): PaymentProvider;
};
/** One provider is also a set, for all countries. */
export const asProviders = (value: PaymentProvider | PaymentProviders): PaymentProviders =>
  'all' in value ? value : { all: [value], forCountry: () => value };

const SIGNATURE_HEADER = 'x-test-signature';
const sign = (body: string) => contactData.hash(`test-payment-event:${body}`);
const testEvent = z.strictObject({
  id: z.string().min(1).max(200),
  type: z.enum(['paid', 'failed', 'reversed']),
  paymentId: z.uuid(),
  chargeRef: z.string().max(200).optional(),
  amount: z.int().positive(),
  currency: z.string().length(3),
  country: z.string().length(2).optional(),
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
    renewals: {
      isPossible: () => true,
      charge: async ({ id }) => ({ status: 'paid', chargeRef: `test_${id}` }),
    },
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
  };
}
