import { z } from 'zod';
import { basicAuth, callProvider, type Fetch, ProviderError } from './provider-http.ts';
import type { RazorpaySettings } from './razorpay.ts';
import { STRIPE_API, STRIPE_EVENTS, STRIPE_VERSION, type StripeSettings } from './stripe.ts';

/** The result of one check before the start. The text contains no key. */
export type KeyCheck = { name: string; state: 'ok' | 'warning' | 'error'; text: string };

const endpoints = z.object({
  data: z.array(
    z.object({ url: z.string(), status: z.string(), enabled_events: z.array(z.string()) }),
  ),
});
const webhookAddress = (baseUrl: string, provider: string) =>
  new URL(`/api/v1/webhooks/payments/${provider}`, baseUrl).href;
/** Only our own text is safe. The text of a different error can contain a part of the request. */
const reason = (error: unknown) =>
  error instanceof ProviderError
    ? error.message
    : `No correct answer (${error instanceof Error ? error.name : 'unknown'}).`;

const keyResult = (name: string, key: string): KeyCheck =>
  /_live_/.test(key)
    ? { name, state: 'ok', text: 'The live key operates.' }
    : { name, state: 'warning', text: 'The test key operates. It moves no true money.' };

/** Reads the balance and the webhooks. It changes nothing in the account. */
export async function checkStripeKeys(
  { secretKey }: StripeSettings,
  baseUrl: string,
  fetcher: Fetch = fetch,
): Promise<KeyCheck[]> {
  const get = (path: string) =>
    callProvider('stripe', fetcher, `${STRIPE_API}${path}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${secretKey}`, 'Stripe-Version': STRIPE_VERSION },
    });
  try {
    await get('/balance');
  } catch (error) {
    return [{ name: 'Stripe key', state: 'error', text: reason(error) }];
  }
  const name = 'Stripe webhook';
  const address = webhookAddress(baseUrl, 'stripe');
  const examine = async (): Promise<KeyCheck> => {
    const { data } = endpoints.parse(await get('/webhook_endpoints?limit=100'));
    const found = data.find(({ url, status }) => url === address && status === 'enabled');
    if (!found) return { name, state: 'error', text: `Add an active webhook for ${address}` };
    const events = found.enabled_events;
    const missing = events.includes('*') ? [] : STRIPE_EVENTS.filter((id) => !events.includes(id));
    return missing.length > 0
      ? { name, state: 'error', text: `Add these events: ${missing.join(', ')}.` }
      : { name, state: 'ok', text: 'The address and the events are correct.' };
  };
  const webhook = await examine().catch(
    (error): KeyCheck => ({
      name,
      state: 'warning',
      text: `${reason(error)} Examine the webhook in the dashboard: ${address}`,
    }),
  );
  return [keyResult('Stripe key', secretKey), webhook];
}

/** Reads one payment. The API of Razorpay does not show the webhooks of a usual account. */
export async function checkRazorpayKeys(
  { keyId, keySecret }: RazorpaySettings,
  baseUrl: string,
  fetcher: Fetch = fetch,
): Promise<KeyCheck[]> {
  try {
    await callProvider('razorpay', fetcher, 'https://api.razorpay.com/v1/payments?count=1', {
      method: 'GET',
      headers: { Authorization: basicAuth(keyId, keySecret) },
    });
  } catch (error) {
    return [{ name: 'Razorpay key', state: 'error', text: reason(error) }];
  }
  return [
    keyResult('Razorpay key', keyId),
    {
      name: 'Razorpay webhook',
      state: 'warning',
      text: `Examine the webhook in the dashboard: ${webhookAddress(baseUrl, 'razorpay')}`,
    },
  ];
}
