import { createHash, randomBytes } from 'node:crypto';
import { contactData } from '@dh/db';
import { addPartner, addUser, createTestDatabase, type TestDatabase } from '@dh/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createIdentity, createNoNetworkCheck, type Identity } from '../src/identity/index.ts';
import { hashClientSecret } from '../src/partners/secrets.ts';
import { Browser, ORIGIN, Outbox } from './helpers/browser.ts';

let database: TestDatabase;
let identity: Identity;
let partner: string;
let testPartner: string;
let live: { id: string; email: string; password: string };
const outbox = new Outbox();
const logs: string[] = [];
const SECRET = 'a-secret-of-the-client';
const BACK = 'https://partner.example/back';
const MCP = `${ORIGIN}/api/mcp`;
const API = `${ORIGIN}/api/partner/v1`;

const query = async (text: string, values: unknown[] = []) =>
  (await database.admin.query(text, values)).rows;

async function addClient(partnerId: string, clientId: string, scopes: string[], secret = true) {
  await query(
    `insert into oauth_clients (client_id, client_secret, name, redirect_uris, scopes,
       token_endpoint_auth_method, application_type, grant_types, response_types, require_pkce,
       disabled)
     values ($1, $2, $1, $3, $4, $5, $6, '{authorization_code,refresh_token}', '{code}', true, false)`,
    [
      clientId,
      secret ? hashClientSecret(SECRET) : null,
      [BACK],
      [...scopes, 'offline_access'],
      secret ? 'client_secret_basic' : 'none',
      secret ? 'web' : 'native',
    ],
  );
  await query(
    `insert into partner_clients (partner_id, client_id, name, redirect_uris, scopes, has_secret, status)
     values ($1, $2, $2, $3, $4, $5, 'active')`,
    [partnerId, clientId, [BACK], scopes, secret],
  );
}

type Person = { email: string; password: string };
async function signIn({ email, password }: Person): Promise<Browser> {
  const browser = new Browser(identity);
  expect((await browser.post('/sign-in/email', { email, password })).status).toBe(200);
  return browser;
}
type Options = { scope?: string; resource?: string; accept?: boolean };
const authorizePath = (clientId: string, verifier: string, options: Options) =>
  `/oauth2/authorize?${new URLSearchParams({
    client_id: clientId,
    redirect_uri: BACK,
    response_type: 'code',
    state: 'the-state',
    scope: options.scope ?? 'needs:read offline_access',
    resource: options.resource ?? MCP,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
  })}`;

/** Does the steps of the person: authorize, then the consent page. */
async function getCode(browser: Browser, clientId: string, options: Options = {}) {
  const verifier = randomBytes(32).toString('base64url');
  const first = await browser.get(authorizePath(clientId, verifier, options));
  let target = new URL(first.headers.get('location') ?? first.body.url, ORIGIN);
  if (target.pathname === '/oauth/consent') {
    const reply = await browser.post('/oauth2/consent', {
      accept: options.accept ?? true,
      oauth_query: target.search.slice(1),
    });
    expect(reply.status).toBe(200);
    target = new URL(reply.body.url, ORIGIN);
  }
  return { target, verifier, code: target.searchParams.get('code') };
}
const token = async (clientId: string, body: Record<string, string>, secret = SECRET) => {
  const response = await identity.handle(
    new Request(`${ORIGIN}/api/auth/oauth2/token`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        authorization: `Basic ${Buffer.from(`${clientId}:${secret}`).toString('base64')}`,
      },
      body: new URLSearchParams(body),
    }),
  );
  return { status: response.status, body: (await response.json()) as any };
};
async function connect(person: Person, clientId: string, options: Options = {}) {
  const { code, verifier } = await getCode(await signIn(person), clientId, options);
  return token(clientId, {
    grant_type: 'authorization_code',
    code: code ?? '',
    code_verifier: verifier,
    redirect_uri: BACK,
    resource: options.resource ?? MCP,
  });
}
const use = async (accessToken: string | null, channel: 'mcp' | 'api' = 'mcp') => {
  const headers = new Headers(accessToken ? { authorization: `Bearer ${accessToken}` } : {});
  const url = channel === 'mcp' ? MCP : API;
  return identity.authorizePartner(new Request(url, { method: 'POST', headers }), channel);
};
const refused = async (accessToken: string | null, channel?: 'mcp' | 'api') => {
  const access = await use(accessToken, channel);
  return 'refusal' in access ? access.refusal.status : 'permitted';
};

