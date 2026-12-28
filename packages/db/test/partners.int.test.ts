import { type SQL, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withActor, withContext } from '../src/index.ts';
import {
  addPartner,
  addPlan,
  addRole,
  addUser,
  createTestDatabase,
  type TestDatabase,
} from '../src/testing.ts';

let database: TestDatabase;
let owner: string;
let person: string;
let requester: string;
let india: string;
let india2: string;
let america: string;
let first: string;
let second: string;
let test: string;
let otherTest: string;
let tester: string;
let otherTester: string;
let need: string;
const DENIED = '42501';

const query = async (text: string, values: unknown[] = []) =>
  (await database.admin.query(text, values)).rows;
const as = (userId: string, statement: SQL, partnerId?: string) =>
  withActor(
    database.app,
    { userId, authStrength: 'mfa', ...(partnerId && { partnerId }) },
    async (tx) => (await tx.execute(statement)).rows,
  );
const code = async (work: Promise<unknown>) => {
  try {
    await work;
  } catch (error) {
    return ((error as Error).cause as { code?: string } | undefined)?.code ?? String(error);
  }
  return 'no error';
};
const addNeed = async (author: string) =>
  (
    await query(
      `insert into needs (author_id, type, title, description, category, country_code, reward_type,
         accepted_fee, currency, success_conditions, ends_at, status, payment_confirmed_at)
       values ($1, 'service', 'A title', 'A description', 'work', 'IN', 'accepted', 500, 'INR',
         'A condition', now() + interval '9 days', 'published', now()) returning id`,
      [author],
    )
  )[0].id as string;
let keys = 0;
const refer = (referrerId: string, needId: string, partnerId: string | null) => {
  keys += 1;
  return sql`insert into referrals (need_id, referrer_id, country_code, status, source, partner_id,
      candidate_key, expires_at, protected_until)
    values (${needId}, ${referrerId}, 'IN', 'sent', 'direct', ${partnerId}, ${`key-${keys}`},
      now() + interval '9 days', now() + interval '9 days') returning id`;
};
const addClient = (partnerId: string, name: string) =>
  sql`select app.add_partner_client(uuidv7(), ${partnerId}, ${name}, 'hash', 'Client',
    array['https://partner.example/back'], array['needs:read'])`;

beforeAll(async () => {
  database = await createTestDatabase();
  [owner, person, requester, india, india2] = (await Promise.all(
    Array.from({ length: 5 }, () => addUser(database)),
  )) as [string, string, string, string, string];
  america = await addUser(database, { countryCode: 'US' });
  await addRole(database, india, 'country_superadmin', 'IN');
  await addRole(database, india2, 'country_superadmin', 'IN');
  await addRole(database, america, 'country_superadmin', 'US');
  await addPlan(database, person);
  first = await addPartner(database, owner);
  second = await addPartner(database, await addUser(database));
  test = await addPartner(database, owner, { mode: 'test' });
  otherTest = await addPartner(database, owner, { mode: 'test' });
  tester = await addUser(database, { testPartnerId: test });
  otherTester = await addUser(database, { testPartnerId: otherTest });
  need = await addNeed(requester);
});
afterAll(() => database.drop());

describe('a partner', () => {
  const add = (by: string, status = 'waiting', country = 'IN') =>
    sql`insert into partners (name, website, country_code, owner_id, mode, status)
        values ('P', 'https://p.example', ${country}, ${by}, 'live', ${status}) returning id`;

  it('starts in the state waiting, for the person who asks, in their country', async () => {
    expect(await as(person, add(person))).toHaveLength(1);
    expect(await code(as(person, add(person, 'active')))).toBe(DENIED);
    expect(await code(as(person, add(owner)))).toBe(DENIED);
    expect(await code(as(person, add(person, 'waiting', 'US')))).toBe(DENIED);
    expect(await code(as(tester, add(tester)))).toBe(DENIED);
  });

  it('shows only to its owner and the administrators of its country', async () => {
    const see = async (by: string) =>
      (await as(by, sql`select 1 from partners where id = ${first}`)).length;
    expect(await Promise.all([owner, india, person, america].map(see))).toEqual([1, 1, 0, 0]);
  });

  it('gets a decision only from an administrator who is not its owner', async () => {
    const own = await addPartner(database, india, { status: 'waiting' });
    const decide = (by: string) =>
      as(
        by,
        sql`update partners set status = 'active', decided_by = ${by}, decided_at = now()
            where id = ${own} returning id`,
      );
    for (const by of [india, person, america]) expect(await decide(by)).toHaveLength(0);
    expect(await decide(india2)).toHaveLength(1);
  });
});

