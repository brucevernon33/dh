import { type ActorIdentity, contactData, type PlatformRole } from '@dh/db';
import { addRole, addUser, createTestDatabase, type TestDatabase } from '@dh/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../src/errors.ts';
import { createIdentity, createTestNetworkCheck, type Identity } from '../src/identity/index.ts';
import * as core from '../src/index.ts';
import { Browser, ORIGIN, Outbox, PASSWORD } from './helpers/browser.ts';

const { admin, moderation, privacy } = core;
const meta = { requestId: 'request-1' };
const reason = 'We examined it.';
const outbox = new Outbox();

let database: TestDatabase;
let identity: Identity;
let first: ActorIdentity;
let second: ActorIdentity;
let officer: ActorIdentity;
let america: ActorIdentity;
let counter = 0;

const query = async (text: string, values: unknown[] = []) =>
  (await database.admin.query(text, values)).rows;
async function person(role?: PlatformRole, country = 'IN'): Promise<ActorIdentity> {
  const userId = await addUser(database, { countryCode: country });
  if (role) await addRole(database, userId, role, country);
  return { userId, authStrength: 'mfa' };
}
async function signUp(ip: string, extra: Record<string, unknown> = {}) {
  counter += 1;
  const email = `new${counter}@example.com`;
  const browser = new Browser(identity, ip);
  const reply = await browser.post('/sign-up/email', {
    name: 'Asha Rao',
    email,
    password: PASSWORD,
    countryCode: 'IN',
    ageConfirmed: true,
    ...extra,
  });
  return { email, browser, status: reply.status, code: reply.body?.code as string | undefined };
}
async function signIn({ email, browser }: { email: string; browser: Browser }) {
  await query('update users set email_verified = true');
  return browser.post('/sign-in/email', { email, password: PASSWORD });
}
const idOf = async (email: string) =>
  (
    await query('select id from users where email = $1', [
      contactData.encryptForLookup('users.email', email),
    ])
  )[0]?.id as string;

beforeAll(async () => {
  database = await createTestDatabase();
  identity = createIdentity({
    db: database.identity,
    appName: 'DH',
    baseUrl: ORIGIN,
    secret: 'test-secret-that-is-sufficiently-long-0123456789',
    trustedOrigins: [ORIGIN],
    rateLimit: true,
    network: createTestNetworkCheck(),
    mailer: outbox.mailer,
    sms: outbox.sms,
    log: () => {},
  });
  first = await person('country_superadmin');
  second = await person('country_superadmin');
  officer = await person('admin');
  america = await person('country_superadmin', 'US');
});
afterAll(() => database.drop());
/** Better Auth permits five sign-ups in one minute. These tests examine the other limit. */
const clearLimits = () => query('delete from rate_limits');

