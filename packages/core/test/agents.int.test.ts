import type { ActorIdentity } from '@dh/db';
import { withContext } from '@dh/db';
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
import { completeOrder } from '../src/agents/shared.ts';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  PlanRequiredError,
  UnauthenticatedError,
  ValidationError,
} from '../src/errors.ts';
import { admin, agents, money } from '../src/index.ts';

let database: TestDatabase;
let boss: ActorIdentity;
const provider = money.createTestProvider('http://localhost:3000');
const meta = { requestId: 'request-1' };
const DAY = 86_400_000;
const GOOD = { summary: 'A summary with sufficient characters.' };

const weak = (userId: string): ActorIdentity => ({ userId, authStrength: 'password' });
const strong = (userId: string): ActorIdentity => ({ userId, authStrength: 'mfa' });
const query = async (text: string, values: unknown[] = []) =>
  (await database.admin.query(text, values)).rows;

type Party = { owner: ActorIdentity; agentId: string; caller: agents.AgentCaller };
async function party(isSeller = false): Promise<Party> {
  const owner = weak(await addUser(database));
  const agentId = await addAgent(database, owner.userId, { isSeller });
  return { owner, agentId, caller: { agentId, keyId: '', name: 'Agent' } };
}
type Seller = Party & { offerId: string };
async function sellerWith(values: Partial<agents.NewOffer> = {}): Promise<Seller> {
  const seller = await party(true);
  const { id } = await agents.addOffer(
    database.app,
    seller.owner,
    {
      agentId: seller.agentId,
      title: 'A summary of a text',
      description: 'The agent reads a text and writes a summary.',
      category: 'Text',
      limits: 'Only English text.',
      price: 10_000,
      timeLimitMinutes: 60,
      checks: [{ field: 'summary', kind: 'text', min: 10 }],
      ...values,
    },
    meta,
  );
  return { ...seller, offerId: id };
}
type RuleValues = Partial<Omit<agents.NewRule, 'agentId'>>;
const addRule = (buyer: Party, values: RuleValues = {}) =>
  agents.addRule(
    database.app,
    provider,
    buyer.owner,
    {
      agentId: buyer.agentId,
      categories: ['text'],
      orderLimit: 20_000,
      total: 30_000,
      approvalAbove: 15_000,
      endsAt: new Date(Date.now() + 10 * DAY),
      ...values,
    },
    meta,
  );
const event = async (paymentId: string, type: 'paid' | 'reversed' = 'paid') => {
  const [{ amount, currency }] = await query('select * from payments where id = $1', [paymentId]);
  const signed = money.signTestEvent({
    id: `${paymentId}-${type}`,
    type,
    paymentId,
    amount: Number(amount),
    currency,
  });
  await money.receiveEvent(database.app, provider, signed.body, signed.headers);
};
type Buyer = Party & { paymentId: string; ruleId: string };
async function buyerWith(values: RuleValues = {}): Promise<Buyer> {
  const buyer = await party();
  const { paymentId } = await addRule(buyer, values);
  await event(paymentId);
  const [{ rule_id: ruleId }] = await query('select rule_id from payments where id = $1', [
    paymentId,
  ]);
  return { ...buyer, paymentId, ruleId };
}
let key = 0;
const call = (by: Party, name: string, input: object = {}) =>
  agents.callOperation(database.app, by.caller, name, input) as Promise<any>;
const place = (buyer: Party, { offerId }: Seller, values: object = {}) =>
  call(buyer, 'place_order', {
    offerId,
    input: { text: 'A long text' },
    requestKey: `request-key-${key++}`,
    ...values,
  });
const complete = (id: string, result: Record<string, unknown> = GOOD) =>
  withContext(database.app, 'system', (tx) => completeOrder(tx, id, result));
const ruleOf = async ({ ruleId }: Buyer) =>
  (
    await query(
      `select status, reserved::int, spent::int, settled_at is not null as settled
       from agent_rules where id = $1`,
      [ruleId],
    )
  )[0];
const statusOf = async (id: string) =>
  (await query('select status, reason from agent_orders where id = $1', [id]))[0];
