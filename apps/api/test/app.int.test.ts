import { addRole, addUser, createTestDatabase, type TestDatabase } from '@dh/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ORIGIN, PASSWORD, startApi } from './helpers.ts';

const UNKNOWN_ID = '00000000-0000-7000-8000-000000000000';
let database: TestDatabase;
let api: ReturnType<typeof startApi>;
type Member = Awaited<ReturnType<typeof api.member>>;
let user: Member;
let superadmin: Member;
let moderator: Member;

beforeAll(async () => {
  database = await createTestDatabase();
  api = startApi(database);
  user = await api.member();
  superadmin = await api.strongMember();
  await addRole(database, superadmin.id, 'global_superadmin');
  moderator = await api.strongMember();
  await addRole(database, moderator.id, 'moderator', 'IN');
});
afterAll(() => database.drop());

const json = (body: unknown, headers: Record<string, string> = {}): RequestInit => ({
  method: 'POST',
  body: typeof body === 'string' ? body : JSON.stringify(body),
  headers: { origin: ORIGIN, 'content-type': 'application/json', ...headers },
});
const as = (member: Member, init: RequestInit = {}): RequestInit => ({
  ...init,
  headers: member.browser.headers(init.headers as Record<string, string>),
});
const read = (response: Response): Promise<any> => response.json();
const reason = 'Because of a test';

