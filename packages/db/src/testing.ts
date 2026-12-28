import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import pg from 'pg';
import { closeDb, createDb, type Db } from './client.ts';
import { encryptForLookup, encryptRandom, setContactDataKey } from './contact-data.ts';
import { migrateDatabase } from './migrate.ts';
import { seedDatabase } from './seed.ts';

/*
 * Helpers for integration tests. Each test file gets its own database, a copy of one
 * migrated template. Tests use `dh_app`. Only the arrange steps can use the superuser.
 */

const DEFAULT_ADMIN_URL = 'postgres://postgres:postgres_local@localhost:5432/postgres';
/** Each package has its own databases. Thus, the suites of two packages can run together. */
const PREFIX = `dh_test_${basename(process.cwd()).replace(/\W/g, '')}_`;
const TEMPLATE = `${PREFIX}template`;

/** 32 bytes, for tests only. */
setContactDataKey(Buffer.alloc(32, 'test-key').toString('base64'));

export type TestDatabase = {
  /** The application role, without a context. */
  app: Db;
  /** The application role with the identity context, as Better Auth uses it. */
  identity: Db;
  appUrl: string;
  ownerUrl: string;
  /** A superuser. Use it only to prepare data and to examine results. */
  admin: pg.Pool;
  drop: () => Promise<void>;
};

function databaseUrl(base: string, database: string, user?: string, password?: string): string {
  const url = new URL(base);
  url.pathname = `/${database}`;
  if (user) url.username = user;
  if (password) url.password = password;
  return url.href;
}

function urls(database: string) {
  const base = process.env.TEST_DATABASE_ADMIN_URL || DEFAULT_ADMIN_URL;
  return {
    maintenance: base,
    admin: databaseUrl(base, database),
    app: databaseUrl(base, database, 'dh_app', process.env.DB_APP_PASSWORD || 'dh_app_local'),
    owner: databaseUrl(
      base,
      database,
      'dh_owner',
      process.env.DB_OWNER_PASSWORD || 'dh_owner_local',
    ),
  };
}