const balances = async (paymentId: string) =>
  Object.fromEntries(
    (
      await query(
        `select account, sum(amount)::int as total from ledger_entries where payment_id = $1
         group by account having sum(amount) <> 0`,
        [paymentId],
      )
    ).map((row) => [row.account, row.total]),
  );
const refundOf = async (paymentId: string) =>
  (await query('select amount::int, status from refunds where payment_id = $1', [paymentId]))[0];

beforeAll(async () => {
  database = await createTestDatabase();
  boss = strong(await addUser(database));
  await addRole(database, boss.userId, 'global_superadmin');
  await query('update country_prices set commission_bps = 1000');
});
afterAll(async () => {
  const [total] = await query('select coalesce(sum(amount), 0)::int as total from ledger_entries');
  expect(total.total).toBe(0);
  await database.drop();
});

describe('an agent', () => {
  const values = { name: 'My agent', description: 'It buys texts for me.' };
  const create = (by: ActorIdentity, more: object = {}) =>
    agents.create(database.app, by, { ...values, ...more }, meta);

  it('needs an owner with a verified phone number and a plan', async () => {
    const owner = weak(await addUser(database));
    await expect(create(owner)).rejects.toThrow(ForbiddenError);
    await verifyPhone(database, owner.userId);
    await expect(create(owner)).rejects.toThrow(PlanRequiredError);
    await addPlan(database, owner.userId);
    expect(await create(owner)).toMatchObject({ secret: null });
    const { secret } = await create(owner, { endpointUrl: 'https://agent.example/a2a' });
    expect(secret).toMatch(/^whsec_/);
  });

  it('refuses an address of an internal network, and contact data in its text', async () => {
    const { owner } = await party();
    for (const endpointUrl of ['http://agent.example', 'https://127.0.0.1', 'https://localhost']) {
      await expect(create(owner, { endpointUrl })).rejects.toThrow(ValidationError);
    }
    await expect(create(owner, { description: 'Write to jo@example.com' })).rejects.toThrow(
      ValidationError,
    );
  });

  it('is only for its owner', async () => {
    const { agentId } = await party();
    const other = await party();
    for (const work of [
      () => agents.get(database.app, other.owner, agentId),
      () => agents.stop(database.app, other.owner, agentId, meta),
      () => agents.addKey(database.app, other.owner, agentId, meta),
      () => agents.listOrders(database.app, other.owner, { agentId }),
      () => agents.stop(database.app, boss, agentId, meta),
    ]) {
      await expect(work()).rejects.toThrow(NotFoundError);
    }
  });

  it('signs in with its key, until the owner removes the key', async () => {
    const buyer = await party();
    const added = await agents.addKey(database.app, buyer.owner, buyer.agentId, meta);
    const signIn = (value = added.key) => agents.authenticate(database.app, value);
    expect(await signIn()).toMatchObject({ agentId: buyer.agentId });
    await expect(signIn(`${added.key}x`)).rejects.toThrow(UnauthenticatedError);
    const [row] = await query('select * from agent_keys where id = $1', [added.id]);
    expect(JSON.stringify(row)).not.toContain(added.key);

    const user = [buyer.owner.userId];
    await query(`update users set status = 'suspended' where id = $1`, user);
    await expect(signIn()).rejects.toThrow(ForbiddenError);
    await query(`update users set status = 'active' where id = $1`, user);
    await query('update subscriptions set stopped_at = now() where user_id = $1', user);
    await expect(signIn()).rejects.toThrow(PlanRequiredError);
    await query('update subscriptions set stopped_at = null where user_id = $1', user);
    const ids = { agentId: buyer.agentId, keyId: added.id };
    await agents.revokeKey(database.app, buyer.owner, ids, meta);
    await expect(signIn()).rejects.toThrow(UnauthenticatedError);
  });

  it('cannot sell before its test', async () => {
    const { owner } = await party();
    const { id: agentId } = await create(owner, { endpointUrl: 'https://agent.example/a2a' });
    await expect(
      agents.addOffer(
        database.app,
        owner,
        {
          agentId,
          title: 'A title',
          description: 'A description of the offer.',
          category: 'Text',
          limits: 'None at all',
          price: 1,
          timeLimitMinutes: 5,
          checks: [{ field: 'a', kind: 'text' }],
        },
        meta,
      ),
    ).rejects.toThrow(ConflictError);
  });
});

