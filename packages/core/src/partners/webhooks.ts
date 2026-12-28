import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { type Db, schema, withContext } from '@dh/db';
import { and, asc, eq, gte, inArray, lt, lte, sql } from 'drizzle-orm';
import { isPrivateHost, isPublicAddress } from '../addresses.ts';
import { ValidationError } from '../errors.ts';
import type { OutboxEvent } from '../outbox/index.ts';
import type { ReferralStatus } from '../referrals/shared.ts';
import { uuidv7 } from '../uuid.ts';

const { partners, referrals, webhookDeliveries, webhooks } = schema;

const MINUTE = 60;
const HOUR = 60 * MINUTE;
/** The seconds before the next attempt. The eight attempts occur in 24 hours. */
const DELAYS = [MINUTE, 5 * MINUTE, 15 * MINUTE, HOUR, 3 * HOUR, 7 * HOUR, 12.5 * HOUR];
export const MAX_ATTEMPTS = DELAYS.length + 1;
const MILLISECONDS = 10_000;
/** The receiver refuses a message that is older than this. */
const TOLERANCE = 5 * MINUTE;
const SECRET_PREFIX = 'whsec_';

/** No value: the status of the referral can be one of two. Read it. */
const STATUS: Record<string, ReferralStatus | null> = {
  'referral.sent': 'sent',
  'referral.consented': 'consented',
  'referral.consent_removed': null,
  'referral.accepted': 'accepted',
  'referral.started': 'in_progress',
  'referral.succeeded': 'successful',
  'referral.rejected': 'rejected',
  'referral.expired': 'expired',
  'dispute.resolved': null,
};

export const makeSecret = () => `${SECRET_PREFIX}${randomBytes(32).toString('base64')}`;

/** The format of standardwebhooks.com. Thus, a partner can use an existing library. */
export function sign(secret: string, id: string, timestamp: number, body: string): string {
  const key = Buffer.from(secret.slice(SECRET_PREFIX.length), 'base64');
  return `v1,${createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest('base64')}`;
}

/** Examines a message as a receiver does. The documents for partners show these steps. */
export function verify(
  secret: string,
  headers: { get(name: string): string | null },
  body: string,
  now = Date.now(),
): boolean {
  const id = headers.get('webhook-id') ?? '';
  const timestamp = Number(headers.get('webhook-timestamp'));
  if (!Number.isInteger(timestamp) || Math.abs(now / 1000 - timestamp) > TOLERANCE) return false;
  const expected = Buffer.from(sign(secret, id, timestamp, body));
  const received = Buffer.from(headers.get('webhook-signature') ?? '');
  return expected.length === received.length && timingSafeEqual(expected, received);
}

export type AddressOptions = {
  /** Permits HTTP and this computer. Production must not use it. */
  allowLocal?: boolean;
};

/** Throws if the address cannot be a public HTTPS server. */
export function checkUrl(value: string, { allowLocal = false }: AddressOptions = {}): URL {
  const url = URL.parse(value);
  const isWeb = url?.protocol === 'https:' || (allowLocal && url?.protocol === 'http:');
  if (!url || !isWeb || url.username || url.password || url.hash || value.length > 500) {
    throw new ValidationError('The address must be a correct https address.');
  }
  if (!allowLocal && (isPrivateHost(url.hostname) || url.port !== '')) {
    throw new ValidationError('The address must have a public name and the standard port.');
  }
  return url;
}

class TooLargeError extends Error {}

type Resolve = (hostname: string) => Promise<{ address: string }[]>;
export type SendOptions = AddressOptions & {
  resolve?: Resolve;
  /** Only for tests: more certificates that the sender accepts. */
  ca?: string;
};

/** Sends one message, and does not read the answer. Returns `ok`, or a code of the problem. */
export const post = async (
  target: string,
  headers: Record<string, string>,
  body: string,
  options: SendOptions = {},
): Promise<string> => (await exchange(target, headers, body, options)).code;

/**
 * Sends one message and returns a short code: `ok`, or a code of the problem.
 * The code never contains the answer of the server. The answer has a maximum of `maxBytes`.
 */
export async function exchange(
  target: string,
  headers: Record<string, string>,
  body: string,
  options: SendOptions = {},
  maxBytes = 0,
): Promise<{ code: string; answer: string }> {
  const { code, content } = await fetchPublic(
    target,
    { method: 'POST', headers, body, maxBytes },
    options,
  );
  return { code, answer: content.toString('utf8') };
}