beforeAll(async () => {
  database = await createTestDatabase();
  identity = createIdentity({
    db: database.identity,
    appName: 'DH',
    baseUrl: ORIGIN,
    secret: 'test-secret-that-is-sufficiently-long-0123456789',
    trustedOrigins: [ORIGIN],
    rateLimit: false,
    network: createNoNetworkCheck(),
    mailer: outbox.mailer,
    sms: outbox.sms,
    log: (level, message, error) => logs.push(JSON.stringify([level, message, error])),
  });
  const owner = await addUser(database);
  partner = await addPartner(database, owner);
  testPartner = await addPartner(database, owner, { mode: 'test' });
  await addClient(partner, 'web', ['needs:read', 'referrals:read']);
  await addClient(testPartner, 'test-web', ['needs:read']);
  const added = await identity.addTestUser({ partnerId: testPartner, countryCode: 'IN' });
  // A live person with the same password hash.
  const id = await addUser(database, { email: 'live@example.com' });
  await query(
    `insert into accounts (user_id, account_id, provider_id, password)
     select $1::uuid, $1::uuid::text, 'credential', password from accounts where user_id = $2`,
    [id, added.id],
  );
  live = { id, email: 'live@example.com', password: added.password };
});
afterAll(() => database.drop());

describe('the documents of the server', () => {
  const read = async (path: string) => {
    const response = await identity.discover(new Request(`${ORIGIN}${path}`));
    return { status: response.status, body: (await response.json()) as any };
  };

  it('tell the resource and the server', async () => {
    for (const [path, resource] of [
      ['/api/mcp', MCP],
      ['/api/partner/v1', API],
    ]) {
      const { status, body } = await read(`/.well-known/oauth-protected-resource${path}`);
      expect(status).toBe(200);
      expect(body).toMatchObject({
        resource,
        authorization_servers: [`${ORIGIN}/api/auth`],
        scopes_supported: expect.arrayContaining(['needs:read']),
      });
    }
    const { body } = await read('/.well-known/oauth-authorization-server/api/auth');
    expect(body).toMatchObject({
      issuer: `${ORIGIN}/api/auth`,
      token_endpoint: `${ORIGIN}/api/auth/oauth2/token`,
      code_challenge_methods_supported: ['S256'],
    });
    expect(body.registration_endpoint).toBeUndefined();
    expect((await read('/.well-known/other')).status).toBe(404);
  });

  it('do not open the management of clients', async () => {
    const browser = await signIn(live);
    for (const path of ['/oauth2/register', '/oauth2/create-client', '/oauth2/introspect']) {
      expect((await browser.post(path, {})).status).toBe(404);
    }
    expect((await browser.get('/token')).status).toBe(404);
  });
});

