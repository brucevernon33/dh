import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Tx } from '../src/client.ts';
import { type ActorIdentity, withActor, withContext } from '../src/context.ts';
import {
  addPlan,
  addRole,
  addUser,
  createTestDatabase,
  type TestDatabase,
} from '../src/testing.ts';

let database: TestDatabase;
let author: string;
let referrer: string;
let superadmin: string;
let countryAdmin: string;
let priceId: string;

const DENIED = '42501';
const CHECK = '23514';
type Query = ReturnType<typeof sql>;
const as = (userId: string): ActorIdentity => ({ userId, authStrength: 'mfa' });
const rows = async (tx: Tx, query: Query) => (await tx.execute(query)).rows;
const run = (user: string, query: Query) =>
  withActor(database.app, as(user), (tx) => rows(tx, query));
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
const one = async (text: string, values: unknown[]) =>
  (await database.admin.query(text, values)).rows[0].id as string;

const addNeed = (status = 'published', authorId = author) =>
  one(
    `insert into needs (author_id, type, title, description, category, country_code, reward_type,
       success_fee, currency, success_conditions, ends_at, status, payment_confirmed_at)
     values ($1, 'service', 'A need', 'Text', 'Software', 'IN', 'success', 1000, 'INR', 'Done',
       now() + interval '30 days', $2, now()) returning id`,
    [authorId, status],
  );
const addReferral = async () =>
  one(
    `insert into referrals (need_id, referrer_id, country_code, status, source, candidate_key,
       expires_at, protected_until, consented_at)
     values ($1, $2, 'IN', 'consented', 'direct', $3, now() + interval '14 days',
       now() + interval '180 days', now()) returning id`,
    [await addNeed(), referrer, randomUUID()],
  );
const addPayment = (referralId: string, status: string) =>
  one(
    `insert into payments (user_id, kind, referral_id, price_id, country_code, amount, currency,
       status, provider, expires_at) values ($1, 'reward', $2, $3, 'IN', 1000, 'INR', $4, 'test',
       now()) returning id`,
    [author, referralId, priceId, status],
  );

beforeAll(async () => {
  database = await createTestDatabase();
  author = await addUser(database);
  referrer = await addUser(database);
  superadmin = await addUser(database);
  countryAdmin = await addUser(database);
  await addRole(database, superadmin, 'global_superadmin');
  await addRole(database, countryAdmin, 'country_superadmin', 'IN');
  priceId = (await database.admin.query(`select id from country_prices where country_code = 'IN'`))
    .rows[0].id;
});
afterAll(() => database.drop());

describe('the ledger', () => {
  const entry = (transaction: string, account: string, amount: number) => sql`
    insert into ledger_entries (transaction_id, account, country_code, amount, currency)
    values (${transaction}, ${account}, 'IN', ${amount}, 'INR')`;

  it('accepts only a transaction that adds to zero', async () => {
    const add = (second: number) =>
      withContext(database.app, 'system', async (tx) => {
        const transaction = randomUUID();
        await tx.execute(entry(transaction, 'provider', 100));
        await tx.execute(entry(transaction, 'held_rewards', second));
      });
    await add(-100);
    expect(await code(add(-99))).toBe(CHECK);
  });

  it('refuses a change, also by the owner of the table', async () => {
    expect(await code(system(sql`update ledger_entries set amount = 1`))).toBe(DENIED);
    expect(await code(system(sql`delete from ledger_entries`))).toBe(DENIED);
    expect(await code(database.admin.query('update ledger_entries set amount = 1'))).toBe(DENIED);
  });
});

describe('money rows', () => {
  it('come only from the system context', async () => {
    const referralId = await addReferral();
    const paymentId = await addPayment(referralId, 'paid');
    for (const query of [
      sql`insert into payments (user_id, kind, price_id, country_code, amount, currency, provider,
        expires_at) values (${author}, 'plan', ${priceId}, 'IN', 500, 'INR', 'test', now())`,
      sql`insert into subscriptions (user_id, payment_id, country_code, starts_at, ends_at)
        values (${author}, ${paymentId}, 'IN', now(), now() + interval '1 year')`,
      sql`insert into rewards (referral_id, payment_id, user_id, kind, country_code, amount,
        commission, currency) values (${referralId}, ${paymentId}, ${author}, 'success', 'IN', 1000,
        100, 'INR')`,
      sql`insert into payouts (user_id, country_code, amount, currency, provider)
        values (${author}, 'IN', 1, 'INR', 'test')`,
    ]) {
      for (const user of [author, superadmin]) expect(await code(run(user, query))).toBe(DENIED);
    }
    expect(await run(author, sql`update payments set status = 'paid' returning id`)).toEqual([]);
  });

  it('are visible to their person and to the administrators of the country', async () => {
    const id = await addPayment(await addReferral(), 'paid');
    const seen = async (user: string) =>
      (await run(user, sql`select 1 from payments where id = ${id}`)).length;
    const usaAdmin = await addUser(database);
    await addRole(database, usaAdmin, 'admin', 'US');
    expect(await seen(author)).toBe(1);
    expect(await seen(countryAdmin)).toBe(1);
    expect(await seen(referrer)).toBe(0);
    expect(await seen(usaAdmin)).toBe(0);
  });
});