type PublicRequest = {
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body?: string;
  maxBytes: number;
};
type PublicAnswer = { code: string; content: Buffer; type?: string; location?: string };

/** Calls a public server. It never connects to the internal network, and follows no redirect. */
export async function fetchPublic(
  target: string,
  { method, headers, body, maxBytes }: PublicRequest,
  options: SendOptions = {},
): Promise<PublicAnswer> {
  const failure = (code: string): PublicAnswer => ({ code, content: Buffer.alloc(0) });
  const { allowLocal = false, ca } = options;
  const resolve: Resolve = options.resolve ?? ((hostname) => lookup(hostname, { all: true }));
  const signal = AbortSignal.timeout(MILLISECONDS);
  const stopped = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(new Error('timeout')), { once: true });
  });
  // The promise can fail after the end of the race.
  stopped.catch(() => {});
  try {
    const url = checkUrl(target, options);
    const hostname = url.hostname.replace(/^\[|\]$/g, '');
    const addresses = await Promise.race([resolve(hostname), stopped]);
    const [first] = addresses;
    if (!first) return failure('host_not_found');
    if (!allowLocal && !addresses.every(({ address }) => isPublicAddress(address))) {
      return failure('address_not_permitted');
    }
    const isSecure = url.protocol === 'https:';
    const { status, ...answer } = await new Promise<
      Omit<PublicAnswer, 'code'> & { status: number }
    >((done, reject) => {
      // Connect to the address that this function examined. A second DNS answer has no effect.
      const request = (isSecure ? httpsRequest : httpRequest)(
        {
          host: first.address,
          port: url.port || (isSecure ? 443 : 80),
          path: `${url.pathname}${url.search}`,
          method,
          headers: {
            ...headers,
            host: url.host,
            ...(body !== undefined && { 'content-length': Buffer.byteLength(body) }),
          },
          ...(isSecure && isIP(hostname) === 0 && { servername: hostname }),
          ...(ca && { ca }),
          agent: false,
          signal,
        },
        (response) => {
          // Node follows no redirect.
          const status = response.statusCode ?? 0;
          if (maxBytes === 0) {
            done({ status, content: Buffer.alloc(0) });
            response.destroy();
            return;
          }
          const chunks: Buffer[] = [];
          let size = 0;
          response.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > maxBytes) response.destroy(new TooLargeError());
            else chunks.push(chunk);
          });
          response.on('error', reject);
          response.on('end', () =>
            done({
              status,
              content: Buffer.concat(chunks),
              type: response.headers['content-type'] ?? '',
              location: response.headers.location ?? '',
            }),
          );
        },
      );
      request.on('error', reject);
      request.end(body);
    });
    return { code: status >= 200 && status < 300 ? 'ok' : `status_${status}`, ...answer };
  } catch (error) {
    if (signal.aborted) return failure('timeout');
    if (error instanceof TooLargeError) return failure('answer_too_large');
    if (error instanceof ValidationError) return failure('address_not_permitted');
    const code = String((error as NodeJS.ErrnoException).code ?? '');
    if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return failure('host_not_found');
    return failure(
      /CERT|SSL|TLS|SELF_SIGNED/.test(code) ? 'certificate_error' : 'connection_failed',
    );
  }
}

/** The first 48 bits of a UUIDv7 are the time. */
const timeOf = (id: string) => new Date(Number.parseInt(id.replace('-', '').slice(0, 12), 16));

/**
 * Adds one message for each webhook of the partner that sent the referral (rule 10.16).
 * The queue can give an event again. The unique index then prevents a second message.
 */
export function addDeliveries(
  db: Db,
  { id, topic, payload }: Pick<OutboxEvent, 'id' | 'topic' | 'payload'>,
): Promise<number> {
  const status = STATUS[topic];
  if (status === undefined) return Promise.resolve(0);
  return withContext(db, 'system', async (tx) => {
    const targets = await tx
      .select({ webhookId: webhooks.id, status: referrals.status })
      .from(referrals)
      .innerJoin(partners, eq(partners.id, referrals.partnerId))
      .innerJoin(webhooks, eq(webhooks.partnerId, partners.id))
      .where(
        and(
          eq(referrals.id, String(payload.referralId)),
          eq(partners.status, 'active'),
          eq(webhooks.status, 'active'),
        ),
      );
    if (targets.length === 0) return 0;
    const { rowCount } = await tx
      .insert(webhookDeliveries)
      .values(
        targets.map((target) => ({
          id: uuidv7(),
          webhookId: target.webhookId,
          eventId: id,
          referralId: String(payload.referralId),
          referralStatus: status ?? target.status,
          occurredAt: timeOf(id),
        })),
      )
      .onConflictDoNothing();
    return rowCount ?? 0;
  });
}

