import { randomBytes } from 'node:crypto';
import { type ActorIdentity, type Db, schema, type Tx, withActor } from '@dh/db';
import { and, desc, eq, lt, ne, sql } from 'drizzle-orm';
import { record } from '../audit/index.ts';
import { ConflictError, NotFoundError, UnauthenticatedError, ValidationError } from '../errors.ts';
import type { RequestMeta } from '../meta.ts';
import { decodeCursor, type PageInput, pageLimit, toPage } from '../page.ts';
import { publicText } from '../text.ts';
import { isUuid, uuidv7 } from '../uuid.ts';
import { PARTNER_SCOPES, type PartnerScope } from './scopes.ts';
import { hashClientSecret } from './secrets.ts';
import { type AddressOptions, checkUrl, makeSecret } from './webhooks.ts';

export {
  approveShare,
  cancelShare,
  type DecideInput,
  decideClient,
  decidePartner,
  listForAdmin,
  proposeShare,
} from './admin.ts';
export { removeOld } from './calls.ts';
export {
  type Call,
  callOperation,
  findOperation,
  MissingScopeError,
  OPERATIONS,
  type Operation,
  type OperationOptions,
} from './operations.ts';
export { PARTNER_SCOPES, type PartnerScope } from './scopes.ts';
export {
  addDeliveries,
  MAX_ATTEMPTS,
  type SendOptions,
  sendDue,
  sign as signWebhook,
  verify as verifyWebhook,
} from './webhooks.ts';

const {
  partnerCalls,
  partnerClients,
  partnerShares,
  partners,
  users,
  webhookDeliveries,
  webhooks,
} = schema;

const MAX_PARTNERS = 5;
const MAX_CLIENTS = 10;
const MAX_WEBHOOKS = 5;
const MAX_REDIRECTS = 5;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

const byOwner = (tx: Tx, userId: string) =>
  tx
    .select({
      id: partners.id,
      name: partners.name,
      website: partners.website,
      countryCode: partners.countryCode,
      mode: partners.mode,
      status: partners.status,
      decision: partners.decision,
      createdAt: partners.createdAt,
    })
    .from(partners)
    .where(eq(partners.ownerId, userId))
    .orderBy(desc(partners.id));

/** Reads a partner of the actor. An administrator who is not the owner uses `listForAdmin`. */
async function readOwn(tx: Tx, userId: string, partnerId: string) {
  const [partner] = isUuid(partnerId)
    ? await tx
        .select()
        .from(partners)
        .where(and(eq(partners.id, partnerId), eq(partners.ownerId, userId)))
    : [];
  if (!partner) throw new NotFoundError();
  return partner;
}
async function readActive(tx: Tx, userId: string, partnerId: string) {
  const partner = await readOwn(tx, userId, partnerId);
  if (partner.status !== 'active') throw new ConflictError('This partner is not active.');
  return partner;
}
type Partner = Pick<typeof partners.$inferSelect, 'id' | 'countryCode'>;
type OwnerAction =
  | 'partner.client_requested'
  | 'partner.client_stopped'
  | 'partner.webhook_added'
  | 'partner.webhook_stopped'
  | 'partner.test_user_added';
const save = (tx: Tx, userId: string, action: OwnerAction, partner: Partner, meta: RequestMeta) =>
  record<OwnerAction>(tx, {
    actorUserId: userId,
    action,
    targetType: 'partner',
    targetId: partner.id,
    countryCode: partner.countryCode,
    requestId: meta.requestId,
  });

/** The partners of the actor, without the secrets. */
export const listOwn = (db: Db, identity: ActorIdentity) =>
  withActor(db, identity, (tx) => byOwner(tx, identity.userId));

