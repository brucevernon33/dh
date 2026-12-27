import { createHash, randomBytes } from 'node:crypto';
import { addRole, createTestDatabase, type TestDatabase } from '@dh/db/testing';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as schemas from '../src/schemas.ts';
import { ORIGIN, startApi } from './helpers.ts';

let database: TestDatabase;
let api: ReturnType<typeof startApi>;
type Member = Awaited<ReturnType<ReturnType<typeof startApi>['member']>>;
let owner: Member;
let person: Member;
let boss: Member;
type App = { partnerId: string; clientId: string; secret: string; rowId: string };
let live: App;

const BACK = 'https://jobs.example.com/back';
const REST = '/api/partner/v1';
const MCP = '/api/mcp';
const reason = 'We examined the company.';
const ALL = 'needs:read needs:write referrals:read referrals:write earnings:read';

/** Does the steps on the pages: request, approval, application, approval. */
async function makeApp(mode: 'live' | 'test'): Promise<App> {
  const { partners } = owner.client;
  const request = { name: 'Jobs', website: 'https://jobs.example.com', mode };
  const { data } = await partners.request(request);
  await boss.client.admin.partners.decide(data.id, { decision: 'approve', reason });
  const added = await partners.addClient(data.id, {
    name: 'Jobs web',
    redirectUris: [BACK],
    scopes: ['needs:read', 'needs:write', 'referrals:read', 'referrals:write', 'earnings:read'],
    hasSecret: true,
  });
  schemas.partnerCredentials.parse(added.data);
  await boss.client.admin.partners.decideClient(added.data.id, 'approve');
  const { id: rowId, clientId, clientSecret } = added.data;
  return { partnerId: data.id, clientId, secret: clientSecret ?? '', rowId };
}

/** Goes through the consent of the person, and gives the tokens. */
async function connect(
  { browser }: Pick<Member, 'browser'>,
  app: App,
  resource: string,
  scope = ALL,
) {
  const verifier = randomBytes(32).toString('base64url');
  const first = await browser.get(
    `/oauth2/authorize?${new URLSearchParams({
      client_id: app.clientId,
      redirect_uri: BACK,
      response_type: 'code',
      scope: `${scope} offline_access`,
      state: 'state',
      resource: `${ORIGIN}${resource}`,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    })}`,
  );
  let target = new URL(first.headers.get('location') ?? first.body.url, ORIGIN);
  if (target.pathname === '/oauth/consent') {
    const oauth_query = target.search.slice(1);
    const reply = await browser.post('/oauth2/consent', { accept: true, oauth_query });
    target = new URL(reply.body.url);
  }
  const response = await api.send('/api/auth/oauth2/token', {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      authorization: `Basic ${Buffer.from(`${app.clientId}:${app.secret}`).toString('base64')}`,
    },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: target.searchParams.get('code') ?? '',
      code_verifier: verifier,
      redirect_uri: BACK,
      resource: `${ORIGIN}${resource}`,
    }).toString(),
  });
  expect(response.status).toBe(200);
  return ((await response.json()) as { access_token: string }).access_token;
}

