import type { AgentCard } from '@a2a-js/sdk';
import { ClientFactory, JsonRpcTransportFactory } from '@a2a-js/sdk/client';
import { agents } from '@dh/core';
import {
  addAgent,
  addPlan,
  addRole,
  addUser,
  createTestDatabase,
  type TestDatabase,
  verifyPhone,
} from '@dh/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ORIGIN, startApi } from './helpers.ts';

let database: TestDatabase;
let api: ReturnType<typeof startApi>;
let key: string;
let ownerId: string;

beforeAll(async () => {
  database = await createTestDatabase();
  api = startApi(database, { rateLimit: true });
  ownerId = await addUser(database);
  const agentId = await addAgent(database, ownerId);
  const owner = { userId: ownerId, authStrength: 'password' } as const;
  ({ key } = await agents.addKey(database.app, owner, agentId, { requestId: 'r' }));
});
afterAll(() => database.drop());

const read = (response: Response): Promise<any> => response.json();
const call = (
  method: string,
  params: object,
  headers: Record<string, string> = { authorization: `Bearer ${key}` },
) =>
  api.send('/api/a2a', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'a2a-version': '1.0', ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
const messageOf = (data: unknown) => ({
  message: { messageId: 'm-1', role: 'ROLE_USER', parts: [{ data }] },
});

describe('the A2A endpoint', () => {
  it('has a public card, and the official client can use it', async () => {
    const card: AgentCard = await read(await api.send('/.well-known/agent-card.json'));
    expect(card.supportedInterfaces).toMatchObject([
      { url: `${ORIGIN}/api/a2a`, protocolBinding: 'JSONRPC', protocolVersion: '1.0' },
    ]);
    expect(card.skills.map(({ id }) => id)).toEqual(agents.OPERATIONS.map(({ name }) => name));

    const fetchImpl = ((url: string | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      headers.set('authorization', `Bearer ${key}`);
      return api.send(new URL(url).pathname, { ...init, headers });
    }) as typeof fetch;
    const factory = new ClientFactory({ transports: [new JsonRpcTransportFactory({ fetchImpl })] });
    const client = await factory.createFromAgentCard(card);
    const answer = await client.sendMessage({
      tenant: '',
      message: {
        messageId: 'm-2',
        contextId: '',
        taskId: '',
        role: 1,
        parts: [
          {
            content: { $case: 'data', value: { operation: 'search_offers', input: {} } },
            metadata: undefined,
            filename: '',
            mediaType: 'application/json',
          },
        ],
        metadata: undefined,
        extensions: [],
        referenceTaskIds: [],
      },
      configuration: undefined,
      metadata: undefined,
    });
    expect('parts' in answer && answer.parts[0]?.content?.value).toEqual({
      result: { offers: [] },
    });
  });

  it('refuses a caller without a correct key', async () => {
    for (const headers of [{}, { authorization: 'Bearer agt_x' }, { authorization: key }]) {
      const response = await call('SendMessage', {}, headers as Record<string, string>);
      expect(response.status).toBe(401);
      expect(response.headers.get('www-authenticate')).toBe('Bearer');
    }
    const session = await api.member();
    const cookie = Object.fromEntries(session.browser.headers());
    const response = await call('SendMessage', {}, cookie);
    expect(response.status).toBe(401);
  });

  it('gives no access to the endpoints of a person', async () => {
    const headers = { authorization: `Bearer ${key}` };
    expect((await api.send('/api/v1/me', { headers })).status).toBe(401);
    expect((await api.send('/api/partner/v1/needs', { headers })).status).toBe(401);
  });

  it('refuses a request from a different page in a browser', async () => {
    const response = await call(
      'SendMessage',
      {},
      { authorization: `Bearer ${key}`, origin: 'https://other.example' },
    );
    expect(response.status).toBe(403);
  });

  it('tells the agent about a known error', async () => {
    const send = async (data: unknown) => read(await call('SendMessage', messageOf(data)));
    const unknown = await send({ operation: 'give_consent', input: {} });
    expect(unknown.result.message.parts[0].data.error.code).toBe('NOT_FOUND');
    const invalid = await send({ operation: 'get_offer', input: { offerId: 'x' } });
    expect(invalid.result.message.parts[0].data.error.code).toBe('VALIDATION_FAILED');
    expect((await send({ input: {} })).error).toBeTruthy();
  });

  it('refuses the parts of the protocol that it does not have', async () => {
    const code = async (response: Response) => (await read(response)).error?.code;
    const task = { id: '00000000-0000-7000-8000-000000000000' };
    expect(await code(await call('GetTask', task))).toBe(-32001);
    expect(await code(await call('SendStreamingMessage', messageOf({ operation: 'x' })))).toBe(
      -32004,
    );
    expect(await code(await call('Nothing', {}))).toBe(-32601);
    const old = { authorization: `Bearer ${key}`, 'a2a-version': '0.3' };
    expect(await code(await call('SendMessage', {}, old))).toBe(-32009);
    const none = { authorization: `Bearer ${key}`, 'a2a-version': '' };
    expect(await code(await call('SendMessage', {}, none))).toBe(-32009);
  });
});

describe('the endpoints of an owner', () => {
  it('does all steps from a new agent to a sale and a hold', async () => {
    const [buyer, seller, boss] = [
      await api.member(),
      await api.member(),
      await api.strongMember(),
    ];
    await addRole(database, boss.id, 'country_superadmin', 'IN');
    for (const { id } of [buyer, seller]) {
      await verifyPhone(database, id);
      await addPlan(database, id);
    }
    const mine = buyer.client.agents;
    const made = (await mine.create({ name: 'Buyer agent', description: 'It buys summaries.' }))
      .data;
    expect(made.secret).toBeNull();
    const { key: buyerKey } = (await mine.addKey(made.id)).data;

    // The address is local, and the server does not permit it.
    await expect(
      seller.client.agents.create({
        name: 'Seller agent',
        description: 'It writes summaries.',
        endpointUrl: 'http://127.0.0.1/a2a',
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const sellerId = await addAgent(database, seller.id, { isSeller: true });
    const offer = (
      await seller.client.agents.addOffer(sellerId, {
        title: 'A summary',
        description: 'The agent writes a summary of a text.',
        category: 'Text',
        limits: 'Only English text.',
        price: 10_000,
        timeLimitMinutes: 60,
        checks: [{ field: 'summary', kind: 'text', min: 10 }],
      })
    ).data;
    expect((await mine.offers({ category: 'text' })).data).toMatchObject([
      { id: offer.id, agentName: 'Agent', price: 10_000, score: { score: null } },
    ]);

    const checkout = (
      await mine.addRule(made.id, {
        categories: ['Text'],
        orderLimit: 10_000,
        total: 20_000,
        approvalAbove: 0,
        endsAt: new Date(Date.now() + 86_400_000).toISOString(),
      })
    ).data;
    const paid = (await buyer.client.testCheckout.complete(checkout.paymentId, 'paid')).data;
    expect(paid).toMatchObject({ kind: 'agent_budget', status: 'paid' });
    expect((await mine.get(made.id)).data.rules[0]).toMatchObject({ status: 'active', spent: 0 });

    const place = async (requestKey: string) => {
      const input = { offerId: offer.id, input: { text: 'A long text' }, requestKey };
      const response = await call('SendMessage', messageOf({ operation: 'place_order', input }), {
        authorization: `Bearer ${buyerKey}`,
      });
      return (await read(response)).result.task as { id: string; status: { state: string } };
    };
    const [first, second] = [await place('request-1'), await place('request-2')];
    expect(first.status.state).toBe('TASK_STATE_SUBMITTED');
    expect((await mine.list()).data).toMatchObject([{ id: made.id, approvals: 2 }]);
    await mine.decideOrder(first.id, 'approve');
    await mine.decideOrder(second.id, 'refuse');
    expect((await mine.orders(made.id)).data).toMatchObject([
      { id: second.id, status: 'cancelled', reason: 'owner_refused' },
      { id: first.id, status: 'working', role: 'buyer' },
    ]);
    expect((await mine.calls(made.id)).data).toHaveLength(2);

    // A different person sees nothing.
    for (const work of [
      () => seller.client.agents.get(made.id),
      () => seller.client.agents.orders(made.id),
      () => seller.client.agents.stop(made.id),
      () => seller.client.agents.decideOrder(first.id, 'approve'),
      () => mine.stopOffer(offer.id),
    ]) {
      await expect(work()).rejects.toMatchObject({ code: 'NOT_FOUND' });
    }
    await expect(buyer.client.admin.agents.list()).rejects.toMatchObject({
      code: 'STRONG_FACTOR_REQUIRED',
    });

    await database.admin.query(
      `update agent_orders set status = 'passed', result = '{}', ended_at = now() where id = $1`,
      [first.id],
    );
    const { agents: controls } = boss.client.admin;
    expect((await controls.sales()).data).toMatchObject([{ id: first.id, canHold: true }]);
    await controls.hold(first.id, true, 'We examine this sale.');
    await expect(controls.hold(first.id, true, 'We examine it again.')).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    expect((await controls.sales()).data).toMatchObject([{ onHold: true }]);
    await controls.hold(first.id, false, 'The sale is correct.');

    await controls.stop(sellerId, 'The agent sells false data.');
    expect((await seller.client.agents.get(sellerId)).data).toMatchObject({
      status: 'stopped',
      stopReason: 'The agent sells false data.',
    });
    expect((await mine.offers()).data).toEqual([]);
    expect((await controls.list()).data.find(({ id }) => id === sellerId)).toMatchObject({
      canStop: false,
    });
    const { rows } = await database.admin.query(
      `select payload->>'userId' as id from outbox_events where topic = 'agent.stopped'`,
    );
    expect(rows).toEqual([{ id: seller.id }]);

    const removed = (await mine.get(made.id)).data.keys[0];
    await mine.removeKey(made.id, removed?.id ?? '');
    const refused = await call('SendMessage', {}, { authorization: `Bearer ${buyerKey}` });
    expect(refused.status).toBe(401);
  });
});
