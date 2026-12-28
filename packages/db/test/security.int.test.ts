import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDb, createDb, type Db, type Tx } from '../src/client.ts';
import { type ActorIdentity, ActorNotActiveError, withActor, withContext } from '../src/context.ts';
import { addRole, addUser, createTestDatabase, type TestDatabase } from '../src/testing.ts';

let database: TestDatabase;
let indiaUser: string;
let usaUser: string;
let globalAdmin: string;
let indiaAdmin: string;
let usaAdmin: string;
let indiaDeveloper: string;
let indiaOrganisation: string;
let usaOrganisation: string;

const strong = (userId: string): ActorIdentity => ({ userId, authStrength: 'mfa' });
const rows = async (tx: Tx | Db, query: ReturnType<typeof sql>) => (await tx.execute(query)).rows;
/** Drizzle puts the PostgreSQL error in `cause`. */
const pgCode = async (work: Promise<unknown>) => {
  try {
    await work;
  } catch (error) {
    return ((error as Error).cause as { code?: string } | undefined)?.code ?? String(error);
  }
  return 'no error';
};
const RLS_VIOLATION = '42501';

const PROTECTED = [
  'contact_data_keys',
  'users',
  'sessions',
  'accounts',
  'verifications',
  'two_factors',
  'passkeys',
  'rate_limits',
  'role_assignments',
  'organisations',
  'organisation_members',
  'organisation_invitations',
  'audit_events',
  'outbox_events',
  'needs',
  'referral_links',
  'referrals',
  'referral_candidates',
  'consent_codes',
  'disputes',
  'event_deliveries',
  'saved_searches',
  'search_alerts',
  'reviews',
  'review_appeals',
  'scores',
  'ai_settings',
  'reports',
  'removals',
  'appeals',
  'privacy_requests',
  'sign_ups',
  'network_exceptions',
  'payments',
  'provider_events',
  'subscriptions',
  'plan_renewals',
  'images',
  'invoices',
  'credit_entries',
  'warnings',
  'country_checks',
  'opportunities',
  'opportunity_candidates',
  'opportunity_requests',
  'contact_views',
  'partner_reports',
  'country_shares',
  'price_levels',
  'payout_accounts',
  'free_actions',
  'payouts',
  'rewards',
  'refunds',
  'ledger_entries',
  'partners',
  'partner_shares',
  'partner_clients',
  'webhooks',
  'webhook_deliveries',
  'idempotency_keys',
  'partner_calls',
  'jwks',
  'oauth_clients',
  'oauth_resources',
  'oauth_client_resources',
  'oauth_refresh_tokens',
  'oauth_access_tokens',
  'oauth_consents',
  'oauth_client_assertions',
];

async function addOrganisation(ownerId: string, country: string): Promise<string> {
  const result = await database.admin.query(
    'insert into organisations (name, country_code) values ($1, $2) returning id',
    [`Organisation ${country}`, country],
  );
  const id = result.rows[0].id as string;
  await database.admin.query(
    `insert into organisation_members (organisation_id, user_id, role) values ($1, $2, 'owner')`,
    [id, ownerId],
  );
  return id;
}

beforeAll(async () => {
  database = await createTestDatabase();
  indiaUser = await addUser(database, { countryCode: 'IN' });
  usaUser = await addUser(database, { countryCode: 'US' });
  globalAdmin = await addUser(database, { countryCode: 'US' });
  indiaAdmin = await addUser(database, { countryCode: 'IN' });
  usaAdmin = await addUser(database, { countryCode: 'US' });
  indiaDeveloper = await addUser(database, { countryCode: 'IN' });
  await addRole(database, globalAdmin, 'global_superadmin');
  await addRole(database, indiaAdmin, 'country_superadmin', 'IN');
  await addRole(database, usaAdmin, 'country_superadmin', 'US');
  await addRole(database, indiaDeveloper, 'country_developer', 'IN');
  indiaOrganisation = await addOrganisation(indiaUser, 'IN');
  usaOrganisation = await addOrganisation(usaUser, 'US');
});
afterAll(() => database.drop());

