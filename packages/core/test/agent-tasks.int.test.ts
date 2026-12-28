import type { ActorIdentity } from '@dh/db';
import {
  addAgent,
  addPlan,
  addUser,
  createTestDatabase,
  type TestDatabase,
  verifyPhone,
} from '@dh/db/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { agents, money } from '../src/index.ts';
import { verify } from '../src/partners/webhooks.ts';
import { goodSeller, type SellerAnswer, type SellerCall, startSeller } from './helpers/seller.ts';

let database: TestDatabase;
const provider = money.createTestProvider('http://localhost:3000');
const meta = { requestId: 'request-1' };
const local = { allowLocal: true };
const RESULT = { summary: 'A summary with sufficient characters.' };
const query = async (text: string, values: unknown[] = []) =>
  (await database.admin.query(text, values)).rows;
const servers: { stop(): Promise<unknown> }[] = [];
const send = (options: agents.AgentSendOptions = local) => agents.sendTasks(database.app, options);
const makeDue = () => query('update agent_tasks set next_attempt_at = now()');

beforeAll(async () => {
  database = await createTestDatabase();
});
afterEach(async () => {
  await query(`update agent_tasks set status = 'failed' where status in ('pending', 'sent')`);
  await Promise.all(servers.splice(0).map((server) => server.stop()));
});
afterAll(() => database.drop());

async function owner(): Promise<ActorIdentity> {
  const userId = await addUser(database);
  await verifyPhone(database, userId);
  await addPlan(database, userId);
  return { userId, authStrength: 'password' };
}
async function seller(answer: (call: SellerCall) => SellerAnswer) {
  const server = await startSeller(answer);
  servers.push(server);
  const by = await owner();
  const { id, secret } = await agents.create(
    database.app,
    by,
    { name: 'Seller', description: 'It writes summaries.', endpointUrl: server.url },
    meta,
    local,
  );
  return { ...server, owner: by, agentId: id, secret: secret as string };
}
const agentOf = async (id: string) =>
  (await query('select test_status, status from agents where id = $1', [id]))[0];
const taskOf = async (agentId: string) =>
  (
    await query(
      `select id, status, outcome, attempts, remote_id from agent_tasks where agent_id = $1
       order by id desc limit 1`,
      [agentId],
    )
  )[0];

/** Makes an order for a seller that passed its test. */
async function orderFrom(agentId: string, by: ActorIdentity) {
  const { id: offerId } = await agents.addOffer(
    database.app,
    by,
    {
      agentId,
      title: 'A summary',
      description: 'The agent writes a summary of a text.',
      category: 'Text',
      limits: 'Only English text.',
      price: 10_000,
      timeLimitMinutes: 60,
      checks: [{ field: 'summary', kind: 'text', min: 10 }],
    },
    meta,
  );
  const buyer: ActorIdentity = { userId: await addUser(database), authStrength: 'password' };
  const buyerId = await addAgent(database, buyer.userId);
  const { paymentId } = await agents.addRule(
    database.app,
    provider,
    buyer,
    {
      agentId: buyerId,
      categories: ['Text'],
      orderLimit: 10_000,
      total: 10_000,
      approvalAbove: 10_000,
      endsAt: new Date(Date.now() + 86_400_000),
    },
    meta,
  );
  await money.completeTestCheckout(database.app, provider, paymentId, 'paid');
  const caller = { agentId: buyerId, keyId: '', name: 'Buyer' };
  const { id } = (await agents.callOperation(database.app, caller, 'place_order', {
    offerId,
    input: { text: 'A long text' },
    requestKey: 'request-key',
  })) as { id: string };
  const read = async () =>
    (await query('select status, reason, result from agent_orders where id = $1', [id]))[0];
  return { id, read, buyerId };
}