export const get = (db: Db, identity: ActorIdentity, partnerId: string) =>
  withActor(db, identity, async (tx) => {
    const { id, name, website, countryCode, mode, status, decision, createdAt } = await readOwn(
      tx,
      identity.userId,
      partnerId,
    );
    const clients = await tx
      .select({
        id: partnerClients.id,
        clientId: partnerClients.clientId,
        name: partnerClients.name,
        redirectUris: partnerClients.redirectUris,
        scopes: partnerClients.scopes,
        hasSecret: partnerClients.hasSecret,
        status: partnerClients.status,
        createdAt: partnerClients.createdAt,
      })
      .from(partnerClients)
      .where(eq(partnerClients.partnerId, id))
      .orderBy(desc(partnerClients.id));
    const hooks = await tx
      .select({
        id: webhooks.id,
        url: webhooks.url,
        status: webhooks.status,
        createdAt: webhooks.createdAt,
      })
      .from(webhooks)
      .where(eq(webhooks.partnerId, id))
      .orderBy(desc(webhooks.id));
    const [share] = await tx
      .select({ shareBps: partnerShares.shareBps })
      .from(partnerShares)
      .where(and(eq(partnerShares.partnerId, id), eq(partnerShares.status, 'approved')))
      .orderBy(desc(partnerShares.approvedAt), desc(partnerShares.id))
      .limit(1);
    const earnings = await tx.execute<{ currency: string; pending: string; earned: string }>(
      sql`select currency, pending, earned from app.partner_earnings(${id}::uuid)`,
    );
    return {
      id,
      name,
      website,
      countryCode,
      mode,
      status,
      decision,
      createdAt,
      clients,
      webhooks: hooks,
      shareBps: share?.shareBps ?? 0,
      earnings: earnings.rows.map((row) => ({
        currency: row.currency,
        pending: Number(row.pending),
        earned: Number(row.earned),
      })),
    };
  });
export type PartnerDetails = Awaited<ReturnType<typeof get>>;

/** A person asks for partner access. An administrator must approve it (rule 10.7). */
export async function request(
  db: Db,
  identity: ActorIdentity,
  input: { name: string; website: string; mode: 'live' | 'test' },
  meta: RequestMeta,
): Promise<{ id: string }> {
  const name = publicText('name', input.name, { min: 2, max: 100 });
  const website = checkUrl(input.website).href;
  return withActor(db, identity, async (tx) => {
    const { userId } = identity;
    const [user] = await tx
      .select({ countryCode: users.countryCode, testPartnerId: users.testPartnerId })
      .from(users)
      .where(eq(users.id, userId));
    if (!user) throw new UnauthenticatedError();
    if (user.testPartnerId !== null) {
      throw new ConflictError('A test user cannot ask for partner access.');
    }
    const open = and(eq(partners.ownerId, userId), ne(partners.status, 'stopped'));
    if ((await tx.$count(partners, open)) >= MAX_PARTNERS) {
      throw new ConflictError(`You can have a maximum of ${MAX_PARTNERS} partners.`);
    }
    const { countryCode } = user;
    const id = uuidv7();
    await tx
      .insert(partners)
      .values({ id, name, website, countryCode, ownerId: userId, mode: input.mode });
    await record(tx, {
      actorUserId: userId,
      action: 'partner.requested',
      targetType: 'partner',
      targetId: id,
      countryCode,
      requestId: meta.requestId,
      metadata: { mode: input.mode },
    });
    return { id };
  });
}

/** OAuth sends the code to this address. An application on a computer can use a loopback address. */
function checkRedirect(value: string, hasSecret: boolean): string {
  const url = URL.parse(value);
  const isLoopback = !hasSecret && url?.protocol === 'http:' && LOOPBACK.has(url.hostname);
  if (
    !url ||
    !(url.protocol === 'https:' || isLoopback) ||
    url.username ||
    url.password ||
    value.includes('#') ||
    value.length > 500
  ) {
    throw new ValidationError('A return address must be a correct https address.');
  }
  return value;
}

export type ClientInput = {
  name: string;
  redirectUris: string[];
  scopes: PartnerScope[];
  /** `false`: an application on a computer or a telephone, which cannot keep a secret. */
  hasSecret: boolean;
};