describe('public endpoints', () => {
  it('tells that the process and the database operate', async () => {
    for (const path of ['/api/health/live', '/api/health/ready']) {
      const response = await api.send(path);
      expect([response.status, await read(response)]).toEqual([200, { status: 'ok' }]);
    }
  });

  it('tells that the database does not operate', async () => {
    const broken = await createTestDatabase();
    const other = startApi(broken);
    await broken.drop();
    expect((await other.send('/api/health/live')).status).toBe(200);
    const response = await other.send('/api/health/ready');
    expect([response.status, await read(response)]).toEqual([503, { status: 'unavailable' }]);
  });

  it('lists only the active countries, with public fields', async () => {
    await database.admin.query(
      `insert into countries (code, name, currency, default_locale, time_zone, status)
       values ('FR', 'France', 'EUR', 'fr-FR', 'Europe/Paris', 'draft')`,
    );
    const { data } = await api.person().client.countries();
    expect(data.map((country) => country.code)).toEqual(['IN', 'US']);
    expect(Object.keys(data[0] as object).sort()).toEqual(
      ['code', 'currency', 'defaultLocale', 'name', 'timeZone'].sort(),
    );
  });

  it('describes each endpoint of the client in the OpenAPI document', async () => {
    const document = await read(await api.send('/api/openapi.json'));
    expect(document.openapi).toBe('3.1.0');
    const operations = Object.entries(document.paths as Record<string, object>).flatMap(
      ([path, methods]) => Object.keys(methods).map((method) => `${method} ${path}`),
    );
    expect(operations.sort()).toEqual(
      [
        'get /api/health/live',
        'get /api/health/ready',
        'get /api/v1/countries',
        'get /api/v1/me',
        'get /api/v1/me/sessions',
        'delete /api/v1/me/sessions/{id}',
        'get /api/v1/organisations/{id}/members',
        'patch /api/v1/organisations/{id}/members/{memberId}',
        'delete /api/v1/organisations/{id}/members/{memberId}',
        'put /api/v1/organisations/{id}/members/{memberId}/budget',
        'get /api/v1/organisations/{id}/agents',
        'get /api/v1/organisations/{id}/payments',
        'get /api/v1/organisations/{id}/payments/{paymentId}',
        'get /api/v1/organisations/{id}/invitations',
        'post /api/v1/organisations/{id}/invitations',
        'delete /api/v1/organisations/{id}/invitations/{invitationId}',
        'get /api/v1/me/invitations',
        'post /api/v1/organisations/{id}/verification',
        'get /api/v1/admin/organisations',
        'post /api/v1/admin/organisations/{id}/resolve',
        'post /api/v1/me/invitations/{id}/answer',
        'get /api/v1/needs',
        'post /api/v1/needs',
        'get /api/v1/needs/{id}',
        'put /api/v1/needs/{id}',
        'post /api/v1/needs/{id}/submit',
        'post /api/v1/needs/{id}/approve',
        'post /api/v1/needs/{id}/return',
        'post /api/v1/needs/{id}/close',
        'post /api/v1/needs/{id}/link',
        'get /api/v1/needs/{id}/referrals',
        'post /api/v1/needs/{id}/referrals',
        'get /api/v1/places',
        'post /api/v1/reports',
        'get /api/v1/me/removals',
        'post /api/v1/me/removals/{id}/appeal',
        'post /api/v1/me/data-export',
        'get /api/v1/me/privacy-requests',
        'post /api/v1/me/privacy-requests',
        'get /api/v1/admin/reports',
        'get /api/v1/admin/removals',
        'post /api/v1/admin/removals',
        'post /api/v1/admin/removals/{id}/erasure',
        'post /api/v1/admin/removals/{id}/erasure/approve',
        'get /api/v1/admin/appeals',
        'get /api/v1/admin/review-appeals',
        'get /api/v1/admin/privacy-requests',
        'get /api/v1/admin/sign-ups',
        'get /api/v1/admin/network-exceptions',
        'post /api/v1/admin/network-exceptions',
        'delete /api/v1/admin/network-exceptions/{id}',
        'post /api/v1/admin/reports/{id}/dismiss',
        'post /api/v1/admin/removals/{id}/restore',
        'post /api/v1/admin/appeals/{id}/resolve',
        'post /api/v1/admin/review-appeals/{id}/resolve',
        'post /api/v1/admin/privacy-requests/{id}/resolve',
        'post /api/v1/admin/sign-ups/{id}/resolve',
        'get /api/v1/admin/rewards/held',
        'post /api/v1/admin/rewards/{id}/hold',
        'post /api/v1/admin/rewards/{id}/release',
        'get /api/v1/me/connections',
        'delete /api/v1/me/connections/{clientId}',
        'get /api/v1/me/oauth-clients/{clientId}',
        'get /api/v1/partners',
        'post /api/v1/partners',
        'get /api/v1/partners/{id}',
        'post /api/v1/partners/{id}/clients',
        'post /api/v1/partners/{id}/clients/{clientId}/stop',
        'post /api/v1/partners/{id}/webhooks',
        'post /api/v1/partners/{id}/webhooks/{webhookId}/stop',
        'get /api/v1/agent-offers',
        'get /api/v1/me/agents',
        'post /api/v1/me/agents',
        'get /api/v1/me/agents/{id}',
        'get /api/v1/me/agents/{id}/orders',
        'get /api/v1/me/agents/{id}/calls',
        'post /api/v1/me/agents/{id}/keys',
        'post /api/v1/me/agents/{id}/keys/{keyId}/remove',
        'post /api/v1/me/agents/{id}/offers',
        'post /api/v1/me/agents/{id}/rules',
        'post /api/v1/me/agents/{id}/test',
        'post /api/v1/me/agents/{id}/stop',
        'post /api/v1/me/agent-offers/{id}/stop',
        'post /api/v1/me/agent-rules/{id}/checkout',
        'post /api/v1/me/agent-rules/{id}/stop',
        'post /api/v1/me/agent-orders/{id}/approve',
        'post /api/v1/me/agent-orders/{id}/refuse',
        'get /api/v1/admin/agents',
        'post /api/v1/admin/agents/{id}/stop',
        'get /api/v1/admin/agent-sales',
        'post /api/v1/admin/agent-sales/{id}/hold',
        'post /api/v1/admin/agent-sales/{id}/release',
        'get /api/v1/promotions/current',
        'get /api/v1/promotions/cities',
        'get /api/v1/promotions/periods',
        'get /api/v1/me/promotions',
        'post /api/v1/promotions/bids',
        'post /api/v1/promotions/bids/{id}/cancel',
        'post /api/v1/promotions/purchases',
        'post /api/v1/promotions/{id}/checkout',
        'get /api/v1/admin/promotions',
        'get /api/v1/admin/promotion-cities',
        'post /api/v1/admin/promotions/{id}/remove',
        'post /api/v1/admin/promotion-cities/{id}/open',
        'post /api/v1/admin/promotion-cities/{id}/close',
        'get /api/v1/partners/{id}/deliveries',
        'get /api/v1/partners/{id}/calls',
        'post /api/v1/partners/{id}/test-users',
        'get /api/v1/admin/partners',
        'post /api/v1/admin/partners/{id}/decide',
        'post /api/v1/admin/partners/{id}/shares',
        'post /api/v1/admin/partner-clients/{id}/decide',
        'post /api/v1/admin/partner-shares/{id}/approve',
        'post /api/v1/admin/partner-shares/{id}/cancel',
        'get /api/v1/needs/{id}/similar',
        'get /api/v1/needs/{id}/opportunities',
        'get /api/v1/me/searches',
        'post /api/v1/me/searches',
        'patch /api/v1/me/searches/{id}',
        'delete /api/v1/me/searches/{id}',
        'get /api/v1/referrals/{id}/reviews',
        'post /api/v1/referrals/{id}/reviews',
        'post /api/v1/reviews/{id}/reply',
        'post /api/v1/reviews/{id}/appeal',
        'get /api/v1/profiles/{kind}/{id}',
        'get /api/v1/profiles/{kind}/{id}/reviews',
        'get /api/v1/assistant',
        'post /api/v1/assistant/draft',
        'post /api/v1/assistant/question',
        'get /api/v1/admin/assistant',
        'put /api/v1/admin/assistant',
        'get /api/v1/me/needs',
        'get /api/v1/me/referrals',
        'get /api/v1/referrals/{id}',
        'post /api/v1/referrals/{id}/accept',
        'post /api/v1/referrals/{id}/start',
        'post /api/v1/referrals/{id}/succeed',
        'post /api/v1/referrals/{id}/reject',
        'post /api/v1/referrals/{id}/dispute',
        'post /api/v1/referrals/{id}/remove-consent',
        'get /api/v1/links/{code}',
        'post /api/v1/links/{code}/respond',
        'get /api/v1/consent/{token}',
        'post /api/v1/consent/{token}',
        'post /api/v1/consent/{token}/code',
        'get /api/v1/prices',
        'get /api/v1/me/plan',
        'post /api/v1/me/plan/checkout',
        'post /api/v1/me/plan/stop-renewal',
        'get /api/v1/me/payout-accounts',
        'post /api/v1/me/payout-accounts/{provider}/open',
        'get /api/v1/me/payments',
        'get /api/v1/me/rewards',
        'get /api/v1/me/earnings',
        'get /api/v1/me/payouts',
        'post /api/v1/me/payouts',
        'post /api/v1/webhooks/payments/{provider}',
        'get /api/v1/test-checkout/{id}',
        'post /api/v1/test-checkout/{id}',
        'get /api/v1/images/{id}',
        'get /api/v1/me/payments/{id}',
        'get /api/v1/me/credits',
        'get /api/v1/opportunities',
        'get /api/v1/me/opportunities',
        'get /api/v1/me/open-needs',
        'post /api/v1/opportunities',
        'get /api/v1/opportunities/{id}',
        'post /api/v1/opportunities/{id}/stop',
        'post /api/v1/opportunities/{id}/requests',
        'post /api/v1/opportunities/{id}/requests/{requestId}/answer',
        'get /api/v1/opportunity-consent/{token}',
        'post /api/v1/opportunity-consent/{token}/code',
        'post /api/v1/opportunity-consent/{token}',
        'get /api/v1/partners/{id}/reports',
        'post /api/v1/partners/{id}/reports',
        'post /api/v1/admin/partners/{id}/payments',
        'get /api/v1/admin/partners/{id}/comparison',
        'get /api/v1/admin/country-shares',
        'post /api/v1/admin/country-shares',
        'get /api/v1/admin/country-checks',
        'post /api/v1/admin/country-checks/{id}/resolve',
        'get /api/v1/me/warnings',
        'post /api/v1/admin/users/{id}/warn',
        'post /api/v1/admin/users/{id}/credits',
        'put /api/v1/me/time-zone',
        'put /api/v1/me/photo',
        'delete /api/v1/me/photo',
        'put /api/v1/organisations/{id}/logo',
        'delete /api/v1/organisations/{id}/logo',
        'post /api/v1/organisations/{id}/logo/find',
        'post /api/v1/organisations/{id}/logo/copy',
        'get /api/v1/trades',
        'get /api/v1/admin/prices/overview',
        'put /api/v1/admin/countries/{code}/price-levels',
        'put /api/v1/admin/countries/{code}/settings',
        'get /api/v1/admin/prices',
        'post /api/v1/admin/prices',
        'post /api/v1/admin/prices/{id}/approve',
        'post /api/v1/admin/prices/{id}/cancel',
        'get /api/v1/admin/payments',
        'post /api/v1/admin/payments/{id}/refund',
        'get /api/v1/admin/payouts',
        'post /api/v1/admin/payouts/{id}/hold',
        'post /api/v1/admin/payouts/{id}/release',
        'get /api/v1/admin/disputes',
        'post /api/v1/admin/disputes/{id}/resolve',
        'get /api/v1/organisations',
        'post /api/v1/organisations',
        'get /api/v1/organisations/{id}',
        'get /api/v1/admin/overview',
        'get /api/v1/admin/users',
        'post /api/v1/admin/users/{id}/suspend',
        'post /api/v1/admin/users/{id}/restore',
        'get /api/v1/admin/roles',
        'post /api/v1/admin/roles',
        'delete /api/v1/admin/roles/{id}',
        'get /api/v1/admin/audit',
        'get /api/v1/admin/countries',
        'patch /api/v1/admin/countries/{code}',
      ].sort(),
    );
  });
});

