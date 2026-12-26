import { type SQL, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withActor, withContext } from '../src/index.ts';
import { addRole, addUser, createTestDatabase, type TestDatabase } from '../src/testing.ts';

let database: TestDatabase;
let author: string;
let stranger: string;
let india: string;
let second: string;
let america: string;
const DENIED = '42501';
const CHECK = '23514';
const DUPLICATE = '23505';

const query = async (text: string, values: unknown[] = []) =>
  (await database.admin.query(text, values)).rows;
const as = (userId: string, statement: SQL) =>
  withActor(
    database.app,
    { userId, authStrength: 'mfa' },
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
async function addNeed(): Promise<string> {
  const [need] = await query(
    `insert into needs (author_id, type, title, description, category, country_code, reward_type,
       success_fee, currency, success_conditions, ends_at, status, payment_confirmed_at)
     values ($1, 'service', 'A need', 'A description', 'Software', 'IN', 'success', 50000, 'INR',
       'Signed', now() + interval '9 days', 'published', now()) returning id`,
    [author],
  );
  return need.id;
}
const remove = (by: string, type: string, id: string, kind = 'hidden', country = 'IN') =>
  sql`insert into removals (target_type, target_id, country_code, kind, reason, created_by)
      values (${type}, ${id}, ${country}, ${kind}, 'A reason.', ${by}) returning id`;
const end = (by: string, id: string) =>
  sql`update removals set ended_at = now(), ended_by = ${by} where target_id = ${id} returning id`;
const see = (by: string, id: string) => as(by, sql`select 1 from needs where id = ${id}`);

beforeAll(async () => {
  database = await createTestDatabase();
  author = await addUser(database);
  stranger = await addUser(database);
  india = await addUser(database);
  second = await addUser(database);
  america = await addUser(database, { countryCode: 'US' });
  await addRole(database, india, 'country_superadmin', 'IN');
  await addRole(database, second, 'country_superadmin', 'IN');
  await addRole(database, america, 'country_superadmin', 'US');
});
afterAll(() => database.drop());

describe('a removal', () => {
  it('hides a need from other persons, and a restoration shows it again', async () => {
    const id = await addNeed();
    expect(await see(stranger, id)).toHaveLength(1);
    await as(india, remove(india, 'need', id));
    expect(await see(stranger, id)).toHaveLength(0);
    expect(await see(author, id)).toHaveLength(1);
    expect(await code(as(india, remove(india, 'need', id)))).toBe(DUPLICATE);
    expect(await as(india, end(india, id))).toHaveLength(1);
    expect(await see(stranger, id)).toHaveLength(1);
  });

  it('comes only from an administrator of the country, with the true country', async () => {
    const id = await addNeed();
    expect(await code(as(stranger, remove(stranger, 'need', id)))).toBe(DENIED);
    expect(await code(as(author, remove(author, 'need', id)))).toBe(DENIED);
    expect(await code(as(america, remove(america, 'need', id)))).toBe(DENIED);
    expect(await code(as(america, remove(america, 'need', id, 'hidden', 'US')))).toBe(DENIED);
    expect(await code(as(india, remove(second, 'need', id)))).toBe(DENIED);
    expect(await code(as(india, remove(india, 'user', india, 'deleted')))).toBe(DENIED);
  });

  it('is the only method to change the hidden state of a need', async () => {
    const id = await addNeed();
    await as(india, remove(india, 'need', id));
    expect(await code(as(author, sql`update needs set hidden_at = null where id = ${id}`))).toBe(
      DENIED,
    );
    expect(await as(author, end(author, id))).toHaveLength(0);
    expect(await as(america, end(america, id))).toHaveLength(0);
  });

  it('ends the access of a deleted user, hides their needs and restores the old state', async () => {
    const id = await addNeed();
    const own = await addNeed();
    await as(india, remove(india, 'need', own));
    await as(india, remove(india, 'user', author, 'deleted'));
    expect(await query('select status from users where id = $1', [author])).toEqual([
      { status: 'deleted' },
    ]);
    expect(await see(stranger, id)).toHaveLength(0);
    await as(india, end(india, author));
    expect(await query('select status from users where id = $1', [author])).toEqual([
      { status: 'active' },
    ]);
    expect(await see(stranger, id)).toHaveLength(1);
    // This need has its own removal.
    expect(await see(stranger, own)).toHaveLength(0);
  });

  it('does not make a suspended user active', async () => {
    const user = await addUser(database);
    await query(`update users set status = 'suspended' where id = $1`, [user]);
    await as(india, remove(india, 'user', user, 'deleted'));
    await as(india, end(india, user));
    expect(await query('select status from users where id = $1', [user])).toEqual([
      { status: 'suspended' },
    ]);
  });
});

describe('an erasure (rule 17.9)', () => {
  const request = (by: string, id: string) =>
    sql`update removals set erasure_reason = 'illegal', erasure_requested_by = ${by}
        where target_id = ${id} returning id`;
  const approve = (by: string, id: string) =>
    sql`update removals set erasure_approved_by = ${by} where target_id = ${id} returning id`;

  it('needs two different administrators', async () => {
    const id = await addNeed();
    await as(india, remove(india, 'need', id, 'deleted'));
    expect(await code(as(second, approve(second, id)))).toBe(CHECK);
    expect(await code(as(india, request(second, id)))).toBe(DENIED);
    await as(india, request(india, id));
    expect(await code(as(india, approve(india, id)))).toBe(CHECK);
    expect(await code(as(india, approve(second, id)))).toBe(DENIED);
    expect(await as(second, approve(second, id))).toHaveLength(1);
  });

  it('is not possible for an item that is only hidden', async () => {
    const id = await addNeed();
    await as(india, remove(india, 'need', id));
    expect(await code(as(india, request(india, id)))).toBe(CHECK);
    expect(await code(as(india, sql`update removals set erased_at = now()`))).toBe(DENIED);
  });
});

describe('reports and appeals', () => {
  const report = (by: string, id: string, country = 'IN') =>
    sql`insert into reports (reporter_id, target_type, target_id, country_code, reason)
        values (${by}, 'need', ${id}, ${country}, 'spam')`;

  it('shows a report only to its reporter and the administrators of the country', async () => {
    const id = await addNeed();
    await as(stranger, report(stranger, id));
    expect(await code(as(stranger, report(stranger, id)))).toBe(DUPLICATE);
    expect(await code(as(stranger, report(author, id)))).toBe(DENIED);
    expect(await code(as(stranger, report(stranger, id, 'US')))).toBe(DENIED);
    const count = (by: string) => as(by, sql`select 1 from reports where target_id = ${id}`);
    expect(await count(stranger)).toHaveLength(1);
    expect(await count(india)).toHaveLength(1);
    expect(await count(author)).toHaveLength(0);
    expect(await count(america)).toHaveLength(0);
  });

  it('lets only the owner appeal, and a different administrator decide', async () => {
    const id = await addNeed();
    const [removal] = await as(india, remove(india, 'need', id));
    const appeal = (by: string) =>
      sql`insert into appeals (removal_id, user_id, country_code, reason)
          values (${removal?.id}, ${by}, 'IN', 'The need is correct.')`;
    const decide = (by: string) =>
      sql`update appeals set status = 'resolved', is_accepted = true, decision = 'Correct.',
          decided_by = ${by}, decided_at = now() where removal_id = ${removal?.id} returning id`;
    expect(await code(as(stranger, appeal(stranger)))).toBe(DENIED);
    await as(author, appeal(author));
    expect(await as(author, decide(author))).toHaveLength(0);
    expect(await as(india, decide(india))).toHaveLength(0);
    expect(await as(america, decide(america))).toHaveLength(0);
    expect(await as(second, decide(second))).toHaveLength(1);
  });

  it('gives the system all rows', async () => {
    const rows = await withContext(database.app, 'system', async (tx) => [
      (await tx.execute(sql`select 1 from removals`)).rows.length,
      (await tx.execute(sql`select 1 from reports`)).rows.length,
      (await tx.execute(sql`select 1 from appeals`)).rows.length,
    ]);
    expect(rows.every((count) => count > 0)).toBe(true);
  });
});

describe('the erasure function', () => {
  const erase = (removalId: string) =>
    sql`select app.erase_item(${removalId}, 'e', 'n', 'c') as done`;
  const run = async (removalId: string) =>
    withContext(
      database.app,
      'system',
      async (tx) => (await tx.execute<{ done: boolean }>(erase(removalId))).rows[0]?.done,
    );
  const ask = (by: string, id: string, reason: string) =>
    as(
      by,
      sql`update removals set erasure_reason = ${reason}, erasure_requested_by = ${by} where id = ${id}`,
    );
  const approve = (by: string, id: string) =>
    as(by, sql`update removals set erasure_approved_by = ${by} where id = ${id}`);
  const titleOf = async (id: string) =>
    (await query('select title from needs where id = $1', [id]))[0].title;

  it('needs the approval of a second person, and 30 days without a special reason', async () => {
    const needId = await addNeed();
    const [removal] = await as(india, remove(india, 'need', needId, 'deleted'));
    const id = removal?.id as string;
    expect(await run(id)).toBe(false);
    await ask(india, id, 'time');
    expect(await run(id)).toBe(false);
    expect(await code(approve(india, id))).not.toBe('no error');
    await approve(second, id);
    expect(await run(id)).toBe(false);
    expect(await titleOf(needId)).toBe('A need');
    await query(`update removals set created_at = now() - interval '31 days' where id = $1`, [id]);
    expect(await run(id)).toBe(true);
    expect(await titleOf(needId)).toBe('Erased');
  });

  it('waits for the approval, and is only for the worker', async () => {
    const needId = await addNeed();
    const [removal] = await as(india, remove(india, 'need', needId, 'deleted'));
    const id = removal?.id as string;
    await ask(india, id, 'illegal');
    expect(await run(id)).toBe(false);
    await approve(second, id);
    expect(await code(as(india, erase(id)))).toBe(DENIED);
    expect(await titleOf(needId)).toBe('A need');
  });

  it('waits for open work', async () => {
    const needId = await addNeed();
    await query(
      `insert into referrals (need_id, referrer_id, country_code, status, source, candidate_key,
         expires_at, protected_until, consented_at, accepted_at)
       values ($1, $2, 'IN', 'in_progress', 'direct', 'open-work', now(), now(), now(), now())`,
      [needId, stranger],
    );
    const [removal] = await as(india, remove(india, 'need', needId, 'deleted'));
    const id = removal?.id as string;
    await ask(india, id, 'illegal');
    await approve(second, id);
    expect(await run(id)).toBe(false);
  });
});
