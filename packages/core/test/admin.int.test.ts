import type { ActorIdentity } from '@dh/db';
import { addRole, addUser, createTestDatabase, type TestDatabase } from '@dh/db/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as admin from '../src/admin/index.ts';
import {
  ConflictError,
  ForbiddenError,
  LastSuperadminError,
  NotFoundError,
  StrongFactorRequiredError,
  ValidationError,
} from '../src/errors.ts';
import * as organisations from '../src/organisations/index.ts';

let database: TestDatabase;
const meta = { requestId: 'request-1' };
const strong = (userId: string): ActorIdentity => ({ userId, authStrength: 'passkey' });

const query = async (text: string, values: unknown[] = []) =>
  (await database.admin.query(text, values)).rows;
const statusOf = async (id: string) =>
  (await query('select status from users where id = $1', [id]))[0].status;
const addSession = (userId: string) =>
  query(
    `insert into sessions (user_id, token, expires_at)
     values ($1, gen_random_uuid()::text, now() + interval '1 day')`,
    [userId],
  );
const auditOf = (targetId: string) =>
  query(
    `select action, actor_user_id, country_code, request_id, metadata from audit_events
     where target_id = $1 and action <> 'user.signed_up' order by id`,
    [targetId],
  );
/** Does a change in an open transaction, and completes it when `work` waits for its lock. */
async function duringTransaction<T>(
  change: (run: (text: string, values?: unknown[]) => Promise<unknown>) => Promise<void>,
  work: () => Promise<T>,
): Promise<PromiseSettledResult<T>> {
  const client = await database.admin.connect();
  try {
    await client.query('begin');
    await change((text, values = []) => client.query(text, values));
    const result = Promise.allSettled([work()]);
    await expect
      .poll(
        () =>
          query(`select 1 from pg_stat_activity
                 where datname = current_database() and wait_event_type = 'Lock'`),
        { timeout: 5000 },
      )
      .toHaveLength(1);
    await client.query('commit');
    return (await result)[0];
  } finally {
    await client.query('rollback');
    client.release();
  }
}
const person = async (role?: string, country: string | null = null, lives = country ?? 'US') => {
  const id = await addUser(database, { countryCode: lives });
  if (role) await addRole(database, id, role, country);
  return id;
};

let global: string;
let india: string;
let usa: string;

beforeAll(async () => {
  database = await createTestDatabase();
  global = await person('global_superadmin');
  india = await person('country_superadmin', 'IN');
  usa = await person('country_superadmin', 'US');
});
afterAll(() => database.drop());

describe('strong factor', () => {
  it('refuses each admin action with only a password', async () => {
    const weak: ActorIdentity = { userId: global, authStrength: 'password' };
    const target = await person();
    const reason = 'Because of a test';
    const actions = [
      admin.overview(database.app, weak),
      admin.listUsers(database.app, weak, {}),
      admin.suspendUser(database.app, weak, { userId: target, reason }, meta),
      admin.restoreUser(database.app, weak, { userId: target, reason }, meta),
      admin.listRoles(database.app, weak, {}),
      admin.grantRole(
        database.app,
        weak,
        { userId: target, role: 'moderator', countryCode: null, reason },
        meta,
      ),
      admin.revokeRole(database.app, weak, { roleId: target, reason }, meta),
      admin.listAudit(database.app, weak, {}),
      admin.listCountries(database.app, weak),
      admin.updateCountry(database.app, weak, { code: 'US', status: 'stopped', reason }, meta),
    ];
    for (const result of await Promise.allSettled(actions)) {
      expect(result).toMatchObject({ reason: expect.any(StrongFactorRequiredError) });
    }
  });
});