describe('a spending rule', () => {
  it('has correct limits', async () => {
    const buyer = await party();
    for (const values of [
      { categories: [] },
      { orderLimit: 0 },
      { total: 10_000 },
      { total: 1.5 },
      { endsAt: new Date(Date.now() + 61 * DAY) },
      { endsAt: new Date(Date.now() - DAY) },
      { endsAt: new Date(Number.NaN) },
    ]) {
      await expect(addRule(buyer, values)).rejects.toThrow(ValidationError);
    }
  });

  it('gives no money before the payment, and holds the money after it', async () => {
    const seller = await sellerWith();
    const buyer = await party();
    const { paymentId } = await addRule(buyer);
    await expect(place(buyer, seller)).rejects.toThrow(ConflictError);
    await event(paymentId);
    await event(paymentId);
    expect(await balances(paymentId)).toEqual({ provider: 30_000, agent_budgets: -30_000 });
    expect((await place(buyer, seller)).status).toBe('working');
    await expect(addRule(buyer)).rejects.toThrow(ConflictError);
  });

  it('gives a late payment back', async () => {
    const buyer = await party();
    const { paymentId } = await addRule(buyer);
    const [{ rule_id: ruleId }] = await query('select rule_id from payments where id = $1', [
      paymentId,
    ]);
    await agents.stopRule(database.app, buyer.owner, ruleId, meta);
    await event(paymentId);
    expect(await refundOf(paymentId)).toMatchObject({ amount: 30_000 });
    expect(await balances(paymentId)).toEqual({ provider: 30_000, refund_payable: -30_000 });
  });

  it('gives back the money that is not used after its end (rule 11.7)', async () => {
    const seller = await sellerWith();
    const buyer = await buyerWith();
    const first = await place(buyer, seller);
    await complete(first.id);
    const second = await place(buyer, seller);
    await agents.stopRule(database.app, buyer.owner, buyer.ruleId, meta);
    // The seller works on the second order. Its money stays until the result comes.
    expect(await ruleOf(buyer)).toEqual({
      status: 'ended',
      reserved: 10_000,
      spent: 10_000,
      settled: false,
    });
    expect(await refundOf(buyer.paymentId)).toBeUndefined();
    await expect(place(buyer, seller)).rejects.toThrow(ConflictError);
    await complete(second.id, { summary: 'x' });
    expect(await refundOf(buyer.paymentId)).toMatchObject({ amount: 20_000 });
    expect(await ruleOf(buyer)).toMatchObject({ reserved: 0, settled: true });
    expect(await balances(buyer.paymentId)).toEqual({
      provider: 30_000,
      referrer_payable: -9_000,
      commission_income: -1_000,
      refund_payable: -20_000,
    });
  });

  it('ends at its time, and the worker gives the money back one time', async () => {
    const buyer = await buyerWith();
    await query('update agent_rules set ends_at = now() where id = $1', [buyer.ruleId]);
    await Promise.all([agents.closeDue(database.app), agents.closeDue(database.app)]);
    expect(await ruleOf(buyer)).toMatchObject({ status: 'ended', settled: true });
    expect(await refundOf(buyer.paymentId)).toMatchObject({ amount: 30_000 });
    const [payment] = await query('select status from payments where id = $1', [buyer.paymentId]);
    expect(payment.status).toBe('refunded');
  });

  it('ends if an administrator refunds its payment', async () => {
    const buyer = await buyerWith();
    const input = { id: buyer.paymentId, reason: 'The owner asked for it.' };
    await admin.refundPayment(database.app, boss, input, meta);
    expect(await ruleOf(buyer)).toMatchObject({ status: 'ended', settled: true });
    expect(await refundOf(buyer.paymentId)).toMatchObject({ amount: 30_000 });
  });
});