describe('database roles', () => {
  it('connects as dh_app, which has no special rights', async () => {
    const [role] = await rows(
      database.app,
      sql`select current_user as name, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb
          from pg_roles where rolname = current_user`,
    );
    expect(role).toEqual({
      name: 'dh_app',
      rolsuper: false,
      rolbypassrls: false,
      rolcreaterole: false,
      rolcreatedb: false,
    });
    const owned = await rows(
      database.app,
      sql`select relname from pg_class where relowner = 'dh_app'::regrole`,
    );
    expect(owned).toEqual([]);
  });

  it('forces row-level security on each table with private data', async () => {
    const result = await database.admin.query(
      `select relname from pg_class join pg_namespace n on n.oid = relnamespace
       where nspname = 'public' and relkind = 'r' and relrowsecurity and relforcerowsecurity`,
    );
    expect(result.rows.map((row) => row.relname)).toEqual(expect.arrayContaining(PROTECTED));
  });

  it('refuses table changes by dh_app', async () => {
    expect(
      await pgCode(database.app.execute(sql`alter table users disable row level security`)),
    ).toBe(RLS_VIOLATION);
    expect(await pgCode(database.app.execute(sql`create table public.x (id int)`))).toBe(
      RLS_VIOLATION,
    );
  });
});

describe('a query without an actor', () => {
  it.each(PROTECTED)('sees no rows of %s', async (table) => {
    expect(await rows(database.app, sql`select 1 from ${sql.identifier(table)}`)).toEqual([]);
  });

  it('cannot insert an audit event', async () => {
    expect(
      await pgCode(
        database.app.execute(
          sql`insert into audit_events (actor_type, action, target_type, target_id)
              values ('system', 'x', 'x', 'x')`,
        ),
      ),
    ).toBe(RLS_VIOLATION);
  });
});

