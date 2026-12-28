import {
  createNoProvider,
  createTestProvider,
  type PaymentProvider,
  type PaymentProviders,
} from './provider.ts';
import type { Fetch } from './provider-http.ts';
import { createRazorpay, type RazorpaySettings } from './razorpay.ts';
import { createStripe, type StripeSettings } from './stripe.ts';

type Name = 'none' | 'test' | 'stripe' | 'razorpay';
export type PaymentSettings = {
  /** The provider of each country that is not in `countries`. */
  standard: Name;
  countries: Readonly<Record<string, Name>>;
  stripe?: StripeSettings | undefined;
  razorpay?: RazorpaySettings | undefined;
};

/** Makes only the providers that a country uses (rule 24.1). */
export function createProviders(
  { standard, countries, stripe, razorpay }: PaymentSettings,
  baseUrl: string,
  fetcher?: Fetch,
): PaymentProviders {
  const make = (name: Name): PaymentProvider => {
    if (name === 'test') return createTestProvider(baseUrl);
    if (name === 'stripe' && stripe) return createStripe(stripe, baseUrl, fetcher);
    if (name === 'razorpay' && razorpay) return createRazorpay(razorpay, baseUrl, fetcher);
    if (name !== 'none') throw new Error(`The provider ${name} has no keys.`);
    return createNoProvider();
  };
  const names = [...new Set([standard, ...Object.values(countries)])];
  const made = new Map(names.map((name) => [name, make(name)]));
  return {
    all: [...made.values()],
    forCountry: (code) =>
      made.get((Object.hasOwn(countries, code) && countries[code]) || standard) as PaymentProvider,
  };
}