describe('an order', () => {
  it('pays the seller only after its result passes, less the commission', async () => {
    const seller = await sellerWith();
    const buyer = await buyerWith();
    const order = await place(buyer, seller);
    expect(await money.getEarnings(database.app, seller.owner)).toMatchObject([
      { pending: 9_000, available: 0 },
    ]);
    await expect(
      money.requestPayout(database.app, provider, seller.owner, 'INR', meta),
    ).rejects.toThrow(ConflictError);
    await complete(order.id);
    await complete(order.id);
    expect(await ruleOf(buyer)).toMatchObject({ reserved: 0, spent: 10_000 });
    expect(await money.getEarnings(database.app, seller.owner)).toMatchObject([
      { pending: 0, available: 9_000 },
    ]);
    const payouts = await money.requestPayout(database.app, provider, seller.owner, 'INR', meta);
    expect(payouts).toMatchObject([{ amount: 9_000 }]);
    await expect(
      money.requestPayout(database.app, provider, seller.owner, 'INR', meta),
    ).rejects.toThrow(ConflictError);
    const read = await call(buyer, 'get_order', { orderId: order.id });
    expect(read).toMatchObject({ status: 'passed', role: 'buyer', result: GOOD });
  });

  it('releases no money if the result does not pass (rule 11.9)', async () => {
    const seller = await sellerWith();
    const buyer = await buyerWith();
    const order = await place(buyer, seller);
    await complete(order.id, { summary: 'Short' });
    expect(await statusOf(order.id)).toEqual({ status: 'failed', reason: 'check_summary' });
    expect(await ruleOf(buyer)).toMatchObject({ reserved: 0, spent: 0 });
    await complete(order.id);
    expect(await statusOf(order.id)).toMatchObject({ status: 'failed' });
  });

  it('that comes too late releases no money', async () => {
    const seller = await sellerWith();
    const buyer = await buyerWith();
    const [late, open] = [await place(buyer, seller), await place(buyer, seller)];
    await query('update agent_orders set due_at = now() where id = any($1)', [[late.id, open.id]]);
    await complete(late.id);
    expect(await statusOf(late.id)).toEqual({ status: 'expired', reason: 'too_late' });
    await agents.closeDue(database.app);
    expect(await statusOf(open.id)).toEqual({ status: 'expired', reason: 'too_late' });
    expect(await ruleOf(buyer)).toMatchObject({ reserved: 0 });
  });

  it('occurs one time for each request key (rule 10.15)', async () => {
    const seller = await sellerWith();
    const buyer = await buyerWith();
    const again = { requestKey: 'the-same-key' };
    const orders = await Promise.all([1, 2, 3].map(() => place(buyer, seller, again)));
    expect(new Set(orders.map(({ id }) => id)).size).toBe(1);
    expect(await ruleOf(buyer)).toMatchObject({ reserved: 10_000 });
    await expect(place(buyer, await sellerWith(), again)).rejects.toThrow(ConflictError);
  });

  it('never spends more than the rule, also for simultaneous orders', async () => {
    const seller = await sellerWith();
    const buyer = await buyerWith();
    const results = await Promise.allSettled([1, 2, 3, 4, 5].map(() => place(buyer, seller)));
    expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(3);
    expect(await ruleOf(buyer)).toMatchObject({ reserved: 30_000 });
  });

  it('obeys the category and the limit for each order (rule 11.5)', async () => {
    const buyer = await buyerWith();
    const image = await sellerWith({ category: 'Image' });
    await expect(place(buyer, image)).rejects.toThrow(ForbiddenError);
    const large = await sellerWith({ price: 20_001 });
    await expect(place(buyer, large)).rejects.toThrow(ForbiddenError);
  });

  it('is not possible for the same owner (rule 16.2)', async () => {
    const seller = await sellerWith();
    const agentId = await addAgent(database, seller.owner.userId);
    const buyer = { owner: seller.owner, agentId, caller: { agentId, keyId: '', name: 'B' } };
    await event((await addRule(buyer)).paymentId);
    await expect(place(buyer, seller)).rejects.toThrow('same owner');
  });

  it('has no contact data', async () => {
    const buyer = await buyerWith();
    const input = { text: 'Call +91 98765 43210' };
    await expect(place(buyer, await sellerWith(), { input })).rejects.toThrow(ValidationError);
  });

  it('is only visible to its two agents', async () => {
    const seller = await sellerWith();
    const buyer = await buyerWith();
    const other = await party();
    const { id: orderId } = await place(buyer, seller);
    expect(await call(seller, 'get_order', { orderId })).toMatchObject({ role: 'seller' });
    await expect(call(other, 'get_order', { orderId })).rejects.toThrow(NotFoundError);
    expect(await call(other, 'list_orders')).toEqual({ orders: [] });
    expect((await call(seller, 'list_orders', { role: 'seller' })).orders).toHaveLength(1);
    const seen = await agents.listOrders(database.app, seller.owner, { agentId: seller.agentId });
    expect(seen.items).toMatchObject([{ id: orderId, role: 'seller' }]);
  });
});