describe('withActor', () => {
  it('reads the roles from the database', async () => {
    const actor = await withActor(database.app, strong(indiaAdmin), async (_tx, a) => a);
    expect(actor.roles).toEqual([
      { id: expect.any(String), role: 'country_superadmin', countryCode: 'IN' },
    ]);
  });

  it('ignores roles that the caller adds', async () => {
    const forged = {
      ...strong(indiaUser),
      roles: [{ id: 'x', role: 'global_superadmin', countryCode: null }],
    };
    const result = await withActor(database.app, forged, async (tx, actor) => ({
      actor,
      users: await rows(tx, sql`select id from users`),
    }));
    expect(result.actor.roles).toEqual([]);
    expect(result.users).toEqual([{ id: indiaUser }]);
  });

  it('refuses a suspended user and an unknown user', async () => {
    const user = await addUser(database);
    await database.admin.query(`update users set status = 'suspended' where id = $1`, [user]);
    const nothing = async () => null;
    await expect(withActor(database.app, strong(user), nothing)).rejects.toThrow(
      ActorNotActiveError,
    );
    await expect(
      withActor(database.app, strong('00000000-0000-7000-8000-000000000000'), nothing),
    ).rejects.toThrow(ActorNotActiveError);
  });

  it('gives no administrator scope to a session with only a password', async () => {
    const seen = await withActor(
      database.app,
      { userId: globalAdmin, authStrength: 'password' },
      (tx) => rows(tx, sql`select id from users`),
    );
    expect(seen).toEqual([{ id: globalAdmin }]);
  });

  it('does not keep settings on a pooled connection', async () => {
    const single = createDb(database.appUrl, { max: 1 });
    const settings = sql`select pg_backend_pid() as pid, app.context() as context,
      coalesce(current_setting('app.user_id', true), '') as user_id,
      coalesce(current_setting('app.global_admin', true), '') as global_admin,
      coalesce(current_setting('app.admin_countries', true), '') as countries`;
    try {
      const inside = await withActor(single, strong(globalAdmin), (tx) => rows(tx, settings));
      expect(inside[0]).toMatchObject({ context: 'actor', global_admin: 'on' });
      const clean = {
        pid: inside[0]?.pid,
        context: '',
        user_id: '',
        global_admin: '',
        countries: '',
      };
      expect(await rows(single, settings)).toEqual([clean]);
      expect(await rows(single, sql`select 1 from users`)).toEqual([]);

      // An error also removes the settings.
      const failed = withActor(single, strong(globalAdmin), async () => {
        throw new Error('stop');
      });
      await expect(failed).rejects.toThrow('stop');
      expect(await rows(single, settings)).toEqual([clean]);

      // The next actor on the same connection gets only their own scope.
      const next = await withActor(single, strong(indiaUser), (tx) =>
        rows(tx, sql`select id from users`),
      );
      expect(next).toEqual([{ id: indiaUser }]);
    } finally {
      await closeDb(single);
    }
  });

  it('keeps simultaneous actors separate', async () => {
    const pool = createDb(database.appUrl, { max: 3 });
    try {
      const people = [indiaUser, usaUser, indiaDeveloper];
      const results = await Promise.all(
        Array.from({ length: 30 }, (_, index) => {
          const userId = people[index % 3] as string;
          return withActor(pool, strong(userId), async (tx) => {
            await rows(tx, sql`select pg_sleep(0.005)`);
            const seen = await rows(tx, sql`select id from users`);
            return { userId, seen };
          });
        }),
      );
      for (const { userId, seen } of results) expect(seen).toEqual([{ id: userId }]);
    } finally {
      await closeDb(pool);
    }
  });

  it('removes the identity context on a connection of Better Auth', async () => {
    const seen = await withActor(database.identity, strong(indiaUser), async (tx) => ({
      users: await rows(tx, sql`select id from users`),
      sessions: await rows(tx, sql`select id from sessions`),
      accounts: await rows(tx, sql`select id from accounts`),
    }));
    expect(seen).toEqual({ users: [{ id: indiaUser }], sessions: [], accounts: [] });
  });
});