describe('the authorization', () => {
  it('needs a sign-in and a consent, then gives a token for one resource', async () => {
    const guest = await new Browser(identity).get(authorizePath('web', 'x'.repeat(43), {}));
    expect(new URL(guest.headers.get('location') ?? '', ORIGIN).pathname).toBe('/oauth/start');

    const reply = await connect(live, 'web');
    expect(reply).toMatchObject({ status: 200, body: { token_type: 'Bearer', expires_in: 600 } });
    expect(reply.body.refresh_token).toEqual(expect.any(String));
    expect(await use(reply.body.access_token)).toEqual({
      caller: {
        userId: live.id,
        partnerId: partner,
        clientId: 'web',
        mode: 'live',
        scopes: ['needs:read'],
      },
    });
    // The token for the MCP server does not open the REST API.
    expect(await refused(reply.body.access_token, 'api')).toBe(401);
    const forApi = await connect(live, 'web', { resource: API });
    expect(await refused(forApi.body.access_token, 'api')).toBe('permitted');
    expect(await refused(forApi.body.access_token, 'mcp')).toBe(401);
  });

  it('stops if the person refuses', async () => {
    const { target, code } = await getCode(await signIn(live), 'web', {
      accept: false,
      scope: 'referrals:read',
    });
    expect(code).toBeNull();
    expect(target.searchParams.get('error')).toBe('access_denied');
  });

  it('refuses a scope that the client does not have, and an incorrect secret', async () => {
    const { target } = await getCode(await signIn(live), 'web', { scope: 'earnings:read' });
    expect(target.searchParams.get('error')).toBe('invalid_scope');
    const { code, verifier } = await getCode(await signIn(live), 'web');
    const body = {
      grant_type: 'authorization_code',
      code: code ?? '',
      code_verifier: verifier,
      redirect_uri: BACK,
      resource: MCP,
    };
    expect((await token('web', body, 'incorrect')).status).toBe(401);
    const other = { ...body, code_verifier: 'y'.repeat(43) };
    expect((await token('web', other)).status).toBeGreaterThanOrEqual(400);
  });

  it('refuses no token, a changed token and an old token', async () => {
    const access = await use(null);
    if (!('refusal' in access)) throw new Error('The request must fail.');
    expect(access.refusal.status).toBe(401);
    expect(access.refusal.headers.get('www-authenticate')).toContain(
      `${ORIGIN}/.well-known/oauth-protected-resource/api/mcp`,
    );
    const { body } = await connect(live, 'web');
    const [head, payload, signature] = body.access_token.split('.');
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
    const forged = Buffer.from(JSON.stringify({ ...claims, sub: partner })).toString('base64url');
    expect(await refused(`${head}.${forged}.${signature}`)).toBe(401);
    expect(await refused('opaque')).toBe(401);
  });
});

describe('a token stops immediately', () => {
  const fresh = async () => (await connect(live, 'web')).body;

  it('after a stop of the client or the partner', async () => {
    const { access_token, refresh_token } = await fresh();
    await query(`update partners set status = 'stopped' where id = $1`, [partner]);
    expect(await refused(access_token)).toBe(401);
    const renewed = await token('web', { grant_type: 'refresh_token', refresh_token });
    expect(renewed.status).toBeGreaterThanOrEqual(400);
    await query(`update partners set status = 'active' where id = $1`, [partner]);
    expect(await refused(access_token)).toBe('permitted');
  });

  it('after the person removes the application', async () => {
    const { access_token, refresh_token } = await fresh();
    expect(await identity.listConnections(live.id)).toMatchObject([
      { clientId: 'web', partnerName: 'Partner' },
    ]);
    await identity.removeConnection(live.id, 'web');
    expect(await refused(access_token)).toBe(401);
    const renewed = await token('web', { grant_type: 'refresh_token', refresh_token });
    expect(renewed.status).toBeGreaterThanOrEqual(400);
    expect(await identity.listConnections(live.id)).toEqual([]);
  });

  it('after a suspension of the person', async () => {
    const { access_token } = await fresh();
    await query(`update users set status = 'suspended' where id = $1`, [live.id]);
    expect(await refused(access_token)).toBe(401);
    await query(`update users set status = 'active' where id = $1`, [live.id]);
  });

  it('but a refresh token gives a new one', async () => {
    const { refresh_token } = await fresh();
    const renewed = await token('web', {
      grant_type: 'refresh_token',
      refresh_token,
      resource: MCP,
    });
    expect(renewed.status).toBe(200);
    expect(await refused(renewed.body.access_token)).toBe('permitted');
  });
});

describe('test access', () => {
  it('operates only with a test user of the partner', async () => {
    const tester = await identity.addTestUser({ partnerId: testPartner, countryCode: 'IN' });
    const good = await connect(tester, 'test-web');
    expect(await refused(good.body.access_token)).toBe('permitted');
    const mixed = await connect(live, 'test-web');
    expect(await refused(mixed.body.access_token)).toBe(401);
    const opposite = await connect(tester, 'web');
    expect(await refused(opposite.body.access_token)).toBe(401);
    expect(await identity.describeClient(tester.id, 'web')).toMatchObject({ canConnect: false });
    expect(await identity.describeClient(tester.id, 'test-web')).toMatchObject({
      canConnect: true,
      mode: 'test',
    });
  });

  it('writes only hashes and encrypted keys', async () => {
    const [client] = await query(`select client_secret from oauth_clients where client_id = 'web'`);
    expect(client.client_secret).toBe(contactData.hash(`oauth-client:${SECRET}`));
    const [key] = await query('select private_key from jwks');
    expect(key.private_key).not.toContain('"d"');
  });
});