describe('general rules', () => {
  it('gives each response a new request id, and does not accept one from the caller', async () => {
    const response = await api.send('/api/v1/nothing', { headers: { 'x-request-id': 'false-id' } });
    const id = response.headers.get('x-request-id');
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(response.status).toBe(404);
    expect(await read(response)).toEqual({
      error: { code: 'NOT_FOUND', message: expect.any(String), requestId: id },
    });
  });

  it('sets the security headers, and does not permit a cache', async () => {
    for (const path of ['/api/v1/countries', '/api/auth/get-session']) {
      const { headers } = await api.send(path);
      expect(headers.get('x-content-type-options')).toBe('nosniff');
      expect(headers.get('content-security-policy')).toContain("default-src 'none'");
      expect(headers.get('cache-control')).toBe('no-store');
    }
  });

  it('needs a session for each endpoint that is not in the public list', async () => {
    const document = await read(await api.send('/api/openapi.json'));
    const open: string[] = [];
    for (const [path, methods] of Object.entries(document.paths as Record<string, object>)) {
      for (const method of Object.keys(methods)) {
        const response = await api.send(path.replace(/\{\w+\}/g, UNKNOWN_ID), {
          method: method.toUpperCase(),
          headers: { origin: ORIGIN, 'content-type': 'application/json' },
          ...(method !== 'get' && { body: '{}' }),
        });
        if (response.status !== 401) open.push(`${method} ${path}`);
      }
    }
    // Examine the data of an endpoint before you add it to this list. A token opens the consent
    // endpoints, a signature proves a payment message, and production has no test checkout.
    expect(open.sort()).toEqual([
      'get /api/health/live',
      'get /api/health/ready',
      'get /api/v1/consent/{token}',
      'get /api/v1/countries',
      'get /api/v1/opportunity-consent/{token}',
      'get /api/v1/places',
      'get /api/v1/prices',
      'get /api/v1/test-checkout/{id}',
      'post /api/v1/consent/{token}',
      'post /api/v1/consent/{token}/code',
      'post /api/v1/opportunity-consent/{token}',
      'post /api/v1/opportunity-consent/{token}/code',
      'post /api/v1/test-checkout/{id}',
      'post /api/v1/webhooks/payments/{provider}',
    ]);
  });

  it('lets an owner invite a member, who accepts and gets a role', async () => {
    const [owner, guest] = [await api.member(), await api.member()];
    const { data: organisation } = await owner.client.organisations.create({
      name: 'Acme',
      countryCode: 'IN',
    });
    await owner.client.organisations.invite(organisation.id, {
      email: guest.email,
      role: 'poster',
    });
    expect((await owner.client.organisations.invitations(organisation.id)).data).toHaveLength(1);
    const [invitation] = (await guest.client.organisations.myInvitations()).data;
    expect(invitation).toMatchObject({ organisationName: 'Acme', role: 'poster' });
    await guest.client.organisations.answerInvitation(invitation?.id as string, true);
    const { data: list } = await guest.client.organisations.members(organisation.id);
    const member = list.find((item) => item.userId === guest.id);
    const own = member?.id as string;
    await expect(
      guest.client.organisations.changeRole(organisation.id, own, 'owner'),
    ).rejects.toMatchObject({ status: 403 });
    await owner.client.organisations.changeRole(organisation.id, own, 'buyer');
    await owner.client.organisations.setBudget(organisation.id, own, 50_000);
    await expect(
      guest.client.organisations.setBudget(organisation.id, own, 90_000),
    ).rejects.toMatchObject({ status: 403 });
    expect((await guest.client.organisations.members(organisation.id)).data).toContainEqual(
      expect.objectContaining({ id: own, monthlyBudget: 50_000, spent: 0 }),
    );
    expect((await guest.client.organisations.agents(organisation.id)).data).toEqual([]);
    await owner.client.organisations.changeRole(organisation.id, own, 'viewer');
    await guest.client.organisations.removeMember(organisation.id, own);
    expect((await owner.client.organisations.members(organisation.id)).data).toHaveLength(1);
  });

  it('refuses each administrator list to a usual member', async () => {
    const { browser } = await api.member();
    const document = await read(await api.send('/api/openapi.json'));
    const lists = Object.entries(document.paths as Record<string, object>)
      .filter(([path, methods]) => path.startsWith('/api/v1/admin/') && 'get' in methods)
      .map(([path]) => path.replace(/\{\w+\}/g, UNKNOWN_ID));
    expect(lists.length).toBeGreaterThan(5);
    for (const path of lists) {
      const response = await api.send(path, { headers: browser.headers() });
      expect([path, response.status]).toEqual([path, 403]);
    }
  });

  it.each([
    '/me',
    '/me/sessions',
    '/organisations',
    '/organisations/x',
    '/admin/overview',
    '/admin/users',
    '/admin/roles',
    '/admin/audit',
    '/admin/countries',
  ])('needs a session for %s', async (path) => {
    const response = await api.send(`/api/v1${path}`);
    expect([response.status, (await read(response)).error.code]).toEqual([401, 'UNAUTHENTICATED']);
  });

  it.each([undefined, 'null', 'https://evil.example', `${ORIGIN}.evil.example`])(
    'refuses a change from the origin %s',
    async (origin) => {
      for (const path of ['/api/v1/organisations', '/api/auth/sign-in/email']) {
        const init = json({ name: 'Rao Trading', countryCode: 'IN' });
        const headers = user.browser.headers(init.headers as Record<string, string>);
        headers.delete('origin');
        if (origin) headers.set('origin', origin);
        const response = await api.send(path, { ...init, headers });
        const body = await read(response);
        expect(response.status).toBe(403);
        // The two parts of the API have a different error shape.
        expect(body.code ?? body.error.code).toBe('UNTRUSTED_ORIGIN');
      }
      expect((await user.client.organisations.list()).data).toEqual([]);
    },
  );

  it('refuses a body of more than 100 KB', async () => {
    const body = { name: 'x'.repeat(100 * 1024), countryCode: 'IN' };
    const response = await api.send('/api/v1/organisations', as(user, json(body)));
    expect([response.status, (await read(response)).error.code]).toEqual([
      413,
      'PAYLOAD_TOO_LARGE',
    ]);
  });

  it.each([
    ['text that is not JSON', '{'],
    ['an unknown key', { name: 'A', countryCode: 'IN', status: 'active' }],
    ['a missing key', { name: 'A' }],
    ['an empty name', { name: '  ', countryCode: 'IN' }],
  ])('refuses %s', async (_name, body) => {
    const response = await api.send('/api/v1/organisations', as(user, json(body)));
    expect([response.status, (await read(response)).error.code]).toEqual([
      400,
      'VALIDATION_FAILED',
    ]);
  });

  it('refuses a body that is not marked as JSON', async () => {
    const init = json({ name: 'A', countryCode: 'IN' }, { 'content-type': 'text/plain' });
    const response = await api.send('/api/v1/organisations', as(user, init));
    expect([response.status, (await read(response)).error.code]).toEqual([
      400,
      'VALIDATION_FAILED',
    ]);
  });

  it.each(['limit=0', 'limit=101', 'limit=x', 'cursor=x', 'other=1'])(
    'refuses the query %s',
    async (query) => {
      const response = await api.send(`/api/v1/organisations?${query}`, as(user));
      expect([response.status, (await read(response)).error.code]).toEqual([
        400,
        'VALIDATION_FAILED',
      ]);
    },
  );

  it('does not show an internal error, and writes it to the log', async () => {
    const broken = await createTestDatabase();
    const other = startApi(broken);
    await broken.drop();
    const response = await other.send('/api/v1/countries');
    const body = await read(response);
    expect(response.status).toBe(500);
    expect(body.error).toEqual({
      code: 'INTERNAL_ERROR',
      message: 'An unexpected error occurred.',
      requestId: response.headers.get('x-request-id'),
    });
    const line = other.lines.find((item) => item.message === 'The request failed.');
    expect(line).toMatchObject({ level: 'error', data: { requestId: body.error.requestId } });
  });

  it('does not write tokens or contact data to the log', async () => {
    const token = 'secret-token-0123456789';
    await api.send(`/api/auth/reset-password/${token}?callbackURL=/reset-password`);
    await api.send(`/api/auth/verify-email?token=${token}`);
    await superadmin.client.admin.users.list({ query: 'secret@example.com' });
    const text = JSON.stringify(api.lines);
    expect(api.lines.length).toBeGreaterThan(0);
    expect(text).not.toContain(token);
    expect(text).not.toContain('@example.com');
    expect(text).not.toContain(PASSWORD);
  });
});