describe('a country administrator, with direct SQL as dh_app', () => {
  const asIndia = <T>(fn: (tx: Tx) => Promise<T>) =>
    withActor(database.app, strong(indiaAdmin), fn);

  it('sees only users of the assigned country', async () => {
    const seen = await asIndia((tx) => rows(tx, sql`select distinct country_code from users`));
    expect(seen).toEqual([{ country_code: 'IN' }]);
    expect(await asIndia((tx) => rows(tx, sql`select 1 from users where id = ${usaUser}`))).toEqual(
      [],
    );
  });

  it('cannot change users of a different country, or move a user', async () => {
    const changed = await asIndia((tx) =>
      rows(tx, sql`update users set status = 'suspended' where id = ${usaUser} returning id`),
    );
    expect(changed).toEqual([]);
    expect(
      await pgCode(
        asIndia((tx) =>
          rows(tx, sql`update users set country_code = 'US' where id = ${indiaUser}`),
        ),
      ),
    ).toBe(RLS_VIOLATION);
  });

  it('cannot see or change roles of a different country, or global roles', async () => {
    const seen = await asIndia((tx) =>
      rows(tx, sql`select distinct country_code from role_assignments`),
    );
    expect(seen).toEqual([{ country_code: 'IN' }]);
    const changed = await asIndia((tx) =>
      rows(
        tx,
        sql`update role_assignments set revoked_at = now()
        where user_id in (${usaAdmin}, ${globalAdmin}) returning id`,
      ),
    );
    expect(changed).toEqual([]);
    for (const country of ['US', null]) {
      const insert = asIndia((tx) =>
        rows(
          tx,
          sql`insert into role_assignments (user_id, role, country_code, granted_by)
          values (${indiaUser}, 'moderator', ${country}, ${indiaAdmin})`,
        ),
      );
      expect(await pgCode(insert)).toBe(RLS_VIOLATION);
    }
  });

  it('cannot grant a role with the name of a different person', async () => {
    const insert = asIndia((tx) =>
      rows(
        tx,
        sql`insert into role_assignments (user_id, role, country_code, granted_by)
        values (${indiaUser}, 'moderator', 'IN', ${globalAdmin})`,
      ),
    );
    expect(await pgCode(insert)).toBe(RLS_VIOLATION);
  });

  it('cannot change their own roles or status', async () => {
    const insert = asIndia((tx) =>
      rows(
        tx,
        sql`insert into role_assignments (user_id, role, country_code, granted_by)
        values (${indiaAdmin}, 'admin', 'IN', ${indiaAdmin})`,
      ),
    );
    expect(await pgCode(insert)).toBe(RLS_VIOLATION);
    const changed = await asIndia(async (tx) => [
      ...(await rows(
        tx,
        sql`update role_assignments set revoked_at = now()
        where user_id = ${indiaAdmin} returning id`,
      )),
      ...(await rows(
        tx,
        sql`update users set status = 'suspended'
        where id = ${indiaAdmin} returning id`,
      )),
    ]);
    expect(changed).toEqual([]);
  });

  it('sees only audit rows of the assigned country', async () => {
    const seen = await asIndia((tx) =>
      rows(tx, sql`select distinct country_code from audit_events`),
    );
    expect(seen).toEqual([{ country_code: 'IN' }]);
  });

  it('cannot write an audit event with the name of a different person', async () => {
    const insert = asIndia((tx) =>
      rows(
        tx,
        sql`insert into audit_events (actor_type, actor_user_id, action, target_type, target_id)
        values ('user', ${usaAdmin}, 'x', 'x', 'x')`,
      ),
    );
    expect(await pgCode(insert)).toBe(RLS_VIOLATION);
  });

  it('sees only organisations and members of the assigned country', async () => {
    const seen = await asIndia(async (tx) => ({
      organisations: await rows(tx, sql`select id from organisations`),
      members: await rows(tx, sql`select user_id from organisation_members`),
    }));
    expect(seen).toEqual({
      organisations: [{ id: indiaOrganisation }],
      members: [{ user_id: indiaUser }],
    });
  });

  it('cannot change a different country, a session or a password', async () => {
    const seen = await asIndia(async (tx) => [
      ...(await rows(
        tx,
        sql`update countries set status = 'stopped' where code = 'US' returning code`,
      )),
      ...(await rows(tx, sql`select id from sessions`)),
      ...(await rows(tx, sql`select id from accounts`)),
      ...(await rows(tx, sql`select id from outbox_events`)),
    ]);
    expect(seen).toEqual([]);
  });
});

describe('a country developer', () => {
  it('sees no personal data of other people (rule 25.6)', async () => {
    const seen = await withActor(database.app, strong(indiaDeveloper), async (tx) => ({
      users: await rows(tx, sql`select id from users`),
      organisations: await rows(tx, sql`select id from organisations`),
      audit: await rows(tx, sql`select id from audit_events`),
    }));
    expect(seen).toEqual({ users: [{ id: indiaDeveloper }], organisations: [], audit: [] });
  });
});

