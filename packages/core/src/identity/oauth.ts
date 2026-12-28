import { randomBytes, randomUUID } from 'node:crypto';
import { requireMcpAuth } from '@better-auth/mcp';
import { type Db, schema } from '@dh/db';
import { and, desc, eq, sql } from 'drizzle-orm';
import { ConflictError, NotFoundError } from '../errors.ts';
import { PARTNER_SCOPES, type PartnerScope } from '../partners/scopes.ts';
import { uuidv7 } from '../uuid.ts';

/*
 * The part of the OAuth server that Better Auth does not do: the state of the partner at each
 * request, the applications of a person, and the test users.
 * docs/architecture/step-6-partners.md explains the rules.
 */

const {
  accounts,
  oauthAccessTokens,
  oauthConsents,
  oauthRefreshTokens,
  partnerClients,
  partners,
  users,
} = schema;

export type PartnerChannel = (typeof schema.partnerChannel.enumValues)[number];

/** The path of each resource. A token operates only for one of them. */
export const RESOURCE_PATHS = {
  api: '/api/partner/v1',
  mcp: '/api/mcp',
} as const satisfies Record<PartnerChannel, string>;
export const resourceOf = (baseUrl: string, channel: PartnerChannel) =>
  new URL(RESOURCE_PATHS[channel], baseUrl).href;

/** A partner that acts for a person who signed in and gave consent. */
export type PartnerCaller = {
  userId: string;
  partnerId: string;
  clientId: string;
  mode: 'live' | 'test';
  scopes: PartnerScope[];
};
/** The guard gives the caller, or the answer that refuses the request. */
export type PartnerAccess = { caller: PartnerCaller } | { refusal: Response };

type Auth = Parameters<typeof requireMcpAuth>[0];

export function createPartnerGuard(db: Db, auth: Auth, baseUrl: string) {
  const metadataUrl = (channel: PartnerChannel) =>
    new URL(`/.well-known/oauth-protected-resource${RESOURCE_PATHS[channel]}`, baseUrl).href;
  const refuse = (channel: PartnerChannel) =>
    Response.json(
      { error: 'invalid_token', error_description: 'This access is not active.' },
      {
        status: 401,
        headers: {
          'www-authenticate': `Bearer error="invalid_token", resource_metadata="${metadataUrl(channel)}"`,
        },
      },
    );

  /** A signature is not sufficient. A stop of the partner or the user operates immediately. */
  async function findCaller(
    userId: string,
    clientId: string,
    tokenScopes: string[],
  ): Promise<PartnerCaller | null> {
    const [row] = await db
      .select({
        partnerId: partners.id,
        mode: partners.mode,
        testPartnerId: users.testPartnerId,
        clientScopes: partnerClients.scopes,
        consentScopes: oauthConsents.scopes,
      })
      .from(partnerClients)
      .innerJoin(partners, eq(partners.id, partnerClients.partnerId))
      .innerJoin(users, eq(users.id, userId))
      // The person can remove this consent at any time.
      .innerJoin(
        oauthConsents,
        and(
          eq(oauthConsents.clientId, partnerClients.clientId),
          eq(oauthConsents.userId, users.id),
        ),
      )
      .where(
        and(
          eq(partnerClients.clientId, clientId),
          eq(partnerClients.status, 'active'),
          eq(partners.status, 'active'),
          eq(users.status, 'active'),
        ),
      )
      .orderBy(desc(oauthConsents.updatedAt))
      .limit(1);
    if (!row || row.testPartnerId !== (row.mode === 'test' ? row.partnerId : null)) return null;
    const { partnerId, mode, clientScopes, consentScopes } = row;
    const scopes = PARTNER_SCOPES.filter((scope) =>
      [tokenScopes, clientScopes, consentScopes].every((list) => list.includes(scope)),
    );
    return { userId, partnerId, clientId, mode, scopes };
  }

  return async function authorizePartner(
    request: Request,
    channel: PartnerChannel,
  ): Promise<PartnerAccess> {
    let claims: Record<string, unknown> | undefined;
    const guard = requireMcpAuth(
      auth,
      (_request, verified) => {
        claims = verified;
        return new Response();
      },
      { resource: resourceOf(baseUrl, channel), challengeScopes: PARTNER_SCOPES },
    );
    // The guard needs only the headers. The body stays for the caller.
    const refusal = await guard(
      new Request(new URL(new URL(request.url).pathname, baseUrl), {
        method: request.method,
        headers: request.headers,
      }),
    );
    if (!claims) return { refusal };
    const { sub, azp, scope } = claims;
    if (typeof sub !== 'string' || typeof azp !== 'string') return { refusal: refuse(channel) };
    const caller = await findCaller(sub, azp, String(scope ?? '').split(' '));
    return caller ? { caller } : { refusal: refuse(channel) };
  };
}