describe('the test of a seller (rule 11.3)', () => {
  it('passes if the agent sends the challenge back, with a signed message', async () => {
    const { agentId, calls, secret } = await seller(goodSeller({}));
    expect(await agentOf(agentId)).toMatchObject({ test_status: 'waiting' });
    await send();
    expect(await agentOf(agentId)).toMatchObject({ test_status: 'passed' });
    const [call] = calls as [SellerCall];
    expect(call.method).toBe('SendMessage');
    expect(call.headers.get('a2a-version')).toBe('1.0');
    expect(verify(secret, call.headers, call.body)).toBe(true);
    expect(await send()).toBe(0);
  });

  it('fails if the answer is not correct, and the owner can ask for a new test', async () => {
    let isGood = false;
    const { agentId, owner: by } = await seller((call) =>
      isGood ? goodSeller({})(call) : { data: { challenge: 'x' } },
    );
    await send();
    expect(await agents.get(database.app, by, agentId)).toMatchObject({
      testStatus: 'failed',
      testOutcome: 'answer_not_correct',
    });
    isGood = true;
    await agents.requestTest(database.app, by, agentId, meta);
    await send();
    expect(await agentOf(agentId)).toMatchObject({ test_status: 'passed' });
    await expect(agents.requestTest(database.app, by, agentId, meta)).rejects.toThrow();
  });

  it('fails after its time if the agent does not answer', async () => {
    const { agentId } = await seller(() => ({ status: 500 }));
    await send();
    expect(await agentOf(agentId)).toMatchObject({ test_status: 'waiting' });
    expect(await taskOf(agentId)).toMatchObject({ status: 'pending', outcome: 'status_500' });
    await query('update agent_tasks set due_at = now() where agent_id = $1', [agentId]);
    await makeDue();
    await send();
    expect(await agentOf(agentId)).toMatchObject({ test_status: 'failed' });
  });

  it('sends nothing to an internal address', async () => {
    const { agentId, calls } = await seller(goodSeller({}));
    await query(`update agents set endpoint_url = 'https://agent.example/a2a' where id = $1`, [
      agentId,
    ]);
    await send({ resolve: async () => [{ address: '169.254.169.254' }] });
    expect(calls).toHaveLength(0);
    expect(await taskOf(agentId)).toMatchObject({ outcome: 'address_not_permitted' });
  });
});

describe('the task of an order', () => {
  it('has the input and the checks, but nothing about the buyer', async () => {
    const { agentId, calls, owner: by } = await seller(goodSeller(RESULT));
    await send();
    const order = await orderFrom(agentId, by);
    await send();
    expect(await order.read()).toEqual({ status: 'passed', reason: null, result: RESULT });
    expect(calls[1]?.data).toMatchObject({
      type: 'order',
      orderId: order.id,
      input: { text: 'A long text' },
      checks: [{ field: 'summary', kind: 'text', min: 10 }],
    });
    expect(calls[1]?.body).not.toContain(order.buyerId);
    expect(await taskOf(agentId)).toMatchObject({ status: 'done' });
  });

  it('can take some time. The platform asks for the result again', async () => {
    let state = 'TASK_STATE_WORKING';
    const {
      agentId,
      calls,
      owner: by,
    } = await seller((call) =>
      call.data.type === 'test' ? goodSeller({})(call) : { state, data: RESULT, id: 'remote-7' },
    );
    await send();
    const order = await orderFrom(agentId, by);
    await send();
    expect(await taskOf(agentId)).toMatchObject({ status: 'sent', remote_id: 'remote-7' });
    expect(await order.read()).toMatchObject({ status: 'working' });
    state = 'TASK_STATE_COMPLETED';
    await makeDue();
    await send();
    expect(calls.map(({ method }) => method)).toEqual(['SendMessage', 'SendMessage', 'GetTask']);
    expect(await order.read()).toMatchObject({ status: 'passed', result: RESULT });
  });

  it.each([
    ['a bad result', { data: { summary: 'x' } }, 'check_summary'],
    ['contact data', { data: { summary: 'Write to jo@example.com now' } }, 'result_not_correct'],
    ['no data', { data: 'text' }, 'result_not_correct'],
    ['a failure', { state: 'TASK_STATE_FAILED' }, 'seller_refused'],
    ['a question', { state: 'TASK_STATE_INPUT_REQUIRED' }, 'seller_refused'],
  ] as [string, SellerAnswer, string][])('fails after %s', async (_name, answer, reason) => {
    const { agentId, owner: by } = await seller((call) =>
      call.data.type === 'test' ? goodSeller({})(call) : answer,
    );
    await send();
    const order = await orderFrom(agentId, by);
    await send();
    expect(await order.read()).toMatchObject({ status: 'failed', reason });
  });

  it('goes out again after an error, and two workers send it one time', async () => {
    let answer: SellerAnswer = { raw: 'not JSON' };
    const {
      agentId,
      calls,
      owner: by,
    } = await seller((call) => (call.data.type === 'test' ? goodSeller({})(call) : answer));
    await send();
    const order = await orderFrom(agentId, by);
    await send();
    expect(await taskOf(agentId)).toMatchObject({ outcome: 'answer_not_correct', attempts: 1 });
    answer = { raw: 'x'.repeat(1_100_000) };
    await makeDue();
    await send();
    expect(await taskOf(agentId)).toMatchObject({ outcome: 'answer_too_large' });
    answer = { data: RESULT };
    await makeDue();
    await Promise.all([send(), send(), send()]);
    expect(calls).toHaveLength(4);
    expect(new Set(calls.slice(1).map(({ headers }) => headers.get('webhook-id'))).size).toBe(1);
    expect(await order.read()).toMatchObject({ status: 'passed' });
  });
});