type Options = { method?: string; body?: unknown; headers?: Record<string, string> };
async function rest(token: string | null, path: string, options: Options = {}) {
  const { method = 'GET', body, headers } = options;
  const response = await api.send(path.startsWith('/api') ? path : `${REST}${path}`, {
    method,
    headers: {
      ...(token && { authorization: `Bearer ${token}` }),
      ...(body !== undefined && { 'content-type': 'application/json' }),
      ...headers,
    },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  return {
    status: response.status,
    headers: response.headers,
    body: (await response.json()) as any,
  };
}
const draft = {
  type: 'service',
  title: 'A new accounting system',
  description: 'We look for a team that can install it.',
  category: 'Software',
  countryCode: 'IN',
  rewardType: 'success',
  successFee: 500_000,
  successConditions: 'The contract is signed.',
  endsAt: new Date(Date.now() + 20 * 86_400_000).toISOString(),
};

async function openClient(token: string) {
  const client = new Client(
    { name: 'test', version: '1' },
    { versionNegotiation: { mode: { pin: '2026-07-28' } } },
  );
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${ORIGIN}${MCP}`), {
      authProvider: { token: async () => token },
      fetch: async (url, init) => api.send(new URL(url).pathname, init),
    }),
  );
  return client;
}

beforeAll(async () => {
  database = await createTestDatabase();
  api = startApi(database);
  owner = await api.member();
  person = await api.member();
  boss = await api.strongMember();
  await addRole(database, boss.id, 'global_superadmin');
  live = await makeApp('live');
});
afterAll(() => database.drop());

describe('the REST API for partners', () => {
  it('needs a token for this resource', async () => {
    const none = await rest(null, '/needs');
    expect(none.status).toBe(401);
    expect(none.headers.get('www-authenticate')).toContain(
      `${ORIGIN}/.well-known/oauth-protected-resource/api/partner/v1`,
    );
    const forMcp = await connect(person, live, MCP);
    expect((await rest(forMcp, '/needs')).status).toBe(401);
    // A cookie does not open it, and a token does not open the API of the pages.
    const headers = { cookie: person.browser.headers().get('cookie') ?? '' };
    expect((await rest(null, '/needs', { headers })).status).toBe(401);
    const token = await connect(person, live, REST);
    for (const path of ['/api/v1/me', '/api/v1/admin/overview', '/api/v1/partners']) {
      expect((await rest(token, path)).status).toBe(401);
    }
  });

  it('creates, publishes and finds a need', async () => {
    const token = await connect(person, live, REST);
    const headers = { 'idempotency-key': 'need-number-one' };
    const first = await rest(token, '/needs', { method: 'POST', body: draft, headers });
    expect(first).toMatchObject({ status: 201, body: { data: { status: 'draft' } } });
    const again = await rest(token, '/needs', { method: 'POST', body: draft, headers });
    expect(again.body.data.id).toBe(first.body.data.id);
    const { id } = first.body.data;
    const body = { paymentConfirmed: true };
    const published = await rest(token, `/needs/${id}/publish`, { method: 'POST', body });
    expect(published).toMatchObject({ status: 200, body: { data: { status: 'published' } } });
    const found = await rest(token, '/needs?remote=false&limit=5&minReward=100&country=IN');
    expect(found.body.data.items.map((item: any) => item.id)).toContain(id);
    expect((await rest(token, '/needs?limit=many')).status).toBe(400);
    expect((await rest(token, `/needs/${id}`)).body.data.title).toBe(draft.title);
  });

  it('gives a challenge for a right that is not there', async () => {
    const token = await connect(person, live, REST, 'needs:read');
    const reply = await rest(token, '/earnings');
    expect(reply.status).toBe(403);
    expect(reply.headers.get('www-authenticate')).toContain('scope="earnings:read"');
  });

  it('gives an administrator no more rights', async () => {
    const token = await connect(boss, live, REST);
    expect((await rest(token, '/api/v1/admin/users')).status).toBe(401);
    expect((await rest(token, '/needs')).status).toBe(200);
  });

  it('refuses a page of a different site', async () => {
    const token = await connect(person, live, REST);
    const headers = { origin: 'https://other.example' };
    expect((await rest(token, '/needs', { headers })).status).toBe(403);
    expect((await rest(token, MCP, { method: 'POST', body: {}, headers })).status).toBe(403);
  });

  it('describes the ten operations', async () => {
    const { body } = await rest(null, '/api/partner/openapi.json');
    const operations = Object.values(body.paths as Record<string, object>).flatMap((item) =>
      Object.values(item),
    );
    expect(operations).toHaveLength(10);
    expect(body.paths['/needs/{needId}'].get.parameters[0]).toMatchObject({
      name: 'needId',
      in: 'path',
    });
  });

  it('limits the calls of one person', async () => {
    const limited = startApi(database, { rateLimit: true });
    const token = await connect(person, live, REST);
    const read = async () => {
      const init = { headers: { authorization: `Bearer ${token}` } };
      return (await limited.send(`${REST}/earnings`, init)).status;
    };
    const results: number[] = [];
    for (let round = 0; round < 13; round += 1) {
      results.push(...(await Promise.all(Array.from({ length: 10 }, read))));
    }
    expect(results.filter((status) => status === 200)).toHaveLength(120);
    expect(results.filter((status) => status === 429)).toHaveLength(10);
  });
});

describe('the MCP server', () => {
  it('gives the tools in one sequence, and does a call', async () => {
    const client = await openClient(await connect(person, live, MCP));
    const { tools } = await client.listTools();
    expect(tools.map(({ name }) => name)).toEqual([
      'create_need',
      'publish_need',
      'search_needs',
      'get_need',
      'create_referral',
      'get_referral_status',
      'respond_to_referral',
      'confirm_outcome',
      'open_dispute',
      'get_earnings',
    ]);
    expect(tools[2]).toMatchObject({ annotations: { readOnlyHint: true } });
    const input = { ...draft, idempotencyKey: 'mcp-need-one' };
    const results = [
      await client.callTool({ name: 'create_need', arguments: input }),
      await client.callTool({ name: 'create_need', arguments: input }),
    ].map((result: any) => JSON.parse(result.content[0].text));
    expect(results[0]).toMatchObject({ title: draft.title, status: 'draft' });
    expect(results[1].id).toBe(results[0].id);
    const wrong: any = await client.callTool({
      name: 'get_need',
      arguments: { needId: live.partnerId },
    });
    expect(wrong).toMatchObject({ isError: true });
    expect(wrong.content[0].text).toBe('The record does not exist.');
    await client.close();
  });

  const message = (method: string, version: string, params = {}) => ({
    method: 'POST',
    body: {
      jsonrpc: '2.0',
      id: 1,
      method,
      params: {
        ...params,
        _meta: {
          'io.modelcontextprotocol/protocolVersion': version,
          'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' },
          'io.modelcontextprotocol/clientCapabilities': {},
        },
      },
    },
    headers: {
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': version,
      'mcp-method': method,
      ...('name' in params && { 'mcp-name': String(params.name) }),
    },
  });

  it('gives server/discover and refuses an old version', async () => {
    const token = await connect(person, live, MCP);
    const found = await rest(token, MCP, message('server/discover', '2026-07-28'));
    expect(found.status).toBe(200);
    expect(JSON.stringify(found.body.result)).toContain('2026-07-28');
    const old = await rest(token, MCP, {
      method: 'POST',
      body: {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'old', version: '1' },
        },
      },
      headers: { accept: 'application/json, text/event-stream' },
    });
    expect(old.body.error).toBeDefined();
    expect(old.body.result).toBeUndefined();
  });

  it('needs a token, and gives a challenge for a right that is not there', async () => {
    expect((await rest(null, MCP, message('tools/list', '2026-07-28'))).status).toBe(401);
    const token = await connect(person, live, MCP, 'needs:read');
    const call = message('tools/call', '2026-07-28', { name: 'get_earnings', arguments: {} });
    const reply = await rest(token, MCP, call);
    expect(reply.status).toBe(403);
    expect(reply.headers.get('www-authenticate')).toContain('/api/mcp');
  });
});

describe('the pages for partners', () => {
  it('agree with the types of the client', async () => {
    const { partners, connections } = owner.client;
    const list = (await partners.list()).data;
    schemas.partner.array().parse(list);
    schemas.partnerDetails.parse((await partners.get(live.partnerId)).data);
    schemas.partnerCall.array().parse((await partners.calls(live.partnerId)).data);
    schemas.webhookDelivery.array().parse((await partners.deliveries(live.partnerId)).data);
    schemas.adminPartner.array().parse((await boss.client.admin.partners.list()).data);
    schemas.oauthClient.parse((await connections.describe(live.clientId)).data);
    await expect(person.client.partners.get(live.partnerId)).rejects.toThrow('does not exist');
    await expect(person.client.admin.partners.list()).rejects.toThrow();
  });

  it('let the person remove an application', async () => {
    const token = await connect(person, live, REST);
    const { data } = await person.client.connections.list();
    schemas.connection.array().parse(data);
    expect(data).toMatchObject([{ clientId: live.clientId, clientName: 'Jobs web' }]);
    await person.client.connections.remove(live.clientId);
    expect((await rest(token, '/needs')).status).toBe(401);
  });

  it('add a test user who can use only the test application', async () => {
    const test = await makeApp('test');
    const { data } = await owner.client.partners.addTestUser(test.partnerId);
    schemas.testUser.parse(data);
    await expect(owner.client.partners.addTestUser(live.partnerId)).rejects.toThrow('test partner');
    const tester = api.person();
    await tester.browser.post('/sign-in/email', { email: data.email, password: data.password });
    const token = await connect(tester, test, REST);
    expect((await rest(token, '/needs')).body.data.items).toEqual([]);
  });

  it('stop an application immediately', async () => {
    const token = await connect(person, live, REST);
    expect((await rest(token, '/needs')).status).toBe(200);
    await boss.client.admin.partners.decide(live.partnerId, { decision: 'stop', reason });
    expect((await rest(token, '/needs')).status).toBe(401);
  });
});
