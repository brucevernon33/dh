import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Tx } from '../src/client.ts';
import { type ActorIdentity, withActor, withContext } from '../src/context.ts';
import {
  addAgent,
  addPartner,
  addRole,
  addUser,
  createTestDatabase,
  type TestDatabase,
} from '../src/testing.ts';

let database: TestDatabase;
let buyerOwner: string;
let sellerOwner: string;
let other: string;
let admin: string;
let seller: string;
let offerId: string;
let priceId: string;

const DENIED = '42501';
const CHECK = '23514';
const UNIQUE = '23505';
type Query = ReturnType<typeof sql>;
const as = (userId: string, partnerId?: string): ActorIdentity => ({
  userId,
  authStrength: 'mfa',
  ...(partnerId && { partnerId }),
});
const rows = async (tx: Tx, query: Query) => (await tx.execute(query)).rows;
const run = (identity: ActorIdentity, query: Query) =>
  withActor(database.app, identity, (tx) => rows(tx, query));
const system = (query: Query) => withContext(database.app, 'system', (tx) => rows(tx, query));
const code = async (work: Promise<unknown>) => {
  try {
    await work;
  } catch (error) {
    const cause = ((error as Error).cause ?? error) as { code?: string };
    return cause.code ?? String(error);
  }
  return 'no error';
};
const idOf = (found: Record<string, unknown>[]) => found[0]?.id as string;

type RuleValues = { orderLimit?: number; total?: number; approvalAbove?: number; isPaid?: boolean };
type Rule = { id: string; agentId: string };
async function addRule(values: RuleValues = {}): Promise<Rule> {
  const { orderLimit = 1000, total = 2000, approvalAbove = 1000, isPaid = true } = values;
  const agentId = await addAgent(database, buyerOwner);
  const id = idOf(
    await system(sql`insert into agent_rules (agent_id, user_id, country_code, price_id, categories,
        order_limit, total, approval_above, currency, ends_at)
      values (${agentId}, ${buyerOwner}, 'IN', ${priceId}, '{Text}', ${orderLimit}, ${total},
        ${approvalAbove}, 'INR', now() + interval '10 days') returning id`),
  );
  if (isPaid) {
    await pay(id, total);
    await activate(id);
  }
  return { id, agentId };
}
const pay = (ruleId: string, amount: number) =>
  system(sql`insert into payments (user_id, kind, rule_id, price_id, country_code, amount, currency,
      provider, status, expires_at, paid_at)
    values (${buyerOwner}, 'agent_budget', ${ruleId}, ${priceId}, 'IN', ${amount}, 'INR', 'test',
      'paid', now(), now())`);
const activate = (id: string) =>
  system(sql`update agent_rules set status = 'active' where id = ${id}`);

let key = 0;
type OrderValues = {
  price?: number;
  status?: string;
  sellerAgentId?: string;
  sellerUserId?: string;
  offer?: string;
};
async function order(rule: Rule, values: OrderValues = {}): Promise<string> {
  key += 1;
  const { price = 1000, status = 'working', offer = offerId } = values;
  return idOf(
    await system(sql`insert into agent_orders (offer_id, rule_id, buyer_agent_id, seller_agent_id,
        seller_user_id, country_code, price, commission, currency, status, request_key, input, due_at)
      values (${offer}, ${rule.id}, ${rule.agentId}, ${values.sellerAgentId ?? seller},
        ${values.sellerUserId ?? sellerOwner}, 'IN', ${price}, 10, 'INR', ${status},
        ${`key-${key}`}, '{}', now()) returning id`),
  );
}
const move = (id: string, status: string) => {
  const isOpen = ['bid', 'approval', 'working'].includes(status);
  return system(sql`update agent_orders set status = ${status},
    ended_at = ${isOpen ? null : sql`now()`} where id = ${id}`);
};
const money = async ({ id }: Rule) =>
  (await system(sql`select reserved::int, spent::int from agent_rules where id = ${id}`))[0];