describe('suspendUser', () => {
  const suspend = (by: string, userId: string, reason = 'Repeated spam') =>
    admin.suspendUser(database.app, strong(by), { userId, reason }, meta);

  it('suspends, ends all sessions, and saves the audit and outbox events', async () => {
    const user = await person(undefined, null, 'IN');
    await addSession(user);
    await addSession(user);
    const result = await suspend(india, user);
    expect(result).toMatchObject({ id: user, status: 'suspended' });
    expect(await query('select 1 from sessions where user_id = $1', [user])).toEqual([]);
    expect(await auditOf(user)).toEqual([
      {
        action: 'user.suspended',
        actor_user_id: india,
        country_code: 'IN',
        request_id: 'request-1',
        metadata: { reason: 'Repeated spam' },
      },
    ]);
    const events = await query(
      `select topic, payload from outbox_events where payload->>'userId' = $1`,
      [user],
    );
    expect(events).toEqual([{ topic: 'user.suspended', payload: { userId: user } }]);
  });

  it('refuses the actor, an equal rank and a higher rank', async () => {
    const otherIndia = await person('country_superadmin', 'IN');
    const globalInIndia = await person('global_superadmin', null, 'IN');
    const adminIndia = await person('admin', 'IN');
    const otherAdmin = await person('admin', 'IN');
    for (const [by, target] of [
      [india, india],
      [global, global],
      [india, otherIndia],
      // The country administrator cannot read the global role. The rank must still apply.
      [india, globalInIndia],
      [global, globalInIndia],
      [adminIndia, otherAdmin],
      [adminIndia, india],
    ] as const) {
      await expect(suspend(by, target)).rejects.toThrow(ForbiddenError);
      expect(await statusOf(target)).toBe('active');
      expect(await auditOf(target)).toEqual([]);
    }
    await suspend(india, adminIndia);
    // Remove the second global superadmin, because other tests count them.
    await query('update role_assignments set revoked_at = now() where user_id = $1', [
      globalInIndia,
    ]);
  });

  it('sees a role that a simultaneous transaction grants', async () => {
    const target = await person(undefined, null, 'IN');
    const result = await duringTransaction(
      async (run) => {
        await run('select 1 from users where id = $1 for update', [target]);
        await run(
          `insert into role_assignments (user_id, role, country_code)
           values ($1, 'country_superadmin', 'IN')`,
          [target],
        );
      },
      () => suspend(india, target),
    );
    expect(result).toMatchObject({ status: 'rejected', reason: expect.any(ForbiddenError) });
    expect(await statusOf(target)).toBe('active');
  });

  it('compares the ranks in the country of the target', async () => {
    const mixed = await person('country_superadmin', 'US');
    await addRole(database, mixed, 'admin', 'IN');
    const adminIndia = await person('admin', 'IN');
    await expect(suspend(mixed, adminIndia)).rejects.toThrow(ForbiddenError);
  });

  it('hides a user of a different country', async () => {
    const user = await person(undefined, null, 'US');
    await expect(suspend(india, user)).rejects.toThrow(NotFoundError);
    expect(await statusOf(user)).toBe('active');
  });

  it('refuses a role without the permission', async () => {
    const user = await person(undefined, null, 'IN');
    await expect(suspend(await person('moderator', 'IN'), user)).rejects.toThrow(ForbiddenError);
    await expect(suspend(await person('country_developer', 'IN'), user)).rejects.toThrow(
      ForbiddenError,
    );
    await expect(suspend(await person(), user)).rejects.toThrow(ForbiddenError);
  });

  it('refuses a second suspension, and a reason with contact data', async () => {
    const user = await person();
    await expect(suspend(global, user, 'Wrote from a@example.com')).rejects.toThrow(
      ValidationError,
    );
    await suspend(global, user);
    await expect(suspend(global, user)).rejects.toThrow(ConflictError);
    expect(await auditOf(user)).toHaveLength(1);
  });

  it('restores a suspended user only', async () => {
    const user = await person(undefined, null, 'IN');
    const restore = () =>
      admin.restoreUser(
        database.app,
        strong(india),
        { userId: user, reason: 'Appeal accepted' },
        meta,
      );
    await expect(restore()).rejects.toThrow(ConflictError);
    await suspend(india, user);
    expect(await restore()).toMatchObject({ status: 'active' });
    await query(`update users set status = 'deleted' where id = $1`, [user]);
    await expect(restore()).rejects.toThrow(ConflictError);
  });

  it('refuses all actions of a suspended administrator', async () => {
    const moderator = await person('admin', 'IN');
    await suspend(india, moderator);
    await expect(admin.listUsers(database.app, strong(moderator), {})).rejects.toThrow(
      /not active/,
    );
  });
});

