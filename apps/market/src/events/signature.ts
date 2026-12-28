import { createHmac, timingSafeEqual } from 'node:crypto';

/** The receiver refuses a message that is older than this. */
const TOLERANCE_SECONDS = 300;

/** Examines the signature of the worker. The format is that of standardwebhooks.com. */
export function isSigned(
  secret: string,
  header: (name: string) => string | undefined,
  body: Buffer,
  now = Date.now(),
): boolean {
  const timestamp = Number(header('webhook-timestamp'));
  if (!Number.isInteger(timestamp) || Math.abs(now / 1000 - timestamp) > TOLERANCE_SECONDS) {
    return false;
  }
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  const digest = createHmac('sha256', key)
    .update(`${header('webhook-id')}.${timestamp}.`)
    .update(body)
    .digest('base64');
  const expected = Buffer.from(`v1,${digest}`);
  const received = Buffer.from(header('webhook-signature') ?? '');
  return expected.length === received.length && timingSafeEqual(expected, received);
}