beforeAll(async () => {
  database = await createTestDatabase();
  [buyerOwner, sellerOwner, other, admin] = (await Promise.all(
    [1, 2, 3, 4].map(() => addUser(database)),
  )) as [string, string, string, string];
  await addRole(database, admin, 'country_superadmin', 'IN');
  const { rows: prices } = await database.admin.query(
    `select id from country_prices where country_code = 'IN'`,
  );
  priceId = prices[0].id;
  seller = await addAgent(database, sellerOwner, { isSeller: true });
  offerId = idOf(
    await system(sql`insert into agent_offers (agent_id, country_code, title, description, category,
        limits, price, currency, time_limit_minutes, checks)
      values (${seller}, 'IN', 'A text', 'A text', 'text', 'None', 1000, 'INR', 60,
        '[{"field":"text","kind":"text"}]') returning id`),
  );
});
afterAll(() => database.drop());

describe('the agent tables', () => {
  it('get no change from a person, also from the owner', async () => {
    const rule = await addRule();
    await order(rule);
    const insert = sql`insert into agent_keys (agent_id, key_hash, hint)
      values (${rule.agentId}, 'hash', 'abcd')`;
    expect(await code(run(as(buyerOwner), insert))).toBe(DENIED);
    for (const change of [
      sql`update agents set status = 'stopped', stopped_at = now() returning id`,
      sql`update agent_rules set status = 'ended', ended_at = now() returning id`,
      sql`update agent_orders set approved_by = ${buyerOwner} returning id`,
    ]) {
      expect(await run(as(buyerOwner), change)).toEqual([]);
    }
    expect(await code(system(sql`delete from agent_orders`))).toBe(DENIED);
  });

  it('show the rows only to the two owners and an administrator', async () => {
    const rule = await addRule();
    const orderId = await order(rule);
    await system(sql`insert into agent_keys (agent_id, key_hash, hint)
      values (${rule.agentId}, ${rule.agentId}, 'abcd')`);
    const count = async (identity: ActorIdentity, query: Query) =>
      (await run(identity, query)).length;
    const agent = sql`select id from agents where id = ${rule.agentId}`;
    const keys = sql`select id from agent_keys where agent_id = ${rule.agentId}`;
    const rules = sql`select id from agent_rules where id = ${rule.id}`;
    const orders = sql`select id from agent_orders where id = ${orderId}`;
    const partnerId = await addPartner(database, buyerOwner);
    for (const [query, visible] of [
      [agent, { owner: 1, seller: 0, admin: 1 }],
      [keys, { owner: 1, seller: 0, admin: 0 }],
      [rules, { owner: 1, seller: 0, admin: 1 }],
      [orders, { owner: 1, seller: 1, admin: 1 }],
    ] as const) {
      expect(await count(as(buyerOwner), query)).toBe(visible.owner);
      expect(await count(as(sellerOwner), query)).toBe(visible.seller);
      expect(await count(as(admin), query)).toBe(visible.admin);
      expect(await count(as(other), query)).toBe(0);
      expect(await count(as(buyerOwner, partnerId), query)).toBe(0);
    }
  });

  it('show an active offer to each person, but not after the stop of the agent', async () => {
    const owner = await addUser(database);
    const agentId = await addAgent(database, owner, { isSeller: true });
    await system(sql`insert into agent_offers (agent_id, country_code, title, description, category,
        limits, price, currency, time_limit_minutes, checks)
      values (${agentId}, 'IN', 'A', 'A', 'Text', 'None', 10, 'INR', 60, '[{}]')`);
    const read = sql`select id from agent_offers where agent_id = ${agentId}`;
    expect(await run(as(other), read)).toHaveLength(1);
    await system(
      sql`update agents set status = 'stopped', stopped_at = now() where id = ${agentId}`,
    );
    expect(await run(as(other), read)).toEqual([]);
    expect(await run(as(owner), read)).toHaveLength(1);
    const start = sql`update agents set status = 'active', stopped_at = null where id = ${agentId}`;
    expect(await code(system(start))).toBe(DENIED);
  });
});