async function asAdmin<T>(url: string, fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/** Makes the template database again. Vitest calls it one time for each run. */
export async function prepareTemplate(): Promise<void> {
  const target = urls(TEMPLATE);
  await asAdmin(target.maintenance, async (client) => {
    const old = await client.query<{ datname: string }>(
      'select datname from pg_database where starts_with(datname, $1)',
      [PREFIX],
    );
    for (const { datname } of old.rows) {
      await client.query(`drop database if exists "${datname}" with (force)`);
    }
    await client.query(`create database "${TEMPLATE}" owner dh_owner`);
  });
  const prepare = await readFile(new URL('../sql/prepare-database.sql', import.meta.url), 'utf8');
  await asAdmin(target.admin, (client) => client.query(prepare));
  await migrateDatabase(target.owner);
  await seedDatabase(target.owner);
}

export async function createTestDatabase(
  suffix = randomUUID().replaceAll('-', '').slice(0, 16),
): Promise<TestDatabase> {
  const name = `${PREFIX}${suffix}`;
  const target = urls(name);
  await asAdmin(target.maintenance, async (client) => {
    await client.query(`create database "${name}" template "${TEMPLATE}" owner dh_owner`);
    // A copy of a database does not contain its grants.
    await client.query(`revoke all on database "${name}" from public`);
    await client.query(`grant connect on database "${name}" to dh_app`);
  });
  const app = createDb(target.app, { max: 8 });
  const identity = createDb(target.app, { max: 8, connectionContext: 'identity' });
  const admin = new pg.Pool({ connectionString: target.admin, max: 2 });
  let isDropping = false;
  // `drop` can stop a connection that is not fully closed. That error is not a problem.
  const onError = (error: Error) => {
    if (!isDropping) throw error;
  };
  admin.on('error', onError);
  admin.on('connect', (client) => client.on('error', onError));
  return {
    app,
    identity,
    appUrl: target.app,
    ownerUrl: target.owner,
    admin,
    drop: async () => {
      isDropping = true;
      await Promise.all([closeDb(app), closeDb(identity), admin.end()]);
      await asAdmin(target.maintenance, (client) =>
        client.query(`drop database if exists "${name}" with (force)`),
      );
    },
  };
}

let counter = 0;

/** Adds a verified user directly. The caller can change each value. */
export async function addUser(
  database: TestDatabase,
  values: {
    email?: string;
    name?: string;
    countryCode?: string;
    emailVerified?: boolean;
    testPartnerId?: string;
  } = {},
): Promise<string> {
  counter += 1;
  const email = values.email ?? `user${counter}.${randomUUID().slice(0, 8)}@example.com`;
  const result = await database.admin.query<{ id: string }>(
    `insert into users (name, email, country_code, email_verified, age_confirmed, test_partner_id)
     values ($1, $2, $3, $4, true, $5) returning id`,
    [
      values.name ?? `User ${counter}`,
      encryptForLookup('users.email', email),
      values.countryCode ?? 'IN',
      values.emailVerified ?? true,
      values.testPartnerId ?? null,
    ],
  );
  return (result.rows[0] as { id: string }).id;
}

/** Adds a role directly, without the rules of `packages/core/access`. */
export async function addRole(
  database: TestDatabase,
  userId: string,
  role: string,
  countryCode: string | null = null,
): Promise<string> {
  const result = await database.admin.query<{ id: string }>(
    'insert into role_assignments (user_id, role, country_code) values ($1, $2, $3) returning id',
    [userId, role, countryCode],
  );
  return (result.rows[0] as { id: string }).id;
}

/** Adds a role in a test database that a different process made. */
export async function addRoleIn(
  suffix: string,
  ...[userId, role, countryCode = null]: [userId: string, role: string, countryCode?: string | null]
): Promise<void> {
  await asAdmin(urls(`${PREFIX}${suffix}`).admin, (client) =>
    client.query('insert into role_assignments (user_id, role, country_code) values ($1, $2, $3)', [
      userId,
      role,
      countryCode,
    ]),
  );
}

/** Adds a paid plan directly, without a payment provider. */
export async function addPlan(
  database: TestDatabase,
  userId: string,
  values: { startsAt?: Date; endsAt?: Date } = {},
): Promise<string> {
  const startsAt = values.startsAt ?? new Date(Date.now() - 60_000);
  const endsAt = values.endsAt ?? new Date(startsAt.getTime() + 365 * 86_400_000);
  const payment = await database.admin.query<{ id: string }>(
    `insert into payments (user_id, kind, price_id, country_code, amount, currency, status, provider,
       expires_at, paid_at)
     select u.id, 'plan', p.id, u.country_code, p.plan_price, c.currency, 'paid', 'test', now(), now()
     from users u join countries c on c.code = u.country_code
       join country_prices p on p.country_code = c.code and p.status = 'approved'
     where u.id = $1 limit 1 returning id`,
    [userId],
  );
  const result = await database.admin.query<{ id: string }>(
    `insert into subscriptions (user_id, payment_id, country_code, starts_at, ends_at)
     select id, $2, country_code, $3, $4 from users where id = $1 returning id`,
    [userId, payment.rows[0]?.id, startsAt, endsAt],
  );
  return (result.rows[0] as { id: string }).id;
}

/** Adds a partner directly, without the approval of an administrator. */
export async function addPartner(
  database: TestDatabase,
  ownerId: string,
  values: { mode?: 'live' | 'test'; status?: 'waiting' | 'active' | 'stopped' } = {},
): Promise<string> {
  const result = await database.admin.query<{ id: string }>(
    `insert into partners (name, website, country_code, owner_id, mode, status)
     select 'Partner', 'https://partner.example', country_code, id, $2, $3 from users where id = $1
     returning id`,
    [ownerId, values.mode ?? 'live', values.status ?? 'active'],
  );
  return (result.rows[0] as { id: string }).id;
}

/** Marks the phone number as verified. The owner of an agent needs it (rule 11.1). */
export async function verifyPhone(database: TestDatabase, userId: string): Promise<void> {
  await database.admin.query('update users set phone_number_verified = true where id = $1', [
    userId,
  ]);
}

/** As `verifyPhone`, for the database of the browser tests. */
export async function verifyPhoneIn(suffix: string, userId: string): Promise<void> {
  await asAdmin(urls(`${PREFIX}${suffix}`).admin, (client) =>
    client.query('update users set phone_number_verified = true where id = $1', [userId]),
  );
}

/** Adds an agent of a verified owner with a plan. A seller passed its test already. */
export async function addAgent(
  database: TestDatabase,
  ownerId: string,
  values: { isSeller?: boolean; endpointUrl?: string } = {},
): Promise<string> {
  await verifyPhone(database, ownerId);
  const plan = await database.admin.query('select app.has_plan($1) as ok', [ownerId]);
  if (!plan.rows[0].ok) await addPlan(database, ownerId);
  const url = values.endpointUrl ?? (values.isSeller ? 'https://agent.example/a2a' : null);
  const result = await database.admin.query<{ id: string }>(
    `insert into agents (user_id, country_code, name, description, endpoint_url, secret, test_status)
     select id, country_code, 'Agent', 'An agent', $2, $3, $4 from users where id = $1 returning id`,
    [
      ownerId,
      url,
      url && encryptRandom('agents.secret', `whsec_${Buffer.alloc(32, 1).toString('base64')}`),
      url ? 'waiting' : 'none',
    ],
  );
  const { id } = result.rows[0] as { id: string };
  if (values.isSeller) {
    await database.admin.query(
      `insert into agent_tasks (agent_id, status, outcome, due_at) values ($1, 'done', 'ok', now())`,
      [id],
    );
    await database.admin.query(`update agents set test_status = 'passed' where id = $1`, [id]);
  }
  return id;
}
