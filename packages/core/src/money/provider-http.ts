import { createHmac, timingSafeEqual } from 'node:crypto';

/** The worker holds a row lock during a call, and the database stops an idle transaction. */
const TIMEOUT = 10_000;

/** An answer that is not a success. It contains no text of the provider, except its code. */
export class ProviderError extends Error {
  override readonly name = 'ProviderError';
  readonly status: number;
  readonly reason: string;
  constructor(provider: string, status: number, reason: string) {
    super(`${provider} answered ${status} (${reason}).`);
    this.status = status;
    this.reason = reason;
  }
}

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** Sends one request and gives the JSON of the answer. */
export async function callProvider(
  provider: string,
  fetcher: Fetch,
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string },
): Promise<unknown> {
  const response = await fetcher(url, {
    ...init,
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT),
  });
  const json = (await response.json().catch(() => null)) as {
    error?: { code?: unknown; type?: unknown };
  } | null;
  if (response.ok) return json;
  const reason = json?.error?.code ?? json?.error?.type;
  const isSafe = typeof reason === 'string' && /^\w{1,60}$/.test(reason);
  throw new ProviderError(provider, response.status, isSafe ? reason : 'no code');
}

export const basicAuth = (user: string, password: string) =>
  `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;

/** Compares a signature (HMAC-SHA256, hexadecimal) in constant time. */
export function isSigned(secret: string, text: string, signature: string): boolean {
  const expected = createHmac('sha256', secret).update(text).digest();
  const given = Buffer.from(signature, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

const MINUTE = 60_000;
/**
 * The end of a checkout in seconds. Stripe needs 30 minutes and Razorpay 15 minutes from now. A
 * late payment is safe, because the core uses it or gives it back. The same payment always gets
 * the same value, because a second call must have the same content.
 */
export const checkoutEnd = ({ createdAt, expiresAt }: { createdAt: Date; expiresAt: Date }) =>
  Math.ceil(Math.max(expiresAt.getTime(), createdAt.getTime() + 60 * MINUTE) / 1000);