describe('the accounts of one address (rule 21.4.2)', () => {
  it('are a maximum of five, also for simultaneous sign-ups', async () => {
    const ip = '192.0.2.10';
    const results = [];
    for (let round = 0; round < 2; round += 1) {
      await clearLimits();
      results.push(...(await Promise.all(Array.from({ length: 4 }, () => signUp(ip)))));
    }
    const refused = results.filter((result) => result.status !== 200);
    expect(refused.map((result) => result.code)).toEqual(Array(3).fill('TOO_MANY_ACCOUNTS'));
    await clearLimits();
    expect((await signUp('192.0.2.11')).status).toBe(200);
  });

  it('count together in one IPv6 network', async () => {
    await clearLimits();
    for (let index = 1; index <= 5; index += 1) {
      expect((await signUp(`2001:db8::${index}`)).status).toBe(200);
    }
    await clearLimits();
    expect((await signUp('2001:db8:0:0:9::1')).code).toBe('TOO_MANY_ACCOUNTS');
    expect((await signUp('2001:db8:0:1::1')).status).toBe(200);
  });

  it('include a deleted account for 30 days (rule 21.5.6)', async () => {
    const ip = '192.0.2.20';
    await clearLimits();
    const people = [];
    for (let index = 0; index < 5; index += 1) people.push(await signUp(ip));
    const id = await idOf(people[0]?.email as string);
    await admin.removeItem(
      database.app,
      first,
      { type: 'user', id, kind: 'deleted', reason },
      meta,
    );
    await clearLimits();
    expect((await signUp(ip)).code).toBe('TOO_MANY_ACCOUNTS');
    await query(`update removals set created_at = now() - interval '31 days'`);
    expect((await signUp(ip)).status).toBe(200);
  });

  it('can be more with an exception by an administrator (rule 21.4.4)', async () => {
    const ip = '192.0.2.30';
    await clearLimits();
    for (let index = 0; index < 5; index += 1) await signUp(ip);
    await clearLimits();
    expect((await signUp(ip)).code).toBe('TOO_MANY_ACCOUNTS');
    const input = { ip, countryCode: 'IN', maxAccounts: 6, reason };
    const add = (by: ActorIdentity, change = {}) =>
      admin.addNetworkException(database.app, by, { ...input, ...change }, meta);
    await expect(add(officer, { ip: 'office' })).rejects.toBeInstanceOf(ValidationError);
    await expect(add(america)).rejects.toBeInstanceOf(ForbiddenError);
    const { id } = await add(officer);
    expect(id).not.toContain(ip);
    expect((await signUp(ip)).status).toBe(200);
    expect((await signUp(ip)).code).toBe('TOO_MANY_ACCOUNTS');
    expect(await admin.listNetworkExceptions(database.app, america)).toEqual([]);
    await expect(
      admin.removeNetworkException(database.app, america, id, meta),
    ).rejects.toBeInstanceOf(NotFoundError);
    await admin.removeNetworkException(database.app, officer, id, meta);
    expect(await admin.listNetworkExceptions(database.app, officer)).toEqual([]);
  });
});

describe('the network check (rules 21.4.1, 21.4.3 and 21.5.12)', () => {
  const resolve = (by: ActorIdentity, id: string, isAccepted: boolean) =>
    admin.resolveSignUp(database.app, by, { id, isAccepted, reason }, meta);
  const waiting = async (by: ActorIdentity) =>
    (await admin.listSignUps(database.app, by, { status: 'waiting' })).items;

  it('refuses a VPN, and a manual check makes an account that waits', async () => {
    await clearLimits();
    expect(await signUp('203.0.113.5')).toMatchObject({
      status: 403,
      code: 'NETWORK_NOT_PERMITTED',
    });
    const asked = await signUp('203.0.113.5', { manualCheck: true });
    expect(asked.status).toBe(200);
    expect((await signIn(asked)).body.code).toBe('ACCOUNT_WAITS');
    expect(await waiting(america)).toEqual([]);
    const [found] = await waiting(officer);
    expect(found).toMatchObject({ network: 'blocked', sameNetwork: 1 });
    const id = found?.id as string;
    await expect(resolve(america, id, true)).rejects.toBeInstanceOf(NotFoundError);
    await resolve(officer, id, true);
    await expect(resolve(officer, id, false)).rejects.toBeInstanceOf(ConflictError);
    expect((await signIn(asked)).status).toBe(200);
  });

  it('that does not answer makes the account wait, and a refusal is final', async () => {
    await clearLimits();
    const person = await signUp('198.51.100.5');
    expect(person.status).toBe(200);
    const [found] = await waiting(officer);
    expect(found).toMatchObject({ network: 'unknown' });
    await resolve(officer, found?.id as string, false);
    expect((await signIn(person)).body.code).toBe('ACCOUNT_WAITS');
    const session = query(
      `insert into sessions (user_id, token, expires_at) values ($1, 'token', now())`,
      [await idOf(person.email)],
    );
    await expect(session).rejects.toThrow('the sign-up has no approval');
  });

  it('keeps no address in the table', async () => {
    const rows = await query('select * from sign_ups where user_id is not null');
    expect(JSON.stringify(rows)).not.toMatch(/192\.0\.2|203\.0\.113|2001:db8/);
    expect(rows.every((row) => row.email === null)).toBe(true);
  });
});