/** Gives the secret one time. The database has only a hash. */
export async function addClient(
  db: Db,
  identity: ActorIdentity,
  partnerId: string,
  input: ClientInput,
  meta: RequestMeta,
): Promise<{ id: string; clientId: string; clientSecret: string | null }> {
  const name = publicText('name', input.name, { min: 2, max: 100 });
  const { hasSecret } = input;
  const redirectUris = [...new Set(input.redirectUris)].map((uri) => checkRedirect(uri, hasSecret));
  if (redirectUris.length === 0 || redirectUris.length > MAX_REDIRECTS) {
    throw new ValidationError(`Give 1 to ${MAX_REDIRECTS} return addresses.`);
  }
  const scopes = PARTNER_SCOPES.filter((scope) => input.scopes.includes(scope));
  if (scopes.length === 0) throw new ValidationError('Select one right or more.');
  return withActor(db, identity, async (tx) => {
    const partner = await readActive(tx, identity.userId, partnerId);
    const open = and(
      eq(partnerClients.partnerId, partner.id),
      ne(partnerClients.status, 'stopped'),
    );
    if ((await tx.$count(partnerClients, open)) >= MAX_CLIENTS) {
      throw new ConflictError(`A partner can have a maximum of ${MAX_CLIENTS} applications.`);
    }
    const id = uuidv7();
    const clientId = `dh_${randomBytes(16).toString('hex')}`;
    const clientSecret = hasSecret ? `dhs_${randomBytes(32).toString('base64url')}` : null;
    const list = (values: string[]) =>
      sql`array[${sql.join(
        values.map((value) => sql`${value}`),
        sql`, `,
      )}]::text[]`;
    await tx.execute(sql`select app.add_partner_client(${id}::uuid, ${partner.id}::uuid, ${clientId},
      ${clientSecret === null ? null : hashClientSecret(clientSecret)}, ${name},
      ${list(redirectUris)}, ${list([...scopes, 'offline_access'])})`);
    await save(tx, identity.userId, 'partner.client_requested', partner, meta);
    return { id, clientId, clientSecret };
  });
}

/** A stop is permanent. The tokens of the application stop immediately. */
export function stopClient(
  db: Db,
  identity: ActorIdentity,
  input: { partnerId: string; clientId: string },
  meta: RequestMeta,
): Promise<{ id: string }> {
  return withActor(db, identity, async (tx) => {
    const partner = await readOwn(tx, identity.userId, input.partnerId);
    const [stopped] = isUuid(input.clientId)
      ? await tx
          .update(partnerClients)
          .set({ status: 'stopped' })
          .where(
            and(
              eq(partnerClients.id, input.clientId),
              eq(partnerClients.partnerId, partner.id),
              ne(partnerClients.status, 'stopped'),
            ),
          )
          .returning({ id: partnerClients.id })
      : [];
    if (!stopped) throw new NotFoundError();
    await save(tx, identity.userId, 'partner.client_stopped', partner, meta);
    return stopped;
  });
}

/** Gives the secret one time. The database has the encrypted secret, because the worker signs. */
export async function addWebhook(
  db: Db,
  identity: ActorIdentity,
  input: { partnerId: string; url: string },
  meta: RequestMeta,
  options: AddressOptions = {},
): Promise<{ id: string; secret: string }> {
  const url = checkUrl(input.url, options).href;
  return withActor(db, identity, async (tx) => {
    const partner = await readActive(tx, identity.userId, input.partnerId);
    const open = and(eq(webhooks.partnerId, partner.id), eq(webhooks.status, 'active'));
    if ((await tx.$count(webhooks, open)) >= MAX_WEBHOOKS) {
      throw new ConflictError(`A partner can have a maximum of ${MAX_WEBHOOKS} webhooks.`);
    }
    const id = uuidv7();
    const secret = makeSecret();
    await tx.insert(webhooks).values({ id, partnerId: partner.id, url, secret });
    await save(tx, identity.userId, 'partner.webhook_added', partner, meta);
    return { id, secret };
  });
}