describe('grantRole', () => {
  const grant = (
    by: string,
    userId: string,
    role: Parameters<typeof admin.grantRole>[2]['role'],
    countryCode: string | null,
  ) =>
    admin.grantRole(
      database.app,
      strong(by),
      { userId, role, countryCode, reason: 'New team member' },
      meta,
    );

  it('grants, and saves the audit and outbox events', async () => {
    const user = await person(undefined, null, 'IN');
    const role = await grant(india, user, 'moderator', 'IN');
    expect(role).toMatchObject({
      role: 'moderator',
      countryCode: 'IN',
      grantedBy: india,
      user: { id: user },
    });
    expect(await auditOf(user)).toEqual([
      {
        action: 'role.granted',
        actor_user_id: india,
        country_code: 'IN',
        request_id: 'request-1',
        metadata: { role: 'moderator', reason: 'New team member' },
      },
    ]);
    expect(
      await query('select topic from outbox_events where idempotency_key = $1', [
        `role.granted:${role.id}`,
      ]),
    ).toHaveLength(1);
  });

  it('refuses a role above the limit of a country superadmin', async () => {
    const user = await person(undefined, null, 'IN');
    for (const [role, country] of [
      ['global_superadmin', null],
      ['country_superadmin', 'IN'],
      ['moderator', 'US'],
      ['moderator', null],
      ['admin', null],
    ] as const) {
      await expect(grant(india, user, role, country)).rejects.toThrow(ForbiddenError);
    }
    expect(await auditOf(user)).toEqual([]);
  });

  it('refuses a role for the actor', async () => {
    await expect(grant(india, india, 'moderator', 'IN')).rejects.toThrow(ForbiddenError);
    await expect(grant(global, global, 'admin', null)).rejects.toThrow(ForbiddenError);
  });

  it('refuses an administrator without the permission', async () => {
    const user = await person(undefined, null, 'IN');
    await expect(grant(await person('admin', null), user, 'moderator', 'IN')).rejects.toThrow(
      ForbiddenError,
    );
  });

  it('refuses an incorrect country', async () => {
    const user = await person();
    await expect(grant(global, user, 'global_superadmin', 'IN')).rejects.toThrow(ValidationError);
    await expect(grant(global, user, 'country_superadmin', null)).rejects.toThrow(ValidationError);
    await expect(grant(global, user, 'country_developer', null)).rejects.toThrow(ValidationError);
    await expect(grant(global, user, 'moderator', 'ZZ')).rejects.toThrow(ValidationError);
  });

  it('refuses a user who is outside the scope, not verified or suspended', async () => {
    await expect(
      grant(india, await person(undefined, null, 'US'), 'moderator', 'IN'),
    ).rejects.toThrow(NotFoundError);
    const unverified = await addUser(database, { emailVerified: false });
    await expect(grant(global, unverified, 'moderator', null)).rejects.toThrow(ConflictError);
    const suspended = await person();
    await query(`update users set status = 'suspended' where id = $1`, [suspended]);
    await expect(grant(global, suspended, 'moderator', null)).rejects.toThrow(ConflictError);
  });

  it('makes one row when two grants are simultaneous', async () => {
    const user = await person();
    const results = await Promise.allSettled([
      grant(global, user, 'moderator', null),
      grant(global, user, 'moderator', null),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(results.find((result) => result.status === 'rejected')).toMatchObject({
      reason: expect.any(ConflictError),
    });
  });
});

describe('revokeRole', () => {
  const revoke = (by: string, roleId: string) =>
    admin.revokeRole(database.app, strong(by), { roleId, reason: 'Left the team' }, meta);

  it('revokes one time, and saves the audit event', async () => {
    const user = await person();
    const roleId = await addRole(database, user, 'moderator', 'IN');
    expect(await revoke(india, roleId)).toEqual({ id: roleId });
    expect(await auditOf(user)).toMatchObject([
      { action: 'role.revoked', metadata: { role: 'moderator', reason: 'Left the team' } },
    ]);
    expect(await query('select revoked_by from role_assignments where id = $1', [roleId])).toEqual([
      { revoked_by: india },
    ]);
    await expect(revoke(india, roleId)).rejects.toThrow(NotFoundError);
  });

  it('hides a role of a different country, and refuses a higher role', async () => {
    const user = await person();
    await expect(revoke(india, await addRole(database, user, 'moderator', 'US'))).rejects.toThrow(
      NotFoundError,
    );
    await expect(
      revoke(india, await addRole(database, user, 'country_superadmin', 'IN')),
    ).rejects.toThrow(ForbiddenError);
  });

  it('refuses the roles of the actor', async () => {
    const [own] = await query('select id from role_assignments where user_id = $1', [india]);
    await expect(revoke(india, own.id)).rejects.toThrow(ForbiddenError);
  });

  it('refuses an actor who loses the role during the wait', async () => {
    const actor = await person('global_superadmin');
    const target = await person();
    const roleId = await addRole(database, target, 'global_superadmin');
    const result = await duringTransaction(
      async (run) => {
        await run(`select pg_advisory_xact_lock(hashtextextended('dh.global_superadmins', 0))`);
        await run('update role_assignments set revoked_at = now() where user_id = $1', [actor]);
      },
      () => revoke(actor, roleId),
    );
    expect(result).toMatchObject({ status: 'rejected', reason: expect.any(ForbiddenError) });
    expect(await query('select revoked_at from role_assignments where id = $1', [roleId])).toEqual([
      { revoked_at: null },
    ]);
  });

  it('keeps one global superadmin when two remove each other simultaneously', async () => {
    await query(
      `update role_assignments set revoked_at = now()
       where role = 'global_superadmin' and user_id <> $1 and revoked_at is null`,
      [global],
    );
    for (let round = 0; round < 10; round += 1) {
      const active = await query(
        `select id, user_id from role_assignments
         where role = 'global_superadmin' and revoked_at is null`,
      );
      expect(active).toHaveLength(1);
      const first = { userId: active[0].user_id, roleId: active[0].id };
      const secondUser = await person();
      const second = {
        userId: secondUser,
        roleId: await addRole(database, secondUser, 'global_superadmin'),
      };
      const results = await Promise.allSettled([
        revoke(first.userId, second.roleId),
        revoke(second.userId, first.roleId),
      ]);
      expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
      // If one removal is complete before the other starts, the second person has no role then.
      const refused = results.find((result) => result.status === 'rejected');
      expect([LastSuperadminError.name, ForbiddenError.name]).toContain(refused?.reason.name);
      global = results[0]?.status === 'fulfilled' ? first.userId : second.userId;
    }
  });
});

describe('lists', () => {
  it('gives each user one time through the cursor, with a filter', async () => {
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await admin.listUsers(database.app, strong(india), { limit: 3, cursor });
      expect(page.items.length).toBeLessThanOrEqual(3);
      seen.push(...page.items.map((user) => user.id));
      expect(page.items.every((user) => user.countryCode === 'IN')).toBe(true);
      cursor = page.nextCursor;
    } while (cursor);
    const expected = await query(`select id from users where country_code = 'IN' order by id desc`);
    expect(seen).toEqual(expected.map((row) => row.id));
  });

  it('finds users by text, and does not use the text as a pattern', async () => {
    const id = await addUser(database, { name: 'Zed 100% Q', email: 'zed.q@example.com' });
    const find = async (text: string) =>
      (await admin.listUsers(database.app, strong(global), { query: text })).items.map((u) => u.id);
    expect(await find(' ZED.Q@example.com ')).toEqual([id]);
    expect(await find('zed 1')).toEqual([id]);
    // The database has only the encrypted address. Thus, a part of it finds nothing.
    expect(await find('zed.q@')).toEqual([]);
    expect(await find('100%')).toEqual([id]);
    expect(await find('z%q')).toEqual([]);
  });

  it('gives no rows for a country outside the scope', async () => {
    const page = await admin.listUsers(database.app, strong(india), { country: 'US' });
    expect(page.items).toEqual([]);
  });

  it('shows roles only with the permission to read them', async () => {
    const moderator = await person('moderator', 'IN');
    const asModerator = await admin.listUsers(database.app, strong(moderator), { limit: 100 });
    expect(asModerator.items.every((user) => user.roles.length === 0)).toBe(true);
    const asIndia = await admin.listUsers(database.app, strong(india), { limit: 100 });
    expect(asIndia.items.find((user) => user.id === moderator)?.roles).toMatchObject([
      { role: 'moderator', countryCode: 'IN' },
    ]);
    await expect(admin.listRoles(database.app, strong(moderator), {})).rejects.toThrow(
      ForbiddenError,
    );
    await expect(admin.listAudit(database.app, strong(moderator), {})).rejects.toThrow(
      ForbiddenError,
    );
  });

  it('gives roles and audit events of the assigned country only', async () => {
    const roles = await admin.listRoles(database.app, strong(india), { limit: 100 });
    expect(new Set(roles.items.map((role) => role.countryCode))).toEqual(new Set(['IN']));
    const events = await admin.listAudit(database.app, strong(india), { limit: 100 });
    expect(new Set(events.items.map((event) => event.countryCode))).toEqual(new Set(['IN']));
  });

  it('does not use a role in one country to read audit events of a different country', async () => {
    const mixed = await person('admin', 'IN');
    await addRole(database, mixed, 'moderator', 'US');
    const events = await admin.listAudit(database.app, strong(mixed), { limit: 100 });
    expect(new Set(events.items.map((event) => event.countryCode))).toEqual(new Set(['IN']));
  });

  it('filters audit events by action and actor', async () => {
    const events = await admin.listAudit(database.app, strong(india), {
      action: 'role.granted',
      actor: india,
    });
    expect(events.items.length).toBeGreaterThan(0);
    for (const event of events.items) {
      expect(event).toMatchObject({ action: 'role.granted', actorUserId: india });
    }
  });

  it('refuses a person without a role', async () => {
    const user = strong(await person());
    await expect(admin.overview(database.app, user)).rejects.toThrow(ForbiddenError);
    await expect(admin.listUsers(database.app, user, {})).rejects.toThrow(ForbiddenError);
    await expect(admin.listCountries(database.app, user)).rejects.toThrow(ForbiddenError);
  });
});

describe('overview', () => {
  it('counts only the scope of the actor', async () => {
    const [expected] = await query(`select
      count(*)::int as total,
      count(*) filter (where status = 'active')::int as active,
      count(*) filter (where status = 'suspended')::int as suspended
      from users where country_code = 'IN'`);
    const result = await admin.overview(database.app, strong(india));
    expect(result.users).toEqual(expected);
    expect(result.countries).toEqual({ total: 1, active: 1 });
  });

  it('gives a country developer no counts of personal data', async () => {
    const developer = await person('country_developer', 'IN');
    expect(await admin.overview(database.app, strong(developer))).toEqual({
      users: null,
      organisations: null,
      roles: null,
      countries: { total: 1, active: 1 },
    });
  });
});

describe('updateCountry', () => {
  const update = (by: string, code: string, status: 'active' | 'stopped') =>
    admin.updateCountry(
      database.app,
      strong(by),
      { code, status, reason: 'Contract changed' },
      meta,
    );
  beforeEach(() => query(`update countries set status = 'active'`));

  it('changes the status and saves the audit event', async () => {
    expect(await update(usa, 'US', 'stopped')).toMatchObject({ code: 'US', status: 'stopped' });
    expect(await auditOf('US')).toMatchObject([
      {
        action: 'country.updated',
        country_code: 'US',
        metadata: { from: 'active', to: 'stopped', reason: 'Contract changed' },
      },
    ]);
    await expect(update(usa, 'US', 'stopped')).rejects.toThrow(ConflictError);
  });

  it('refuses a country outside the scope', async () => {
    await expect(update(india, 'US', 'stopped')).rejects.toThrow(NotFoundError);
    await expect(update(global, 'ZZ', 'stopped')).rejects.toThrow(NotFoundError);
    const developer = await person('country_developer', 'IN');
    await expect(update(developer, 'IN', 'stopped')).rejects.toThrow(ForbiddenError);
  });
});

describe('organisations', () => {
  const input = { name: 'Rao Trading', countryCode: 'IN', taxNumber: 'T-1' };

  it('makes an organisation with the user as owner, and saves the events', async () => {
    const user = await person(undefined, null, 'IN');
    const made = await organisations.create(database.app, strong(user), input, meta);
    expect(made).toMatchObject({
      name: 'Rao Trading',
      memberRole: 'owner',
      verificationStatus: 'unverified',
      status: 'active',
      registrationNumber: null,
      taxNumber: 'T-1',
    });
    expect(await auditOf(made.id)).toMatchObject([
      { action: 'organisation.created', actor_user_id: user, country_code: 'IN' },
    ]);
    expect(
      await query('select topic from outbox_events where idempotency_key = $1', [
        `organisation.created:${made.id}`,
      ]),
    ).toHaveLength(1);
    expect((await organisations.list(database.app, strong(user), {})).items).toEqual([made]);
    expect(await organisations.get(database.app, strong(user), made.id)).toEqual(made);
  });

  it('hides an organisation from all people who are not members', async () => {
    const user = await person(undefined, null, 'IN');
    const made = await organisations.create(database.app, strong(user), input, meta);
    // An administrator must use an admin endpoint, which needs a strong factor.
    for (const other of [await person(undefined, null, 'IN'), usa, india, global]) {
      await expect(organisations.get(database.app, strong(other), made.id)).rejects.toThrow(
        NotFoundError,
      );
      const list = await organisations.list(database.app, strong(other), {});
      expect(list.items.map((item) => item.id)).not.toContain(made.id);
    }
  });

  it('refuses a country that is not active, and saves nothing', async () => {
    const user = await person();
    await expect(
      organisations.create(database.app, strong(user), { ...input, countryCode: 'ZZ' }, meta),
    ).rejects.toThrow(ValidationError);
    expect((await organisations.list(database.app, strong(user), {})).items).toEqual([]);
  });
});

describe('bootstrap', () => {
  it('makes one verified user the first global superadmin', async () => {
    const fresh = await createTestDatabase();
    try {
      const unverified = await addUser(fresh, { email: 'no@example.com', emailVerified: false });
      const first = await addUser(fresh, { email: 'first@example.com' });
      await addUser(fresh, { email: 'second@example.com' });
      const bootstrap = (email: string) => admin.bootstrap(fresh.app, email);

      await expect(bootstrap('nobody@example.com')).rejects.toThrow(NotFoundError);
      await expect(bootstrap('no@example.com')).rejects.toThrow(ConflictError);
      const results = await Promise.allSettled([
        bootstrap(' First@Example.com '),
        bootstrap('first@example.com'),
      ]);
      expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
      await expect(bootstrap('second@example.com')).rejects.toThrow(ConflictError);

      const roles = await fresh.admin.query('select user_id, role from role_assignments');
      expect(roles.rows).toEqual([{ user_id: first, role: 'global_superadmin' }]);
      const events = await fresh.admin.query(
        `select actor_type, target_id, metadata from audit_events where action = 'admin.bootstrapped'`,
      );
      expect(events.rows).toEqual([
        { actor_type: 'system', target_id: first, metadata: { role: 'global_superadmin' } },
      ]);
      expect(unverified).toBeTruthy();
    } finally {
      await fresh.drop();
    }
  });
});