describe('the address of the client', () => {
  it('comes from the proxy, and the caller cannot select it', async () => {
    const someone = await api.member();
    const init = json({ email: someone.email, password: PASSWORD });
    const response = await api.send('/api/auth/sign-in/email', {
      ...init,
      headers: {
        ...(init.headers as Record<string, string>),
        'x-forwarded-for': '1.1.1.1, 203.0.113.9',
        'x-dh-client-ip': '6.6.6.6',
      },
    });
    expect(response.status).toBe(200);
    const { rows } = await database.admin.query(
      'select ip_address from sessions where user_id = $1 order by id desc limit 1',
      [someone.id],
    );
    expect(rows[0].ip_address).toBe('203.0.113.9');
  });
});

describe('the signed-in user', () => {
  it('reads their data', async () => {
    const { data } = await user.client.me();
    expect(data.user).toMatchObject({ id: user.id, email: user.email, countryCode: 'IN' });
    expect(data).toMatchObject({ roles: [], permissions: [], authStrength: 'password' });
    const { createdAt, freshUntil } = data.session;
    expect(Date.parse(freshUntil) - Date.parse(createdAt)).toBe(15 * 60 * 1000);
    expect((await superadmin.client.me()).data).toMatchObject({
      authStrength: 'mfa',
      roles: [{ role: 'global_superadmin', countryCode: null }],
    });
  });

  it('lists and ends their sessions, but not the session of a different person', async () => {
    const someone = await api.member();
    const second = api.person();
    await second.browser.post('/sign-in/email', { email: someone.email, password: PASSWORD });
    const { data } = await someone.client.sessions.list();
    expect(data.filter((session) => session.current)).toHaveLength(1);
    const other = data.find((session) => !session.current)?.id as string;

    await expect(user.client.sessions.revoke(other)).rejects.toMatchObject({ status: 404 });
    expect((await someone.client.sessions.revoke(other)).data).toEqual({ id: other });
    await expect(second.client.me()).rejects.toMatchObject({ status: 401 });
    expect((await someone.client.me()).data.user.id).toBe(someone.id);
  });

  it('makes an organisation that other persons cannot see', async () => {
    const someone = await api.member();
    const response = await api.send(
      '/api/v1/organisations',
      as(someone, json({ name: ' Rao Trading ', countryCode: 'IN', taxNumber: '29ABCDE1234F1Z5' })),
    );
    expect(response.status).toBe(201);
    const { data } = await read(response);
    expect(data).toMatchObject({
      name: 'Rao Trading',
      registrationNumber: null,
      verificationStatus: 'unverified',
      memberRole: 'owner',
    });
    expect((await someone.client.organisations.get(data.id)).data).toEqual(data);
    await expect(user.client.organisations.get(data.id)).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
    const { rows } = await database.admin.query(
      'select request_id from audit_events where target_id = $1',
      [data.id],
    );
    expect(rows[0].request_id).toBe(response.headers.get('x-request-id'));
  });

  it('gets the next page with the cursor', async () => {
    const someone = await api.member();
    for (const name of ['One', 'Two', 'Three']) {
      await someone.client.organisations.create({ name, countryCode: 'IN' });
    }
    const first = await someone.client.organisations.list({ limit: 2 });
    expect(first.data.map((item) => item.name)).toEqual(['Three', 'Two']);
    const second = await someone.client.organisations.list({ limit: 2, cursor: first.nextCursor });
    expect(second.data.map((item) => item.name)).toEqual(['One']);
    expect(second).not.toHaveProperty('nextCursor');
  });
});

