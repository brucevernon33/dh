import { type SQL, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withActor, withContext } from '../src/index.ts';
import { addRole, addUser, createTestDatabase, type TestDatabase } from '../src/testing.ts';

let database: TestDatabase;
let author: string;
let referrer: string;
let stranger: string;
let admin: string;
const query = async (text: string, values: unknown[] = []) =>
  (await database.admin.query(text, values)).rows;
const as = (userId: string, statement: SQL) =>
  withActor(database.app, { userId, authStrength: 'mfa' }, async (tx) => {
    return (await tx.execute(statement)).rows;
  });
const system = (statement: SQL) =>
  withContext(database.app, 'system', async (tx) => (await tx.execute(statement)).rows);

const DENIED = '42501';
const DUPLICATE = '23505';
/** The database code of the error. A different fault, for example a missing table, does not agree. */
const code = async (work: Promise<unknown>) => {
  try {
    await work;
  } catch (error) {
    return ((error as Error).cause as { code?: string } | undefined)?.code ?? String(error);
  }
  return 'no error';
};

async function addReferral(options: {
  status: string;
  paid: boolean;
  payment?: 'paid' | 'pending' | 'reversed';
}): Promise<string> {
  const [need] = await query(
    `insert into needs (author_id, type, title, description, category, country_code, reward_type,
       success_fee, currency, success_conditions, ends_at, status, payment_confirmed_at)
     values ($1, 'service', 'A need', 'A description', 'Software', 'IN', 'success', 50000, 'INR',
       'Signed', now() + interval '9 days', 'published', now()) returning id`,
    [author],
  );
  const [referral] = await query(
    `insert into referrals (need_id, referrer_id, country_code, status, source, candidate_key,
       expires_at, protected_until, consented_at, accepted_at)
     values ($1, $2, 'IN', $3, 'direct', gen_random_uuid()::text, now(), now(), now(),
       case when $4 then now() end) returning id`,
    [need.id, referrer, options.status, options.paid],
  );
  if (options.paid) {
    await query(
      `insert into payments (user_id, country_code, kind, referral_id, amount, currency, price_id,
         provider, status, expires_at, paid_at)
       select $1, 'IN', 'reward', $2, 50000, 'INR', id, 'test', $3, now(), now()
       from country_prices where country_code = 'IN' limit 1`,
      [author, referral.id, options.payment ?? 'paid'],
    );
  }
  return referral.id;
}
const review = (referralId: string, by: string, subject: string) =>
  sql`insert into reviews (referral_id, author_id, subject_user_id, country_code, stars, body)
      values (${referralId}, ${by}, ${subject}, 'IN', 5, 'Good work.') returning id`;

beforeAll(async () => {
  database = await createTestDatabase();
  author = await addUser(database);
  referrer = await addUser(database);
  stranger = await addUser(database);
  admin = await addUser(database);
  await addRole(database, admin, 'global_superadmin');
});
afterAll(() => database.drop());

describe('places', () => {
  it('has cities with a point, and finds them by distance', async () => {
    const found = await as(
      stranger,
      sql`select b.city from places a join places b on st_dwithin(a.point, b.point, 40000)
          where a.city = 'Mumbai' and b.city <> 'Mumbai'`,
    );
    expect(found.map((row) => row.city)).toContain('Thane');
    expect(found.map((row) => row.city)).not.toContain('Pune');
  });

  it('refuses a change by a person', async () => {
    expect(await code(as(stranger, sql`delete from places`))).toBe(DENIED);
  });
});

describe('saved searches', () => {
  it('shows them only to their owner', async () => {
    const add = (owner: string) =>
      sql`insert into saved_searches (user_id, name, filters) values (${owner}, 'Mine', '{}')`;
    await as(author, add(author));
    expect(await code(as(stranger, add(author)))).toBe(DENIED);
    expect(await as(author, sql`select 1 from saved_searches`)).toHaveLength(1);
    expect(await as(stranger, sql`select 1 from saved_searches`)).toHaveLength(0);
    expect(await as(admin, sql`select 1 from saved_searches`)).toHaveLength(0);
    expect(await system(sql`select 1 from saved_searches`)).toHaveLength(1);
  });
});

