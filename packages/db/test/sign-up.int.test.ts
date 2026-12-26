import { type SQL, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withActor } from '../src/index.ts';
import { addRole, addUser, createTestDatabase, type TestDatabase } from '../src/testing.ts';

let database: TestDatabase;
let person: string;
let stranger: string;
let india: string;
let america: string;
const DENIED = '42501';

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

beforeAll(async () => {
  database = await createTestDatabase();
  person = await addUser(database);
  stranger = await addUser(database);
  india = await addUser(database);
  america = await addUser(database, { countryCode: 'US' });
  await addRole(database, india, 'country_superadmin', 'IN');
  await addRole(database, america, 'country_superadmin', 'US');
});
afterAll(() => database.drop());

describe('a privacy request', () => {
  const ask = (userId: string, country = 'IN', status = 'open') =>
    sql`insert into privacy_requests (user_id, country_code, kind, status)
        values (${userId}, ${country}, 'delete', ${status}) returning id`;
  const decide = (by: string) =>
    sql`update privacy_requests set status = 'resolved', is_accepted = true, decision = 'Yes.',
          decided_by = ${by}, decided_at = now() where user_id = ${person} returning id`;

  it('comes only from the person, with their true country', async () => {
    expect(await code(as(stranger, ask(person)))).toBe(DENIED);
    expect(await code(as(person, ask(person, 'US')))).toBe(DENIED);
    expect(await as(person, ask(person))).toHaveLength(1);
  });

  it('shows only to the person and the administrators of the country', async () => {
    const see = (by: string) => as(by, sql`select 1 from privacy_requests`);
    expect(await see(person)).toHaveLength(1);
    expect(await see(india)).toHaveLength(1);
    expect(await see(stranger)).toHaveLength(0);
    expect(await see(america)).toHaveLength(0);
  });

  it('gets its decision only from an administrator of the country', async () => {
    for (const by of [person, stranger, america]) expect(await as(by, decide(by))).toHaveLength(0);
    expect(await code(as(india, decide(stranger)))).toBe(DENIED);
    expect(await as(india, decide(india))).toHaveLength(1);
  });
});

describe('a sign-up', () => {
  beforeAll(async () => {
    await query(
      `insert into sign_ups (user_id, ip_key, network, status) values ($1, 'key', 'unknown', 'waiting')`,
      [person],
    );
  });

  it('shows only to the administrators of the country', async () => {
    const see = (by: string) => as(by, sql`select 1 from sign_ups`);
    expect(await see(india)).toHaveLength(1);
    for (const by of [person, stranger, america]) expect(await see(by)).toHaveLength(0);
  });

  it('gets its approval only from an administrator of the country', async () => {
    const approve = (by: string) =>
      as(by, sql`update sign_ups set status = 'approved', decided_by = ${by} returning id`);
    for (const by of [person, stranger, america]) expect(await approve(by)).toHaveLength(0);
    expect(await approve(india)).toHaveLength(1);
  });

  it('has a reservation only in the sign-up itself', async () => {
    const reserve = sql`select app.reserve_sign_up('x', 'key', 'clear', false, 5)`;
    expect(await code(as(india, reserve))).toBe(DENIED);
  });

  it('waits for an open sign-up of the same address before it counts', async () => {
    const reserve = (email: string, open?: () => Promise<unknown>) =>
      database.identity.transaction(async (tx) => {
        const { rows } = await tx.execute<{ done: boolean }>(
          sql`select app.reserve_sign_up(${email}, 'race', 'clear', false, 1) as done`,
        );
        await open?.();
        return rows[0]?.done;
      });
    let second: Promise<boolean | undefined> | undefined;
    const first = await reserve('first', async () => {
      second = reserve('second');
      // Without the lock, the second one counts now and does not see the first one.
      await Promise.race([second, new Promise((resolve) => setTimeout(resolve, 500))]);
    });
    expect([first, await second]).toEqual([true, false]);
  });

  it('gives the number of accounts only to an administrator of the country', async () => {
    const count = async (by: string) =>
      (await as(by, sql`select app.accounts_of_network(${person}) as count`))[0]?.count;
    expect(await count(india)).toBe(1);
    expect(await count(america)).toBe(0);
    expect(await count(stranger)).toBe(0);
  });
});

describe('a network exception', () => {
  const add = (by: string, country: string) =>
    as(
      by,
      sql`insert into network_exceptions (ip_key, country_code, max_accounts, reason, created_by)
          values ('key', ${country}, 50, 'An office', ${by}) returning ip_key`,
    );

  it('comes only from an administrator of the country', async () => {
    expect(await code(add(stranger, 'IN'))).toBe(DENIED);
    expect(await code(add(america, 'IN'))).toBe(DENIED);
    expect(await add(india, 'IN')).toHaveLength(1);
  });

  it('shows only to the administrators of the country', async () => {
    const see = (by: string) => as(by, sql`select 1 from network_exceptions`);
    expect(await see(india)).toHaveLength(1);
    for (const by of [stranger, america]) expect(await see(by)).toHaveLength(0);
  });
});