describe('administration', () => {
  it('needs a strong factor', async () => {
    const weak = await api.member();
    await addRole(database, weak.id, 'global_superadmin');
    await expect(weak.client.admin.overview()).rejects.toMatchObject({
      status: 403,
      code: 'STRONG_FACTOR_REQUIRED',
    });
    await database.admin.query('delete from role_assignments where user_id = $1', [weak.id]);
  });

  it('refuses a role without the permission', async () => {
    await expect(moderator.client.admin.audit.list()).rejects.toMatchObject({
      status: 403,
      code: 'FORBIDDEN',
    });
    const { data } = await moderator.client.admin.overview();
    expect(data).toMatchObject({ users: { total: expect.any(Number) }, roles: null });
  });

  it('suspends and restores a user, and ends the sessions', async () => {
    const target = await api.member();
    const { users } = superadmin.client.admin;
    expect((await users.suspend(target.id, reason)).data).toMatchObject({
      id: target.id,
      status: 'suspended',
      roles: [],
    });
    await expect(target.client.me()).rejects.toMatchObject({ status: 401 });
    await expect(users.suspend(target.id, reason)).rejects.toMatchObject({
      status: 409,
      code: 'CONFLICT',
    });
    expect((await users.restore(target.id, reason)).data.status).toBe('active');
    const found = await users.list({ query: target.email, status: 'active', country: 'IN' });
    expect(found.data.map((item) => item.id)).toEqual([target.id]);
  });

  it('does not show a user of a different country', async () => {
    const american = await addUser(database, { countryCode: 'US' });
    const { data } = await moderator.client.admin.users.list({ limit: 100 });
    expect(data.length).toBeGreaterThan(0);
    expect(data.map((item) => item.id)).not.toContain(american);
  });

  it('grants, lists and revokes a role', async () => {
    const target = await addUser(database);
    const { roles } = superadmin.client.admin;
    const input = { userId: target, role: 'moderator', countryCode: 'IN', reason } as const;
    const granted = (await roles.grant(input)).data;
    expect(granted).toMatchObject({ user: { id: target }, grantedBy: superadmin.id });
    expect((await roles.list()).data).toContainEqual(granted);
    await expect(
      roles.grant({ ...input, countryCode: null, role: 'country_developer' }),
    ).rejects.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
    expect((await roles.revoke(granted.id, reason)).data).toEqual({ id: granted.id });
    expect((await roles.list()).data).not.toContainEqual(granted);
  });

  it('protects the last global superadmin', async () => {
    const second = await addUser(database);
    const role = await addRole(database, second, 'global_superadmin');
    await superadmin.client.admin.roles.revoke(role, reason);
    const own = (await superadmin.client.me()).data.roles[0]?.id as string;
    await expect(superadmin.client.admin.roles.revoke(own, reason)).rejects.toMatchObject({
      status: 403,
    });
  });

  it('changes a country, and shows the change in the audit log', async () => {
    const { audit, countries } = superadmin.client.admin;
    const changed = await countries.update('US', { status: 'stopped', reason });
    expect(changed.data).toMatchObject({ code: 'US', status: 'stopped' });
    await countries.update('US', { status: 'active', reason });
    expect((await countries.list()).data.map((country) => country.code)).toContain('FR');

    const { data } = await audit.list({ action: 'country.updated', actor: superadmin.id });
    expect(data[0]).toMatchObject({
      actorType: 'user',
      targetId: 'US',
      metadata: { from: 'stopped', to: 'active', reason },
    });
    await expect(audit.list({ action: 'other' as never })).rejects.toMatchObject({ status: 400 });
  });
});