describe('an organisation member', () => {
  it('sees only their organisations (rule 15.7)', async () => {
    const seen = await withActor(database.app, strong(indiaUser), (tx) =>
      rows(tx, sql`select id from organisations`),
    );
    expect(seen).toEqual([{ id: indiaOrganisation }]);
  });

  it('loses access after removal', async () => {
    const user = await addUser(database);
    const id = await addOrganisation(user, 'IN');
    await database.admin.query(
      'update organisation_members set removed_at = now() where organisation_id = $1',
      [id],
    );
    const seen = await withActor(database.app, strong(user), (tx) =>
      rows(tx, sql`select id from organisations`),
    );
    expect(seen).toEqual([]);
  });

  it('cannot join a different organisation', async () => {
    const insert = withActor(database.app, strong(indiaUser), (tx) =>
      rows(
        tx,
        sql`insert into organisation_members (organisation_id, user_id, role)
        values (${usaOrganisation}, ${indiaUser}, 'owner')`,
      ),
    );
    expect(await pgCode(insert)).toBe(RLS_VIOLATION);
  });

  it('can only be the owner of a new organisation', async () => {
    const result = await database.admin.query(
      `insert into organisations (name, country_code) values ('Empty', 'IN') returning id`,
    );
    const insert = (userId: string, role: string) =>
      withActor(database.app, strong(indiaUser), (tx) =>
        rows(
          tx,
          sql`insert into organisation_members (organisation_id, user_id, role)
          values (${result.rows[0].id}, ${userId}, ${role}::organisation_role)`,
        ),
      );
    expect(await pgCode(insert(indiaUser, 'finance'))).toBe(RLS_VIOLATION);
    expect(await pgCode(insert(usaUser, 'owner'))).toBe(RLS_VIOLATION);
    await insert(indiaUser, 'owner');
  });

  it('cannot make an organisation that is already verified', async () => {
    const insert = withActor(database.app, strong(indiaUser), (tx) =>
      rows(
        tx,
        sql`insert into organisations (name, country_code, verification_status)
        values ('X', 'IN', 'verified')`,
      ),
    );
    expect(await pgCode(insert)).toBe(RLS_VIOLATION);
  });
});

describe('outbox events', () => {
  const add = (published: string | null) => sql`
    insert into outbox_events (topic, payload, idempotency_key, published_at)
    values ('x', '{}', gen_random_uuid()::text, ${published}::timestamptz)`;

  it('come only from an actor or the system', async () => {
    expect(await pgCode(database.app.execute(add(null)))).toBe(RLS_VIOLATION);
    expect(await pgCode(database.identity.execute(add(null)))).toBe(RLS_VIOLATION);
    await withActor(database.app, strong(indiaUser), (tx) => rows(tx, add(null)));
  });

  it('cannot start as published', async () => {
    const insert = withActor(database.app, strong(indiaUser), (tx) =>
      rows(tx, add('2026-01-01T00:00:00Z')),
    );
    expect(await pgCode(insert)).toBe(RLS_VIOLATION);
  });
});

describe('audit events', () => {
  it('refuses update, delete and truncate for all roles', async () => {
    for (const statement of [
      `update audit_events set action = 'x'`,
      'delete from audit_events',
      'truncate audit_events',
    ]) {
      await expect(database.admin.query(statement)).rejects.toThrow(/append-only/);
      expect(
        await pgCode(withActor(database.app, strong(globalAdmin), (tx) => tx.execute(statement))),
      ).toBe(RLS_VIOLATION);
    }
  });

  it('saves sign-up and strong sign-in with the row, and not a password sign-in', async () => {
    const user = await addUser(database, { countryCode: 'US' });
    const other = await addUser(database, { countryCode: 'US' });
    const add = (strength: string, replaced: string | null = null) =>
      database.identity.execute(sql`insert into sessions
        (user_id, token, expires_at, auth_strength, replaced_session_id)
        values (${user}, gen_random_uuid()::text, now() + interval '1 day', ${strength}, ${replaced})`);
    await add('password');
    await add('passkey');
    await add('passkey', other);
    const events = await database.admin.query(
      'select action, country_code, metadata from audit_events where actor_user_id = $1 order by id',
      [user],
    );
    expect(events.rows).toEqual([
      { action: 'user.signed_up', country_code: 'US', metadata: {} },
      {
        action: 'user.signed_in_strong',
        country_code: 'US',
        metadata: { authStrength: 'passkey' },
      },
    ]);
  });
});

