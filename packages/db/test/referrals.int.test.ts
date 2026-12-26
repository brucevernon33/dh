import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db, Tx } from '../src/client.ts';
import { encryptForLookup, hash } from '../src/contact-data.ts';
import { type ActorIdentity, withActor, withConsent, withContext } from '../src/context.ts';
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
let stranger: string;
let indiaAdmin: string;
let usaAdmin: string;

const as = (userId: string): ActorIdentity => ({ userId, authStrength: 'mfa' });
const rows = async (tx: Tx | Db, query: ReturnType<typeof sql>) => (await tx.execute(query)).rows;
const run = (user: string, query: ReturnType<typeof sql>) =>
  withActor(database.app, as(user), (tx) => rows(tx, query));
const code = async (work: Promise<unknown>) => {
  try {
    await work;
  } catch (error) {
    return ((error as Error).cause as { code?: string } | undefined)?.code ?? String(error);
  }
  return 'no error';
};
const DENIED = '42501';

async function addNeed(values: { status?: string; organisation?: string; author?: string } = {}) {
  const result = await database.admin.query(
    `insert into needs (author_id, organisation_id, type, title, description, category, country_code,
       reward_type, success_fee, currency, success_conditions, ends_at, status, payment_confirmed_at)
     values ($1, $2, 'service', 'A need', 'Text', 'Software', 'IN', 'success', 1000, 'INR', 'Done',
       now() + interval '30 days', $3, now()) returning id`,
    [values.author ?? author, values.organisation ?? null, values.status ?? 'published'],
  );
  return result.rows[0].id as string;
}

async function addReferral(need: string, status = 'sent', email = `${randomUUID()}@example.com`) {
  const key = hash(`token:${randomUUID()}`);
  const result = await database.admin.query(
    `insert into referrals (need_id, referrer_id, country_code, status, source, candidate_key,
       consent_key, expires_at, protected_until)
     values ($1, $2, 'IN', $3, 'direct', $4, $5, now() + interval '14 days',
       now() + interval '180 days') returning id`,
    [need, referrer, status, hash(email), key],
  );
  const id = result.rows[0].id as string;
  await database.admin.query(
    'insert into referral_candidates (referral_id, name, email) values ($1, $2, $3)',
    [
      id,
      encryptForLookup('referral_candidates.name', 'Ravi'),
      encryptForLookup('referral_candidates.email', email),
    ],
  );
  return { id, key };
}

beforeAll(async () => {
  database = await createTestDatabase();
  author = await addUser(database);
  referrer = await addUser(database);
  stranger = await addUser(database);
  indiaAdmin = await addUser(database);
  usaAdmin = await addUser(database, { countryCode: 'US' });
  await addPlan(database, author);
  await addPlan(database, referrer);
  await addRole(database, indiaAdmin, 'admin', 'IN');
  await addRole(database, usaAdmin, 'admin', 'US');
});
afterAll(() => database.drop());

describe('needs', () => {
  it('shows a draft only to its author and the administrators of the country', async () => {
    const id = await addNeed({ status: 'draft' });
    const seen = async (user: string) =>
      (await run(user, sql`select 1 from needs where id = ${id}`)).length;
    expect(await seen(author)).toBe(1);
    expect(await seen(indiaAdmin)).toBe(1);
    expect(await seen(usaAdmin)).toBe(0);
    expect(await seen(stranger)).toBe(0);
  });

  it('shows a published need to each signed-in user, but not without an actor', async () => {
    const id = await addNeed();
    expect(await run(stranger, sql`select 1 from needs where id = ${id}`)).toHaveLength(1);
    expect(await rows(database.app, sql`select 1 from needs`)).toEqual([]);
  });

  it('refuses a need in the name of a different person', async () => {
    const insert = sql`insert into needs (author_id, type, title, description, category,
      country_code, reward_type, success_fee, currency, success_conditions, ends_at)
      values (${author}, 'service', 'a', 'b', 'c', 'IN', 'success', 1, 'INR', 'd', now())`;
    expect(await code(run(stranger, insert))).toBe(DENIED);
  });

  it('does not let a different person change a need', async () => {
    const id = await addNeed();
    const change = sql`update needs set status = 'closed' where id = ${id} returning id`;
    expect(await run(stranger, change)).toEqual([]);
    expect(await run(author, change)).toHaveLength(1);
    expect(
      await code(run(author, sql`update needs set status = 'published' where id = ${id}`)),
    ).toBe(DENIED);
  });

  it('publishes the need of an organisation only after an approval', async () => {
    const { rows: made } = await database.admin.query(
      `insert into organisations (name, country_code) values ('Org', 'IN') returning id`,
    );
    const organisation = made[0].id as string;
    await database.admin.query(
      `insert into organisation_members (organisation_id, user_id, role) values ($1, $2, 'owner')`,
      [organisation, author],
    );
    const id = await addNeed({ status: 'draft', organisation });
    const publish = sql`update needs set status = 'published' where id = ${id}`;
    expect(await code(run(author, publish))).toBe(DENIED);
    await run(author, sql`update needs set status = 'pending_approval' where id = ${id}`);
    expect(await code(run(author, publish))).toBe(DENIED);
    await run(
      author,
      sql`update needs set status = 'published', approved_by = ${author} where id = ${id}`,
    );
  });
});