describe('reviews (rule 12.1)', () => {
  it('permits one review from each party of a paid referral with a result', async () => {
    const id = await addReferral({ status: 'successful', paid: true });
    await as(author, review(id, author, referrer));
    await as(referrer, review(id, referrer, author));
    expect(await code(as(author, review(id, author, referrer)))).toBe(DUPLICATE);
    expect(await as(stranger, sql`select 1 from reviews`)).toHaveLength(2);
  });

  it('refuses a stranger, a false writer and a false subject', async () => {
    const id = await addReferral({ status: 'successful', paid: true });
    expect(await code(as(stranger, review(id, stranger, referrer)))).toBe(DENIED);
    expect(await code(as(stranger, review(id, author, referrer)))).toBe(DENIED);
    expect(await code(as(author, review(id, author, stranger)))).toBe(DENIED);
    expect(await code(as(author, review(id, author, author)))).toBe(DENIED);
  });

  it('refuses a referral without a payment, without a result or with an open dispute', async () => {
    const unpaid = await addReferral({ status: 'rejected', paid: false });
    expect(await code(as(author, review(unpaid, author, referrer)))).toBe(DENIED);
    // An acceptance with a payment that is not complete, or that went back, is not sufficient.
    for (const payment of ['pending', 'reversed'] as const) {
      const open = await addReferral({ status: 'successful', paid: true, payment });
      expect(await code(as(author, review(open, author, referrer)))).toBe(DENIED);
    }
    const active = await addReferral({ status: 'in_progress', paid: true });
    expect(await code(as(author, review(active, author, referrer)))).toBe(DENIED);
    const disputed = await addReferral({ status: 'rejected', paid: true });
    await query(
      `insert into disputes (referral_id, opened_by, opened_as, country_code, reason)
       values ($1, $2, 'referrer', 'IN', 'The result is not correct.')`,
      [disputed, referrer],
    );
    expect(await code(as(author, review(disputed, author, referrer)))).toBe(DENIED);
  });

  it('lets only the subject reply, and nobody change the stars', async () => {
    const id = await addReferral({ status: 'successful', paid: true });
    await as(author, review(id, author, referrer));
    const reply = sql`update reviews set reply = 'Thank you.', replied_at = now()
      where referral_id = ${id} returning id`;
    expect(await as(stranger, reply)).toHaveLength(0);
    expect(await as(author, reply)).toHaveLength(0);
    expect(await as(referrer, reply)).toHaveLength(1);
    expect(await code(as(referrer, sql`update reviews set stars = 1`))).toBe(DENIED);
    expect(
      await code(as(referrer, sql`update reviews set hidden_at = now() where referral_id = ${id}`)),
    ).toBe(DENIED);
  });
});

describe('scores and AI settings', () => {
  it('lets only the system write a score, and each person read it', async () => {
    const add = sql`insert into scores (user_id, completed, successful, rank)
      values (${referrer}, 1, 1, 0.2)`;
    expect(await code(as(referrer, add))).toBe(DENIED);
    await system(add);
    expect(await as(stranger, sql`select 1 from scores`)).toHaveLength(1);
  });

  it('lets only a global superadmin change the AI settings', async () => {
    const add = sql`insert into ai_settings (provider, model, updated_by)
      values ('anthropic', 'a-model', ${admin})`;
    expect(await code(as(stranger, add))).toBe(DENIED);
    await as(admin, add);
    expect(await as(stranger, sql`select 1 from ai_settings`)).toHaveLength(0);
    expect(await system(sql`select 1 from ai_settings`)).toHaveLength(1);
  });
});

describe('the word search', () => {
  const find = (word: string) => sql`select need_id from app.find_needs(${word}, false)`;
  const addNeed = async (word: string, columns = '', values = '') =>
    (
      await query(
        `insert into needs (author_id, type, title, description, category, country_code, reward_type,
           success_fee, currency, success_conditions, ends_at, status, payment_confirmed_at${columns})
         values ($1, 'service', $2, 'A description', 'Software', 'IN', 'success', 50000, 'INR',
           'The work is complete.', now() + interval '9 days', 'published', now()${values})
         returning id`,
        [author, word],
      )
    )[0].id as string;

  it('gives only the needs that each person can see', async () => {
    const shown = await addNeed('zebra');
    await addNeed('zebra', ', hidden_at', ', now()');
    const closed = await addNeed('zebra');
    await query("update needs set status = 'closed' where id = $1", [closed]);
    const ended = await addNeed('zebra');
    await query("update needs set ends_at = now() - interval '1 day' where id = $1", [ended]);

    expect(await as(stranger, find('zebra'))).toEqual([{ need_id: shown }]);
    expect(await as(author, find('zebra'))).toEqual([{ need_id: shown }]);
    expect(await system(find('zebra'))).toEqual([]);
  });
});