describe('a reward between two accounts of one address (rules 16.2 and 16.4)', () => {
  it('waits for a person', async () => {
    await clearLimits();
    const add = async (ip: string) => idOf((await signUp(ip)).email);
    const [payer, linked, other] = [
      await add('192.0.2.40'),
      await add('192.0.2.40'),
      await add('192.0.2.41'),
    ];
    const reward = async (earner: string | undefined) => {
      const [need] = await query(
        `insert into needs (author_id, type, title, description, category, country_code,
           reward_type, success_fee, currency, success_conditions, ends_at, status,
           payment_confirmed_at)
         values ($1, 'service', 'A need', 'Text', 'Software', 'IN', 'success', 50000, 'INR',
           'Signed', now() + interval '9 days', 'published', now()) returning id`,
        [payer],
      );
      const [referral] = await query(
        `insert into referrals (need_id, referrer_id, country_code, status, source, candidate_key,
           expires_at, protected_until, consented_at, accepted_at)
         values ($1, $2, 'IN', 'accepted', 'direct', gen_random_uuid()::text, now(), now(), now(),
           now()) returning id`,
        [need.id, earner],
      );
      const [payment] = await query(
        `insert into payments (user_id, country_code, kind, referral_id, amount, currency, price_id,
           provider, status, expires_at, paid_at)
         select $1, 'IN', 'reward', $2, 50000, 'INR', id, 'test', 'paid', now(), now()
         from country_prices where country_code = 'IN' limit 1 returning id`,
        [payer, referral.id],
      );
      const [row] = await query(
        `insert into rewards (referral_id, payment_id, user_id, kind, country_code, amount,
           commission, currency)
         values ($1, $2, $3, 'success', 'IN', 50000, 5000, 'INR') returning on_hold`,
        [referral.id, payment.id, earner],
      );
      return row.on_hold;
    };
    expect(await reward(linked)).toBe(true);
    expect(await reward(other)).toBe(false);
  });
});

describe('a privacy request (rule 15.10)', () => {
  it('gives the person their own data only', async () => {
    const owner = await person();
    await privacy.request(
      database.app,
      owner,
      { kind: 'correct', details: 'My country is not correct.' },
      meta,
    );
    const data = await privacy.exportData(database.app, owner, meta);
    expect(data.user).toMatchObject({ id: owner.userId, countryCode: 'IN' });
    expect(data.user.email).toContain('@example.com');
    const [event] = await query(
      `select action from audit_events where actor_user_id = $1 order by id desc limit 1`,
      [owner.userId],
    );
    expect(event.action).toBe('privacy.exported');
    expect(await privacy.list(database.app, owner)).toHaveLength(1);
    expect(await privacy.list(database.app, officer)).toEqual([]);
  });

  it('for a deletion ends in an erasure after two decisions', async () => {
    const owner = await person();
    const ask = () => privacy.request(database.app, owner, { kind: 'delete' }, meta);
    const { id } = await ask();
    await expect(ask()).rejects.toBeInstanceOf(ConflictError);
    const resolve = (by: ActorIdentity) =>
      admin.resolvePrivacyRequest(database.app, by, { id, isAccepted: true, reason }, meta);
    await expect(resolve(officer)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(resolve(america)).rejects.toBeInstanceOf(NotFoundError);
    await resolve(first);
    await expect(privacy.list(database.app, owner)).rejects.toThrow();
    const removal = (
      await admin.listRemovals(database.app, second, { kind: 'deleted' })
    ).items.find((item) => item.itemId === owner.userId);
    expect(removal).toMatchObject({ erasureReason: 'privacy', isErasureApproved: false });
    const removalId = removal?.id as string;
    await expect(admin.approveErasure(database.app, first, removalId, meta)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await admin.approveErasure(database.app, second, removalId, meta);
    expect(await moderation.eraseDue(database.app)).toBe(1);
    expect(await query('select name from users where id = $1', [owner.userId])).toEqual([
      { name: 'Deleted person' },
    ]);
  });

  it('for a deletion waits until the open money is complete', async () => {
    const [reward] = await query(`select user_id from rewards limit 1`);
    const busy: ActorIdentity = { userId: reward.user_id, authStrength: 'password' };
    await expect(
      privacy.request(database.app, busy, { kind: 'delete' }, meta),
    ).rejects.toBeInstanceOf(ConflictError);
  });
});