describe('referrals', () => {
  it('shows a referral to its parties and to the administrators of the country only', async () => {
    const { id } = await addReferral(await addNeed());
    const seen = async (user: string) =>
      (await run(user, sql`select 1 from referrals where id = ${id}`)).length;
    expect(await seen(referrer)).toBe(1);
    expect(await seen(author)).toBe(1);
    expect(await seen(indiaAdmin)).toBe(1);
    expect(await seen(usaAdmin)).toBe(0);
    expect(await seen(stranger)).toBe(0);
  });

  it.each([
    ['sent', 0],
    ['consented', 0],
    ['accepted', 1],
    ['in_progress', 1],
    ['successful', 1],
    ['rejected', 0],
    ['expired', 0],
  ])('shows the candidate data to the requester in the state %s: %i', async (status, count) => {
    const { id } = await addReferral(await addNeed(), status);
    const read = sql`select 1 from referral_candidates where referral_id = ${id}`;
    expect(await run(author, read)).toHaveLength(count);
    expect(await run(referrer, read)).toHaveLength(1);
    expect(await run(stranger, read)).toEqual([]);
    expect(await run(indiaAdmin, read)).toEqual([]);
  });

  it('hides the candidate data after the candidate removes consent', async () => {
    const { id, key } = await addReferral(await addNeed(), 'successful');
    const read = sql`select 1 from referral_candidates where referral_id = ${id}`;
    expect(await run(author, read)).toHaveLength(1);
    await withConsent(database.app, key, (tx) =>
      tx.execute(sql`update referrals set consent_removed_at = now() where id = ${id}`),
    );
    expect(await run(author, read)).toEqual([]);
  });

  it('lets only the candidate give consent (rule 10.12)', async () => {
    const { id, key } = await addReferral(await addNeed());
    const consent = sql`update referrals set status = 'consented' where id = ${id} returning id`;
    expect(await run(referrer, consent)).toEqual([]);
    expect(await code(run(author, consent))).toBe(DENIED);
    expect(await code(run(indiaAdmin, consent))).toBe(DENIED);
    expect(await code(withContext(database.app, 'system', (tx) => rows(tx, consent)))).toBe(DENIED);
    const other = await addReferral(await addNeed());
    expect(await withConsent(database.app, other.key, (tx) => rows(tx, consent))).toEqual([]);
    expect(await withConsent(database.app, key, (tx) => rows(tx, consent))).toHaveLength(1);
  });

  it('does not let the requester or an administrator change the consent dates', async () => {
    const { id } = await addReferral(await addNeed(), 'accepted');
    for (const user of [author, indiaAdmin]) {
      for (const column of [sql`consented_at`, sql`consent_removed_at`]) {
        const change = sql`update referrals set ${column} = now() where id = ${id}`;
        expect(await code(run(user, change))).toBe(DENIED);
      }
    }
  });

  it('refuses a new referral that says that the candidate gave consent', async () => {
    const need = await addNeed();
    const insert = (status: string) => sql`insert into referrals (need_id, referrer_id,
      country_code, status, source, candidate_key, expires_at, protected_until)
      values (${need}, ${referrer}, 'IN', ${status}, 'direct', ${randomUUID()}, now(), now())`;
    expect(await code(run(referrer, insert('consented')))).toBe(DENIED);
    expect(await code(run(stranger, insert('sent')))).toBe(DENIED);
    expect(await code(run(referrer, insert('sent')))).toBe('no error');
  });

  it.each([
    ['sent', 'accepted'],
    ['consented', 'successful'],
    ['rejected', 'accepted'],
    ['expired', 'consented'],
    ['successful', 'in_progress'],
  ])('refuses the change from %s to %s by the requester', async (from, to) => {
    const { id } = await addReferral(await addNeed(), from);
    expect(await code(run(author, sql`update referrals set status = ${to} where id = ${id}`))).toBe(
      DENIED,
    );
  });

  it('refuses the same candidate two times for one need, but not after an expiry', async () => {
    const need = await addNeed();
    const { id } = await addReferral(need, 'sent', 'twice@example.com');
    await expect(addReferral(need, 'sent', 'twice@example.com')).rejects.toThrow(
      'referrals_candidate_idx',
    );
    await withContext(database.app, 'system', (tx) =>
      tx.execute(sql`update referrals set status = 'expired' where id = ${id}`),
    );
    await addReferral(need, 'sent', 'twice@example.com');
  });
});

describe('disputes', () => {
  it('shows a dispute to its parties and lets only an administrator decide', async () => {
    const { id } = await addReferral(await addNeed(), 'accepted');
    const open = (user: string) => sql`insert into disputes (referral_id, opened_by, opened_as,
      country_code, reason) values (${id}, ${user}, 'referrer', 'IN', 'No answer')`;
    expect(await code(run(stranger, open(stranger)))).toBe(DENIED);
    await run(referrer, open(referrer));
    expect(await run(author, sql`select 1 from disputes where referral_id = ${id}`)).toHaveLength(
      1,
    );
    expect(await run(stranger, sql`select 1 from disputes`)).toEqual([]);
    expect(await run(usaAdmin, sql`select 1 from disputes`)).toEqual([]);
    const decide = sql`update disputes set status = 'resolved' where referral_id = ${id} returning id`;
    expect(await run(author, decide)).toEqual([]);
    expect(await run(referrer, decide)).toEqual([]);
    expect(await run(indiaAdmin, decide)).toHaveLength(1);
  });

  it('does not let an administrator decide a dispute in which they are a party', async () => {
    const own = await addReferral(await addNeed({ author: indiaAdmin }), 'accepted');
    const sent = await addReferral(await addNeed(), 'accepted');
    await database.admin.query('update referrals set referrer_id = $1 where id = $2', [
      indiaAdmin,
      sent.id,
    ]);
    for (const { id } of [own, sent]) {
      await database.admin.query(
        `insert into disputes (referral_id, opened_by, opened_as, country_code, reason)
         values ($1, $2, 'referrer', 'IN', 'No answer')`,
        [id, referrer],
      );
      const decide = sql`update disputes set status = 'resolved' where referral_id = ${id} returning id`;
      expect(await run(indiaAdmin, decide)).toEqual([]);
    }
  });
});