describe('an agent', () => {
  const insert = (userId: string, organisationId: string | null = null) =>
    system(sql`insert into agents (user_id, organisation_id, country_code, name, description)
      values (${userId}, ${organisationId}, 'IN', 'A', 'A') returning id`);

  it('needs a person with a verified phone number (rule 11.1)', async () => {
    expect(await code(insert(other))).toBe(DENIED);
    expect(await code(insert(buyerOwner))).toBe('no error');
  });

  it('needs a verified organisation, and its owner or administrator', async () => {
    const add = async (status: string, role: string) => {
      const { rows: added } = await database.admin.query(
        `insert into organisations (name, country_code, verification_status)
         values ('Organisation', 'IN', $1) returning id`,
        [status],
      );
      await database.admin.query(
        'insert into organisation_members (organisation_id, user_id, role) values ($1, $2, $3)',
        [added[0].id, buyerOwner, role],
      );
      return added[0].id as string;
    };
    expect(await code(insert(buyerOwner, await add('unverified', 'owner')))).toBe(DENIED);
    expect(await code(insert(buyerOwner, await add('verified', 'viewer')))).toBe(DENIED);
    expect(await code(insert(buyerOwner, await add('verified', 'owner')))).toBe('no error');
  });

  it('cannot sell before it passed a test (rule 11.3)', async () => {
    const agentId = await addAgent(database, sellerOwner, { endpointUrl: 'https://a.example' });
    const pass = sql`update agents set test_status = 'passed' where id = ${agentId}`;
    expect(await code(system(pass))).toBe(DENIED);
    const offer = sql`insert into agent_offers (agent_id, country_code, title, description, category,
        limits, price, currency, time_limit_minutes, checks)
      values (${agentId}, 'IN', 'A', 'A', 'Text', 'None', 10, 'INR', 60, '[{}]')`;
    expect(await code(system(offer))).toBe(DENIED);
  });
});

describe('a spending rule', () => {
  it('starts only after the payment of its full total (rule 10.13)', async () => {
    const rule = await addRule({ isPaid: false });
    expect(await code(order(rule))).toBe(CHECK);
    expect(await code(activate(rule.id))).toBe(DENIED);
    await pay(rule.id, 1999);
    expect(await code(activate(rule.id))).toBe(DENIED);
    await pay(rule.id, 2000);
    expect(await code(activate(rule.id))).toBe('no error');
  });

  it('refuses a change of its counters from the core', async () => {
    const rule = await addRule();
    const change = sql`update agent_rules set spent = 0, reserved = 0 where id = ${rule.id}`;
    expect(await code(system(change))).toBe(DENIED);
  });

  it('is the only open rule of its agent', async () => {
    const rule = await addRule();
    const second = sql`insert into agent_rules (agent_id, user_id, country_code, price_id,
        categories, order_limit, total, approval_above, currency, ends_at)
      values (${rule.agentId}, ${buyerOwner}, 'IN', ${priceId}, '{Text}', 1, 1, 1, 'INR', now())`;
    expect(await code(system(second))).toBe(UNIQUE);
  });

  it('never permits more than its total, also for simultaneous orders', async () => {
    const rule = await addRule({ total: 2000 });
    const results = await Promise.all([1, 2, 3, 4].map(() => code(order(rule))));
    expect(results.sort()).toEqual([CHECK, CHECK, 'no error', 'no error']);
    expect(await money(rule)).toEqual({ reserved: 2000, spent: 0 });
  });

  it('refuses a price above the limit, a different category and the end of the rule', async () => {
    expect(await code(order(await addRule({ orderLimit: 999 })))).toBe(CHECK);
    const rule = await addRule();
    await database.admin.query(`update agent_rules set categories = '{Image}' where id = $1`, [
      rule.id,
    ]);
    expect(await code(order(rule))).toBe(CHECK);
    const late = await addRule();
    await database.admin.query('update agent_rules set ends_at = now() where id = $1', [late.id]);
    expect(await code(order(late))).toBe(CHECK);
  });

  it('cannot start again after its end', async () => {
    const rule = await addRule();
    await system(sql`update agent_rules set status = 'ended', ended_at = now()
      where id = ${rule.id}`);
    expect(await code(order(rule))).toBe(CHECK);
    expect(await code(activate(rule.id))).toBe(DENIED);
  });
});