describe('a client', () => {
  const setState = (by: string, name: string, state: string) =>
    as(
      by,
      sql`update partner_clients set status = ${state}, decided_by = ${by}
          where client_id = ${name} returning id`,
    );
  const isOff = async (name: string) =>
    (await query('select disabled from oauth_clients where client_id = $1', [name]))[0].disabled;

  it('is off until an administrator approves it, and after its partner stops', async () => {
    const partner = await addPartner(database, owner);
    expect(await code(as(person, addClient(partner, 'c1')))).toBe(DENIED);
    await as(owner, addClient(partner, 'c1'));
    expect(await isOff('c1')).toBe(true);
    expect(await code(setState(owner, 'c1', 'active'))).toBe(DENIED);
    expect(await setState(india, 'c1', 'active')).toHaveLength(1);
    expect(await isOff('c1')).toBe(false);
    await query(`update partners set status = 'stopped' where id = $1`, [partner]);
    expect(await isOff('c1')).toBe(true);
  });

  it('cannot get its approval from an administrator who owns the partner', async () => {
    const partner = await addPartner(database, india);
    await as(india, addClient(partner, 'c2'));
    expect(await code(setState(india, 'c2', 'active'))).toBe(DENIED);
    expect(await setState(india, 'c2', 'stopped')).toHaveLength(1);
    // A stopped client never starts again.
    expect(await code(setState(india2, 'c2', 'active'))).toBe(DENIED);
  });

  it('keeps no refresh token after its stop', async () => {
    const partner = await addPartner(database, owner);
    await as(owner, addClient(partner, 'c3'));
    await setState(india, 'c3', 'active');
    await query(
      `insert into oauth_refresh_tokens (token, client_id, user_id, expires_at, scopes)
       values ('t3', 'c3', $1, now() + interval '1 day', '{}')`,
      [person],
    );
    await setState(owner, 'c3', 'stopped');
    expect(await query(`select 1 from oauth_refresh_tokens where client_id = 'c3'`)).toEqual([]);
  });

  it('shows its secret only to the identity context', async () => {
    const read = sql`select 1 from oauth_clients`;
    expect(await as(owner, read)).toHaveLength(0);
    expect(await as(india, read)).toHaveLength(0);
    const rows = await withContext(database.app, 'system', (tx) => tx.execute(read));
    expect(rows.rows).toHaveLength(0);
    expect((await database.identity.execute(read)).rows.length).toBeGreaterThan(0);
  });
});

describe('a commission share', () => {
  it('needs a second administrator', async () => {
    const propose = (by: string) =>
      as(
        by,
        sql`insert into partner_shares (partner_id, share_bps, reason, proposed_by)
            values (${first}, 2000, 'Agreement', ${by}) returning id`,
      );
    expect(await code(propose(owner))).toBe(DENIED);
    expect(await code(propose(america))).toBe(DENIED);
    const [row] = await propose(india);
    const approve = (by: string) =>
      as(
        by,
        sql`update partner_shares set status = 'approved', approved_by = ${by},
            approved_at = now() where id = ${row?.id} returning id`,
      );
    expect(await approve(owner)).toHaveLength(0);
    expect(await code(approve(india))).toBe('23514');
    expect(await approve(india2)).toHaveLength(1);
    // An approved row cannot change.
    expect(await approve(india2)).toHaveLength(0);
  });
});