describe('sessions', () => {
  const insertSession = (user: string, strength = 'password') =>
    sql`insert into sessions (user_id, token, expires_at, auth_strength)
        values (${user}, gen_random_uuid()::text, now() + interval '1 day', ${strength}) returning id`;

  it('refuses a session for a user who is not active', async () => {
    const user = await addUser(database);
    await database.admin.query(`update users set status = 'suspended' where id = $1`, [user]);
    expect(await pgCode(database.identity.execute(insertSession(user)))).toBe('DH001');
  });

  it('never changes the strength of a session', async () => {
    const user = await addUser(database);
    await database.identity.execute(insertSession(user));
    expect(
      await pgCode(
        database.identity.execute(
          sql`update sessions set auth_strength = 'mfa' where user_id = ${user}`,
        ),
      ),
    ).toBe(RLS_VIOLATION);
  });

  it('leaves no session when a sign-in and a suspension are simultaneous', async () => {
    for (let round = 0; round < 10; round += 1) {
      const user = await addUser(database, { countryCode: 'IN' });
      await Promise.allSettled([
        database.identity.execute(insertSession(user)),
        withActor(database.app, strong(indiaAdmin), (tx) =>
          tx.execute(sql`update users set status = 'suspended' where id = ${user}`),
        ),
        database.identity.execute(insertSession(user)),
      ]);
      const left = await database.admin.query(
        'select (select status from users where id = $1), count(*)::int from sessions where user_id = $1',
        [user],
      );
      expect(left.rows).toEqual([{ status: 'suspended', count: 0 }]);
    }
  });
});

describe('role rules in the database', () => {
  it.each([
    ['global_superadmin', 'IN'],
    ['country_superadmin', null],
    ['country_developer', null],
  ])('refuses %s with country %s', async (role, country) => {
    await expect(addRole(database, indiaUser, role, country)).rejects.toThrow(
      /role_assignments_scope/,
    );
  });

  it('refuses a second active row for the same user, role and country', async () => {
    const user = await addUser(database);
    await addRole(database, user, 'moderator');
    await expect(addRole(database, user, 'moderator')).rejects.toThrow(
      /role_assignments_active_idx/,
    );
  });

  it('gives the rank of a global superadmin to a country administrator', async () => {
    const [row] = await withActor(database.app, strong(indiaAdmin), (tx) =>
      rows(tx, sql`select app.user_rank(${globalAdmin}) as rank`),
    );
    expect(row).toEqual({ rank: 5 });
  });
});

describe('withContext', () => {
  it('opens only the context that the caller names', async () => {
    const identity = await withContext(database.app, 'identity', async (tx) => ({
      users: (await rows(tx, sql`select id from users`)).length > 0,
      roles: await rows(tx, sql`select id from role_assignments`),
    }));
    expect(identity).toEqual({ users: true, roles: [] });
    const system = await withContext(database.app, 'system', async (tx) => ({
      roles: (await rows(tx, sql`select id from role_assignments`)).length > 0,
      sessions: await rows(tx, sql`select id from sessions`),
    }));
    expect(system).toEqual({ roles: true, sessions: [] });
  });
});

describe('contact data', () => {
  it('refuses plain text in the encrypted columns', async () => {
    const user = await addUser(database);
    const code = (work: Promise<unknown>) =>
      work.then(
        () => 'no error',
        (error: { constraint?: string }) => error.constraint,
      );
    const run = (text: string, values: unknown[]) => code(database.admin.query(text, values));
    expect(await run('update users set email = $2 where id = $1', [user, 'a@example.com'])).toBe(
      'users_email_encrypted',
    );
    expect(
      await run('update users set phone_number = $2 where id = $1', [user, '+919876500001']),
    ).toBe('users_phone_number_encrypted');
    expect(
      await run(
        `insert into verifications (identifier, value, expires_at) values ($1, $2, now())`,
        ['phone-number-otp-+919876500001', '123456:0'],
      ),
    ).toBe('verifications_encrypted');
  });
});