/** The data of the consent page. The person must know who asks. */
export async function describeClient(db: Db, userId: string, clientId: string) {
  const [row] = await db
    .select({
      clientName: partnerClients.name,
      partnerName: partners.name,
      website: partners.website,
      mode: partners.mode,
      partnerId: partners.id,
      testPartnerId: users.testPartnerId,
    })
    .from(partnerClients)
    .innerJoin(partners, eq(partners.id, partnerClients.partnerId))
    .innerJoin(users, eq(users.id, userId))
    .where(
      and(
        eq(partnerClients.clientId, clientId),
        eq(partnerClients.status, 'active'),
        eq(partners.status, 'active'),
      ),
    );
  if (!row) throw new NotFoundError('This application is not active.');
  const { partnerId, testPartnerId, ...client } = row;
  return {
    ...client,
    /** A test application needs a test user, and a live application needs a live person. */
    canConnect: testPartnerId === (row.mode === 'test' ? partnerId : null),
  };
}

/** The applications that can act for the person (rule 10.11). */
export const listConnections = (db: Db, userId: string) =>
  db
    .select({
      clientId: partnerClients.clientId,
      clientName: partnerClients.name,
      partnerName: partners.name,
      scopes: oauthConsents.scopes,
      createdAt: oauthConsents.createdAt,
    })
    .from(oauthConsents)
    .innerJoin(partnerClients, eq(partnerClients.clientId, oauthConsents.clientId))
    .innerJoin(partners, eq(partners.id, partnerClients.partnerId))
    .where(eq(oauthConsents.userId, userId))
    .orderBy(desc(oauthConsents.id));

/** Removes the consent and all tokens. The next request of the application fails. */
export async function removeConnection(db: Db, userId: string, clientId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const removed = await tx
      .delete(oauthConsents)
      .where(and(eq(oauthConsents.userId, userId), eq(oauthConsents.clientId, clientId)))
      .returning({ id: oauthConsents.id });
    if (removed.length === 0) throw new NotFoundError();
    await tx
      .delete(oauthAccessTokens)
      .where(and(eq(oauthAccessTokens.userId, userId), eq(oauthAccessTokens.clientId, clientId)));
    await tx
      .delete(oauthRefreshTokens)
      .where(and(eq(oauthRefreshTokens.userId, userId), eq(oauthRefreshTokens.clientId, clientId)));
  });
}

const MAX_TEST_USERS = 20;

/**
 * Adds a person who does not exist. The address can get no email (RFC 2606).
 * The caller examines that the actor owns the test partner.
 */
export async function addTestUser(
  db: Db,
  hashPassword: (password: string) => Promise<string>,
  { partnerId, countryCode }: { partnerId: string; countryCode: string },
) {
  const name = `Test person ${randomBytes(2).toString('hex')}`;
  const email = `${randomUUID()}@test.invalid`;
  const password = randomBytes(18).toString('base64url');
  const hashed = await hashPassword(password);
  const id = uuidv7();
  await db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`dh.test-users:${partnerId}`}, 0))`,
    );
    if ((await tx.$count(users, eq(users.testPartnerId, partnerId))) >= MAX_TEST_USERS) {
      throw new ConflictError(`A partner can have a maximum of ${MAX_TEST_USERS} test users.`);
    }
    await tx.insert(users).values({
      id,
      name,
      email,
      emailVerified: true,
      ageConfirmed: true,
      countryCode,
      testPartnerId: partnerId,
    });
    await tx
      .insert(accounts)
      .values({ userId: id, accountId: id, providerId: 'credential', password: hashed });
  });
  return { id, name, email, password };
}