describe('the referrals of a partner', () => {
  it('must have the partner of the transaction', async () => {
    expect(await as(person, refer(person, need, first), first)).toHaveLength(1);
    expect(await code(as(person, refer(person, need, second), first))).toBe(DENIED);
    expect(await code(as(person, refer(person, need, null), first))).toBe(DENIED);
    expect(await code(as(person, refer(person, need, first)))).toBe(DENIED);
  });

  it('do not show to a different partner', async () => {
    const [row] = await as(person, refer(person, need, second), second);
    const see = async (by: string, partnerId?: string) =>
      (await as(by, sql`select 1 from referrals where id = ${row?.id}`, partnerId)).length;
    expect(await see(person)).toBe(1);
    expect(await see(person, second)).toBe(1);
    expect(await see(person, first)).toBe(0);
    // The requester must answer it, with each partner.
    expect(await see(requester, first)).toBe(1);
  });

  it('are not possible for a stopped partner or a test partner with a live person', async () => {
    const stopped = await addPartner(database, owner, { status: 'stopped' });
    expect(await code(as(person, refer(person, need, stopped), stopped))).toBe(DENIED);
    expect(await code(as(person, refer(person, need, test), test))).toBe(DENIED);
  });
});

describe('test data', () => {
  const see = async (by: string, id: string) =>
    (await as(by, sql`select 1 from needs where id = ${id}`)).length;

  it('is separate from live data and from a different test partner', async () => {
    const testNeed = await addNeed(tester);
    expect(await see(tester, testNeed)).toBe(1);
    expect(await see(person, testNeed)).toBe(0);
    expect(await see(otherTester, testNeed)).toBe(0);
    expect(await see(tester, need)).toBe(0);
    expect(await code(as(person, refer(person, testNeed, null)))).toBe(DENIED);
    expect(await code(as(tester, refer(tester, need, test), test))).toBe(DENIED);
  });

  it('cannot become live data', async () => {
    const change = `update users set test_partner_id = null where id = $1`;
    await expect(query(change, [tester])).rejects.toMatchObject({ code: DENIED });
    await expect(addUser(database, { testPartnerId: first })).rejects.toMatchObject({
      code: '23514',
    });
  });

  it('moves no money and gives no role', async () => {
    await expect(addPlan(database, tester)).rejects.toMatchObject({ code: DENIED });
    await expect(addRole(database, tester, 'moderator')).rejects.toMatchObject({ code: DENIED });
    const [plan] = await as(tester, sql`select app.has_plan(${tester}) as ok`);
    expect(plan).toEqual({ ok: true });
  });
});

describe('webhooks, calls and keys', () => {
  it('show only to the owner and the administrators', async () => {
    const add = (partnerId: string) =>
      sql`insert into webhooks (partner_id, url, secret)
          values (${partnerId}, 'https://p.example/hook', 'v1.x') returning id`;
    expect(await code(as(person, add(first)))).toBe(DENIED);
    expect(await as(owner, add(first))).toHaveLength(1);
    const see = async (by: string) => (await as(by, sql`select 1 from webhooks`)).length;
    expect(await Promise.all([owner, india, person, america].map(see))).toEqual([1, 1, 0, 0]);
  });

  it('a key belongs to one person and one partner', async () => {
    const add = (user: string, partner: string) =>
      sql`insert into idempotency_keys (user_id, partner_id, key, request_hash, result_id, expires_at)
          values (${user}, ${partner}, 'k', 'h', uuidv7(), now() + interval '1 day') returning key`;
    expect(await as(person, add(person, first), first)).toHaveLength(1);
    expect(await code(as(person, add(person, second), first))).toBe(DENIED);
    const see = async (by: string, partner: string) =>
      (await as(by, sql`select 1 from idempotency_keys`, partner)).length;
    expect(await see(person, first)).toBe(1);
    expect(await see(person, second)).toBe(0);
    expect(await see(requester, first)).toBe(0);
  });
});

it('a suspended person keeps no token', async () => {
  const user = await addUser(database);
  await as(owner, addClient(first, 'c4'));
  await query(
    `insert into oauth_refresh_tokens (token, client_id, user_id, expires_at, scopes)
     values ('t4', 'c4', $1, now() + interval '1 day', '{}')`,
    [user],
  );
  await query(`update users set status = 'suspended' where id = $1`, [user]);
  expect(await query('select 1 from oauth_refresh_tokens where user_id = $1', [user])).toEqual([]);
});