describe('a referral', () => {
  const accept = (id: string) =>
    sql`update referrals set status = 'accepted', accepted_at = now() where id = ${id}`;

  it('is accepted only by the system and only after a payment (rule 7.3)', async () => {
    const id = await addReferral();
    expect(await code(run(author, accept(id)))).toBe(DENIED);
    expect(await code(system(accept(id)))).toBe(DENIED);
    const payment = await addPayment(id, 'pending');
    expect(await code(system(accept(id)))).toBe(DENIED);
    await database.admin.query(`update payments set status = 'paid' where id = $1`, [payment]);
    expect(await code(run(author, accept(id)))).toBe(DENIED);
    expect(await code(system(accept(id)))).toBe('no error');
  });

  it('needs a plan, also for a link (rules 21.1.7 and 21.2.1)', async () => {
    const need = await addNeed();
    const user = await addUser(database);
    const refer = () =>
      run(
        user,
        sql`insert into referrals (need_id, referrer_id, country_code, status, source, candidate_key,
          expires_at, protected_until) values (${need}, ${user}, 'IN', 'sent', 'direct',
          ${randomUUID()}, now(), now())`,
      );
    const link = () =>
      run(
        user,
        sql`insert into referral_links (need_id, referrer_id, code)
          values (${need}, ${user}, ${randomUUID()})`,
      );
    expect([await code(refer()), await code(link())]).toEqual([DENIED, DENIED]);
    const plan = await addPlan(database, user);
    expect([await code(refer()), await code(link())]).toEqual(['no error', 'no error']);
    const setEnd = (days: number) =>
      database.admin.query(
        `update subscriptions set starts_at = now() - interval '1 year',
          ends_at = now() - make_interval(days => $2) where id = $1`,
        [plan, days],
      );
    await setEnd(2);
    expect(await code(refer())).toBe('no error');
    await setEnd(4);
    expect(await code(refer())).toBe(DENIED);
  });
});

describe('a need', () => {
  const publish = (id: string) => sql`update needs set status = 'published' where id = ${id}`;
  const free = (user: string, need: string, key: string = randomUUID()) =>
    sql`insert into free_actions (user_id, need_id, email_key) values (${user}, ${need}, ${key})`;

  it('goes public with a plan or with the one free action (rule 21.6)', async () => {
    const user = await addUser(database);
    const [first, second] = [await addNeed('draft', user), await addNeed('draft', user)];
    expect(await code(run(user, publish(first)))).toBe(DENIED);
    expect(await code(run(author, free(author, first)))).toBe(DENIED);
    await run(user, free(user, first, 'same-person'));
    await run(user, publish(first));
    expect(await code(run(user, free(user, second)))).toBe('23505');
    expect(await code(run(user, publish(second)))).toBe(DENIED);
    const again = await addUser(database);
    const need = await addNeed('draft', again);
    expect(await code(run(again, free(again, need, 'same-person')))).toBe('23505');
    await addPlan(database, again);
    await run(again, publish(need));
  });
});

describe('a price', () => {
  const add = (price: number, status: string, by: string | null, approver: string | null) =>
    system(sql`insert into country_prices (country_code, plan_price, commission_bps, tax_bps,
      starts_at, status, reason, proposed_by, approved_by) values ('IN', ${price}, 1000, 1800, now(),
      ${status}, 'A test', ${by}, ${approver})`);

  it('needs a second person and must be between the limits', async () => {
    expect(await code(add(900, 'approved', superadmin, superadmin))).toBe(CHECK);
    expect(await code(add(900, 'approved', superadmin, countryAdmin))).toBe('no error');
    expect(await code(add(499, 'proposed', superadmin, null))).toBe(CHECK);
    expect(await code(add(1_000_001, 'proposed', superadmin, null))).toBe(CHECK);
  });

  it('has limits that only a global superadmin can change (rule 22.6)', async () => {
    const change = sql`update countries set max_plan_price = 2000000 where code = 'IN'`;
    expect(await code(run(countryAdmin, change))).toBe(DENIED);
    expect(await code(run(superadmin, change))).toBe('no error');
  });

  it('is public after the approval', async () => {
    const seen = await database.app.execute(
      sql`select distinct status from country_prices where country_code = 'IN'`,
    );
    expect(seen.rows).toEqual([{ status: 'approved' }]);
  });
});