/** The body has only ids, a status and a time. It has no name, address or number. */
const bodyOf = (row: { referralId: string; referralStatus: ReferralStatus; occurredAt: Date }) =>
  JSON.stringify({
    type: 'referral.status_changed',
    timestamp: row.occurredAt.toISOString(),
    data: { referralId: row.referralId, status: row.referralStatus },
  });

/**
 * Sends the messages that are due. Returns how many messages it tried.
 *
 * The first transaction counts the attempt and sets the time of the next one. Thus, a second worker
 * cannot take the same message, and a message of a worker that stopped goes out later.
 */
export async function sendDue(db: Db, options: SendOptions = {}, limit = 10): Promise<number> {
  const due = await withContext(db, 'system', async (tx) => {
    const isDue = and(
      eq(webhookDeliveries.status, 'pending'),
      lte(webhookDeliveries.nextAttemptAt, sql`now()`),
    );
    // The worker stopped during the last attempt.
    await tx
      .update(webhookDeliveries)
      .set({ status: 'failed', result: 'no_answer' })
      .where(and(isDue, gte(webhookDeliveries.attempts, MAX_ATTEMPTS)));
    const rows = await tx
      .select({
        id: webhookDeliveries.id,
        eventId: webhookDeliveries.eventId,
        attempts: webhookDeliveries.attempts,
        referralId: webhookDeliveries.referralId,
        referralStatus: webhookDeliveries.referralStatus,
        occurredAt: webhookDeliveries.occurredAt,
        url: webhooks.url,
        secret: webhooks.secret,
        isActive: sql<boolean>`${webhooks.status} = 'active' and ${partners.status} = 'active'`,
      })
      .from(webhookDeliveries)
      .innerJoin(webhooks, eq(webhooks.id, webhookDeliveries.webhookId))
      .innerJoin(partners, eq(partners.id, webhooks.partnerId))
      .where(and(isDue, lt(webhookDeliveries.attempts, MAX_ATTEMPTS)))
      .orderBy(asc(webhookDeliveries.nextAttemptAt))
      .limit(limit)
      .for('update', { of: webhookDeliveries, skipLocked: true });
    const stopped = rows.filter((row) => !row.isActive).map(({ id }) => id);
    if (stopped.length > 0) {
      await tx
        .update(webhookDeliveries)
        .set({ status: 'failed', result: 'webhook_stopped' })
        .where(inArray(webhookDeliveries.id, stopped));
    }
    const active = rows.filter((row) => row.isActive);
    for (const { id, attempts } of active) {
      const seconds = DELAYS[attempts] ?? MINUTE;
      await tx
        .update(webhookDeliveries)
        .set({
          attempts: attempts + 1,
          nextAttemptAt: sql`now() + make_interval(secs => ${seconds})`,
        })
        .where(eq(webhookDeliveries.id, id));
    }
    return active;
  });

  await Promise.all(
    due.map(async (row) => {
      const body = bodyOf(row);
      const timestamp = Math.floor(Date.now() / 1000);
      const result = await post(
        row.url,
        {
          'content-type': 'application/json',
          'user-agent': 'referral-webhooks/1',
          'webhook-id': row.eventId,
          'webhook-timestamp': String(timestamp),
          'webhook-signature': sign(row.secret, row.eventId, timestamp, body),
        },
        body,
        options,
      );
      const attempts = row.attempts + 1;
      const failure = attempts >= MAX_ATTEMPTS ? ('failed' as const) : ('pending' as const);
      await withContext(db, 'system', (tx) =>
        tx
          .update(webhookDeliveries)
          .set({ status: result === 'ok' ? 'sent' : failure, result })
          // A later attempt has its own result.
          .where(
            and(
              eq(webhookDeliveries.id, row.id),
              eq(webhookDeliveries.attempts, attempts),
              eq(webhookDeliveries.status, 'pending'),
            ),
          ),
      );
    }),
  );
  return due.length;
}