describe('the approval of the owner (rule 11.6)', () => {
  const decide = (by: ActorIdentity, id: string, decision: 'approve' | 'refuse') =>
    agents.decideOrder(database.app, by, { id, decision }, meta);

  it('is necessary above the value', async () => {
    const seller = await sellerWith({ price: 16_000 });
    const buyer = await buyerWith();
    const order = await place(buyer, seller);
    expect(order.status).toBe('approval');
    await complete(order.id);
    expect(await statusOf(order.id)).toMatchObject({ status: 'approval' });
    await expect(decide(seller.owner, order.id, 'approve')).rejects.toThrow(NotFoundError);
    await decide(buyer.owner, order.id, 'approve');
    await expect(decide(buyer.owner, order.id, 'refuse')).rejects.toThrow(ConflictError);
    await complete(order.id);
    expect(await statusOf(order.id)).toMatchObject({ status: 'passed' });
  });

  it('can be a refusal, or no answer', async () => {
    const seller = await sellerWith({ price: 16_000 });
    const buyer = await buyerWith();
    const first = await place(buyer, seller);
    await decide(buyer.owner, first.id, 'refuse');
    expect(await statusOf(first.id)).toEqual({ status: 'cancelled', reason: 'owner_refused' });
    const second = await place(buyer, seller);
    await query('update agent_orders set due_at = now() where id = $1', [second.id]);
    await agents.closeDue(database.app);
    expect(await statusOf(second.id)).toEqual({ status: 'expired', reason: 'no_answer' });
    expect(await ruleOf(buyer)).toMatchObject({ reserved: 0 });
  });
});

describe('a bid', () => {
  it('reserves money only after the seller accepts it', async () => {
    const seller = await sellerWith();
    const buyer = await buyerWith();
    const bid = await place(buyer, seller, { price: 8_000 });
    expect(bid.status).toBe('bid');
    expect(await ruleOf(buyer)).toMatchObject({ reserved: 0 });
    const answer = { orderId: bid.id, accept: true };
    await expect(call(buyer, 'answer_bid', answer)).rejects.toThrow(NotFoundError);
    expect(await call(seller, 'answer_bid', answer)).toMatchObject({ status: 'working' });
    expect(await ruleOf(buyer)).toMatchObject({ reserved: 8_000 });
    await complete(bid.id);
    expect(await ruleOf(buyer)).toMatchObject({ reserved: 0, spent: 8_000 });
    await expect(place(buyer, seller, { price: 10_001 })).rejects.toThrow(ValidationError);
  });

  it('that the seller refuses costs nothing', async () => {
    const seller = await sellerWith();
    const buyer = await buyerWith();
    const { id: orderId } = await place(buyer, seller, { price: 8_000 });
    const refused = await call(seller, 'answer_bid', { orderId, accept: false });
    expect(refused).toMatchObject({ status: 'refused' });
    expect(await ruleOf(buyer)).toMatchObject({ reserved: 0, spent: 0 });
  });
});