export function stopWebhook(
  db: Db,
  identity: ActorIdentity,
  input: { partnerId: string; webhookId: string },
  meta: RequestMeta,
): Promise<{ id: string }> {
  return withActor(db, identity, async (tx) => {
    const partner = await readOwn(tx, identity.userId, input.partnerId);
    const [stopped] = isUuid(input.webhookId)
      ? await tx
          .update(webhooks)
          .set({ status: 'stopped' })
          .where(
            and(
              eq(webhooks.id, input.webhookId),
              eq(webhooks.partnerId, partner.id),
              eq(webhooks.status, 'active'),
            ),
          )
          .returning({ id: webhooks.id })
      : [];
    if (!stopped) throw new NotFoundError();
    await save(tx, identity.userId, 'partner.webhook_stopped', partner, meta);
    return stopped;
  });
}

export function listDeliveries(
  db: Db,
  identity: ActorIdentity,
  { partnerId, ...page }: PageInput & { partnerId: string },
) {
  return withActor(db, identity, async (tx) => {
    const partner = await readOwn(tx, identity.userId, partnerId);
    const before = decodeCursor(page.cursor);
    const limit = pageLimit(page.limit);
    const rows = await tx
      .select({
        id: webhookDeliveries.id,
        eventId: webhookDeliveries.eventId,
        url: webhooks.url,
        referralId: webhookDeliveries.referralId,
        referralStatus: webhookDeliveries.referralStatus,
        status: webhookDeliveries.status,
        attempts: webhookDeliveries.attempts,
        nextAttemptAt: webhookDeliveries.nextAttemptAt,
        result: webhookDeliveries.result,
        createdAt: webhookDeliveries.createdAt,
      })
      .from(webhookDeliveries)
      .innerJoin(webhooks, eq(webhooks.id, webhookDeliveries.webhookId))
      .where(
        and(
          eq(webhooks.partnerId, partner.id),
          before ? lt(webhookDeliveries.id, before) : undefined,
        ),
      )
      .orderBy(desc(webhookDeliveries.id))
      .limit(limit + 1);
    return toPage(rows, limit);
  });
}

/** The calls of the partner (rule 10.14). A partner sees no user id. */
export function listCalls(
  db: Db,
  identity: ActorIdentity,
  { partnerId, ...page }: PageInput & { partnerId: string },
) {
  return withActor(db, identity, async (tx) => {
    const partner = await readOwn(tx, identity.userId, partnerId);
    const before = decodeCursor(page.cursor);
    const limit = pageLimit(page.limit);
    const rows = await tx
      .select({
        id: partnerCalls.id,
        clientId: partnerCalls.clientId,
        channel: partnerCalls.channel,
        operation: partnerCalls.operation,
        result: partnerCalls.result,
        milliseconds: partnerCalls.milliseconds,
        createdAt: partnerCalls.createdAt,
      })
      .from(partnerCalls)
      .where(
        and(
          eq(partnerCalls.partnerId, partner.id),
          before ? lt(partnerCalls.id, before) : undefined,
        ),
      )
      .orderBy(desc(partnerCalls.id))
      .limit(limit + 1);
    return toPage(rows, limit);
  });
}

/** Examines the rights for `identity.addTestUser`, and records the action. */
export function requireTestPartner(
  db: Db,
  identity: ActorIdentity,
  partnerId: string,
  meta: RequestMeta,
): Promise<{ partnerId: string; countryCode: string }> {
  return withActor(db, identity, async (tx) => {
    const partner = await readActive(tx, identity.userId, partnerId);
    if (partner.mode !== 'test')
      throw new ConflictError('Only a test partner can have test users.');
    await save(tx, identity.userId, 'partner.test_user_added', partner, meta);
    return { partnerId: partner.id, countryCode: partner.countryCode };
  });
}