describe('an order', () => {
  it('counts its price one time, and gives it back after a failure', async () => {
    const rule = await addRule();
    const id = await order(rule);
    expect(await money(rule)).toEqual({ reserved: 1000, spent: 0 });
    await move(id, 'failed');
    expect(await money(rule)).toEqual({ reserved: 0, spent: 0 });
    expect(await code(move(id, 'working'))).toBe(DENIED);
    const second = await order(rule);
    expect(await code(move(second, 'passed'))).toBe(CHECK);
    await system(sql`update agent_orders set result = '{}' where id = ${second}`);
    await move(second, 'passed');
    expect(await money(rule)).toEqual({ reserved: 0, spent: 1000 });
  });

  it('above the approval value waits for the owner (rule 11.6)', async () => {
    const rule = await addRule({ approvalAbove: 500 });
    expect(await code(order(rule))).toBe(DENIED);
    const id = await order(rule, { status: 'approval' });
    expect(await code(move(id, 'working'))).toBe(DENIED);
    await system(sql`update agent_orders set approved_by = ${buyerOwner} where id = ${id}`);
    expect(await code(move(id, 'working'))).toBe('no error');
    expect(await money(rule)).toEqual({ reserved: 1000, spent: 0 });
  });

  it('has the price of the offer, but a bid can be lower', async () => {
    const rule = await addRule();
    expect(await code(order(rule, { price: 900 }))).toBe(CHECK);
    expect(await code(order(rule, { price: 1001, status: 'bid' }))).toBe(CHECK);
    const id = await order(rule, { price: 900, status: 'bid' });
    expect(await money(rule)).toEqual({ reserved: 0, spent: 0 });
    await move(id, 'working');
    expect(await money(rule)).toEqual({ reserved: 900, spent: 0 });
  });

  it('is not possible between linked agents (rule 16.2)', async () => {
    const rule = await addRule();
    const { rows: found } = await database.admin.query(
      `insert into organisations (name, country_code, verification_status)
       values ('Common', 'IN', 'verified') returning id`,
    );
    await database.admin.query(
      `insert into organisation_members (organisation_id, user_id, role)
       values ($1, $2, 'owner'), ($1, $3, 'viewer')`,
      [found[0].id, sellerOwner, buyerOwner],
    );
    await database.admin.query('update agents set organisation_id = $2 where id = $1', [
      seller,
      found[0].id,
    ]);
    expect(await code(order(rule))).toBe(DENIED);
    await database.admin.query('update agents set organisation_id = null where id = $1', [seller]);
    expect(await code(order(rule))).toBe('no error');
  });

  it('is not possible if an owner has no plan or is suspended', async () => {
    const rule = await addRule();
    const change = (text: string) => database.admin.query(text, [sellerOwner]);
    await change('update subscriptions set stopped_at = now() where user_id = $1');
    expect(await code(order(rule))).toBe(DENIED);
    await change('update subscriptions set stopped_at = null where user_id = $1');
    await change(`update users set status = 'suspended' where id = $1`);
    expect(await code(order(rule))).toBe(DENIED);
    await change(`update users set status = 'active' where id = $1`);
    expect(await code(order(rule))).toBe('no error');
  });

  it('gives the money only to the owner of the seller', async () => {
    expect(await code(order(await addRule(), { sellerUserId: other }))).toBe(CHECK);
  });
});