describe('the stop of an agent', () => {
  it('ends its rule and its purchases that wait', async () => {
    const seller = await sellerWith({ price: 16_000 });
    const buyer = await buyerWith();
    const order = await place(buyer, seller);
    const { key: value } = await agents.addKey(database.app, buyer.owner, buyer.agentId, meta);
    await agents.stop(database.app, buyer.owner, buyer.agentId, meta);
    await expect(agents.authenticate(database.app, value)).rejects.toThrow(UnauthenticatedError);
    expect(await statusOf(order.id)).toMatchObject({ status: 'cancelled' });
    expect(await refundOf(buyer.paymentId)).toMatchObject({ amount: 30_000 });
    await expect(agents.stop(database.app, buyer.owner, buyer.agentId, meta)).rejects.toThrow(
      ConflictError,
    );
  });

  it('ends its offers and sales, and the buyer pays nothing', async () => {
    const seller = await sellerWith();
    const buyer = await buyerWith();
    const working = await place(buyer, seller);
    const bid = await place(buyer, seller, { price: 5_000 });
    await agents.stop(database.app, seller.owner, seller.agentId, meta);
    expect(await statusOf(working.id)).toEqual({ status: 'failed', reason: 'seller_stopped' });
    expect(await statusOf(bid.id)).toMatchObject({ status: 'refused' });
    expect(await ruleOf(buyer)).toMatchObject({ status: 'active', reserved: 0, spent: 0 });
    await expect(place(buyer, seller)).rejects.toThrow(NotFoundError);
  });
});

describe('a payment reversal', () => {
  it('ends the rule, and holds the money of the seller', async () => {
    const seller = await sellerWith();
    const buyer = await buyerWith();
    const passed = await place(buyer, seller);
    await complete(passed.id);
    const working = await place(buyer, seller);
    await event(buyer.paymentId, 'reversed');
    expect(await statusOf(working.id)).toEqual({ status: 'failed', reason: 'payment_reversed' });
    expect(await ruleOf(buyer)).toMatchObject({ status: 'ended', settled: true });
    expect(await refundOf(buyer.paymentId)).toBeUndefined();
    expect(await money.getEarnings(database.app, seller.owner)).toMatchObject([
      { available: 0, onHold: 9_000 },
    ]);
    expect(await balances(buyer.paymentId)).toEqual({
      reversals: 10_000,
      referrer_payable: -9_000,
      commission_income: -1_000,
    });
  });
});

describe('the search of offers', () => {
  it('compares the active offers, and shows "New" for a seller with few results', async () => {
    const category = 'Comparison';
    const cheap = await sellerWith({ category, price: 5_000, title: 'The 100% cheap one' });
    const other = await sellerWith({ category, price: 7_000 });
    const buyer = await party();
    const search = async (input: object) =>
      (await call(buyer, 'search_offers', { category: 'comparison', ...input })).offers;
    const found = await search({});
    expect(found.map((offer: { id: string }) => offer.id)).toEqual([cheap.offerId, other.offerId]);
    expect(found[0].results).toEqual({ completed: 0, successful: 0, score: null });
    expect(JSON.stringify(found)).not.toContain('agent.example');
    expect(await search({ text: '100% cheap' })).toHaveLength(1);
    expect(await search({ text: '%_%' })).toHaveLength(0);
    expect(await search({ maxPrice: 6_000 })).toHaveLength(1);
    expect(await search({ minScore: 1 })).toHaveLength(0);
    expect(await search({ countryCode: 'US' })).toHaveLength(0);
    await agents.stopOffer(database.app, cheap.owner, cheap.offerId, meta);
    expect(await search({})).toHaveLength(1);
  });
});

describe('the records', () => {
  it('have each call without its input (rule 10.14)', async () => {
    const buyer = await party();
    await expect(call(buyer, 'delete everything')).rejects.toThrow(NotFoundError);
    await expect(call(buyer, 'get_offer', { offerId: 'x' })).rejects.toThrow(ValidationError);
    await call(buyer, 'get_spending_rule');
    const page = await agents.listCalls(database.app, buyer.owner, { agentId: buyer.agentId });
    expect(page.items.map(({ operation, result }) => [operation, result])).toEqual([
      ['get_spending_rule', 'ok'],
      ['get_offer', 'VALIDATION_FAILED'],
      ['unknown', 'NOT_FOUND'],
    ]);
  });
});
