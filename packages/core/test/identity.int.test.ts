import { createHash } from 'node:crypto';
import { contactData } from '@dh/db';
import { addRole, createTestDatabase, type TestDatabase } from '@dh/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as admin from '../src/admin/index.ts';
import { UnauthenticatedError } from '../src/errors.ts';
import {
  createIdentity,
  createTestNetworkCheck,
  type Identity,
  type IdentityOptions,
} from '../src/identity/index.ts';
import { Browser, ORIGIN, Outbox, PASSWORD } from './helpers/browser.ts';
import { SoftAuthenticator } from './helpers/soft-authenticator.ts';
import { totpCode } from './helpers/totp.ts';

let database: TestDatabase;
let identity: Identity;
let limited: Identity;
const outbox = new Outbox();
const logs: string[] = [];
let counter = 0;

const make = (rateLimit: boolean, mailer: IdentityOptions['mailer'] = outbox.mailer) =>
  createIdentity({
    db: database.identity,
    appName: 'DH',
    baseUrl: ORIGIN,
    secret: 'test-secret-that-is-sufficiently-long-0123456789',
    trustedOrigins: [ORIGIN],
    rateLimit,
    network: createTestNetworkCheck(),
    mailer,
    sms: outbox.sms,
    log: (level, message, error) => logs.push(JSON.stringify([level, message, error])),
  });

beforeAll(async () => {
  database = await createTestDatabase();
  identity = make(false);
  limited = make(true);
});
afterAll(() => database.drop());

const query = async (text: string, values: unknown[] = []) =>
  (await database.admin.query(text, values)).rows;
const stored = (email: string) => contactData.encryptForLookup('users.email', email);
const newEmail = () => {
  counter += 1;
  return `person${counter}@example.com`;
};
const signUpBody = (email: string, extra: Record<string, unknown> = {}) => ({
  name: 'Asha Rao',
  email,
  password: PASSWORD,
  countryCode: 'IN',
  ageConfirmed: true,
  ...extra,
});
const follow = (browser: Browser, link: URL) =>
  browser.get(link.pathname.replace('/api/auth', '') + link.search);

/** Signs up and verifies the email address. */
async function signUp(): Promise<{ email: string; id: string }> {
  const email = newEmail();
  const browser = new Browser(identity);
  expect((await browser.post('/sign-up/email', signUpBody(email))).status).toBe(200);
  expect((await follow(browser, outbox.lastLink(email))).status).toBe(302);
  const [user] = await query('select id from users where email = $1', [stored(email)]);
  return { email, id: user.id };
}
async function signIn(email: string, password = PASSWORD): Promise<Browser> {
  const browser = new Browser(identity);
  const reply = await browser.post('/sign-in/email', { email, password });
  expect(reply.status).toBe(200);
  return browser;
}
const session = async (browser: Browser) => identity.authenticate(browser.headers());
const strength = async (browser: Browser) => (await session(browser))?.authStrength;

async function enableTotp(browser: Browser): Promise<{ uri: string; backupCodes: string[] }> {
  const enabled = await browser.post('/two-factor/enable', { password: PASSWORD });
  expect(enabled.status).toBe(200);
  const reply = await browser.post('/two-factor/verify-totp', {
    code: totpCode(enabled.body.totpURI),
  });
  expect(reply.status).toBe(200);
  return { uri: enabled.body.totpURI, backupCodes: enabled.body.backupCodes };
}
async function addPasskey(browser: Browser, authenticator = new SoftAuthenticator(ORIGIN)) {
  const options = await browser.get('/passkey/generate-register-options');
  if (options.status !== 200) return { reply: options, authenticator };
  const reply = await browser.post('/passkey/verify-registration', {
    response: authenticator.register(options.body.challenge),
    name: 'Test key',
  });
  return { reply, authenticator };
}
async function passkeySignIn(authenticator: SoftAuthenticator) {
  const browser = new Browser(identity);
  const options = await browser.get('/passkey/generate-authenticate-options');
  const reply = await browser.post('/passkey/verify-authentication', {
    response: authenticator.authenticate(options.body.challenge),
  });
  return { browser, reply };
}
const makeOld = (userId: string) =>
  query(`update sessions set created_at = now() - interval '20 minutes' where user_id = $1`, [
    userId,
  ]);

describe('sign-up', () => {
  it('makes a user who must verify the email address', async () => {
    const email = newEmail();
    const browser = new Browser(identity);
    const reply = await browser.post('/sign-up/email', signUpBody(email));
    expect(reply.status).toBe(200);
    expect(browser.cookies.size).toBe(0);
    const early = await browser.post('/sign-in/email', { email, password: PASSWORD });
    expect(early).toMatchObject({ status: 403, body: { code: 'EMAIL_NOT_VERIFIED' } });

    const link = outbox.lastLink(email);
    expect(link.origin).toBe(ORIGIN);
    expect((await follow(browser, link)).status).toBe(302);
    // The link alone does not start a session.
    expect(browser.cookies.size).toBe(0);
    expect(await strength(await signIn(email))).toBe('password');
    const [user] = await query(
      'select id, country_code, status, age_confirmed from users where email = $1',
      [stored(email)],
    );
    expect(user).toMatchObject({ country_code: 'IN', status: 'active', age_confirmed: true });
    expect(user.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
  });

  it('does not show that an address exists', async () => {
    const { email } = await signUp();
    const known = await new Browser(identity).post('/sign-up/email', signUpBody(email));
    const unknown = await new Browser(identity).post('/sign-up/email', signUpBody(newEmail()));
    expect(known.status).toBe(unknown.status);
    const shape = (body: any) => ({
      ...body,
      user: { ...body.user, id: 'x', email: 'x', createdAt: 'x', updatedAt: 'x' },
    });
    expect(shape(known.body)).toEqual(shape(unknown.body));
    expect(Object.keys(known.body.user)).toEqual(Object.keys(unknown.body.user));
    expect(known.body.user.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
    // The owner of the address gets an email about it.
    expect(outbox.emails.findLast((item) => item.to === email)?.subject).toMatch(/already/i);
    expect(await query('select 1 from users where email = $1', [stored(email)])).toHaveLength(1);
  });

  it.each([
    ['no country', { countryCode: undefined }, 'INVALID_INPUT'],
    ['a country that does not exist', { countryCode: 'ZZ' }, 'COUNTRY_NOT_AVAILABLE'],
    ['no statement of age', { ageConfirmed: undefined }, 'AGE_CONFIRMATION_REQUIRED'],
    ['an age below 18', { ageConfirmed: false }, 'AGE_CONFIRMATION_REQUIRED'],
    ['a short password', { password: 'only11chars' }, 'PASSWORD_TOO_SHORT'],
    ['a long password', { password: 'x'.repeat(129) }, 'PASSWORD_TOO_LONG'],
    ['a status', { status: 'active' }, 'INVALID_INPUT'],
    ['a role', { role: 'global_superadmin' }, 'INVALID_INPUT'],
    ['a verified email address', { emailVerified: true }, 'INVALID_INPUT'],
  ])('refuses %s', async (_name, extra, code) => {
    const email = newEmail();
    const reply = await new Browser(identity).post('/sign-up/email', signUpBody(email, extra));
    expect(reply).toMatchObject({ status: 400, body: { code } });
    expect(await query('select 1 from users where email = $1', [stored(email)])).toEqual([]);
  });

  it('refuses a country that is not active, also for an address that exists', async () => {
    const { email } = await signUp();
    await query(`update countries set status = 'stopped' where code = 'US'`);
    try {
      for (const address of [email, newEmail()]) {
        const reply = await new Browser(identity).post(
          '/sign-up/email',
          signUpBody(address, { countryCode: 'US' }),
        );
        expect(reply).toMatchObject({ status: 400, body: { code: 'COUNTRY_NOT_AVAILABLE' } });
      }
    } finally {
      await query(`update countries set status = 'active' where code = 'US'`);
    }
  });
});

describe('sign-in and password reset', () => {
  it('gives the same answer for an unknown address and an incorrect password', async () => {
    const { email } = await signUp();
    const browser = new Browser(identity);
    const wrong = await browser.post('/sign-in/email', { email, password: 'wrong password 1' });
    const unknown = await browser.post('/sign-in/email', {
      email: newEmail(),
      password: 'wrong password 1',
    });
    expect(wrong).toMatchObject({ status: 401, body: { code: 'INVALID_EMAIL_OR_PASSWORD' } });
    expect([unknown.status, unknown.body]).toEqual([wrong.status, wrong.body]);
  });

  it('gives the same answer to a request for a reset or a verification email', async () => {
    const { email } = await signUp();
    const browser = new Browser(identity);
    for (const path of ['/request-password-reset', '/send-verification-email']) {
      const known = await browser.post(path, { email });
      const unknown = await browser.post(path, { email: newEmail() });
      expect(known.status).toBe(200);
      expect([unknown.status, unknown.body]).toEqual([known.status, known.body]);
    }
  });

  it('does not show an unverified account when the mail server is slow or stops', async () => {
    const email = newEmail();
    await new Browser(identity).post('/sign-up/email', signUpBody(email));
    let finish = () => {};
    const slow = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const mailers = [
      { send: () => Promise.reject(new Error('The mail server does not operate.')) },
      { send: () => slow },
    ];
    for (const mailer of mailers) {
      const browser = new Browser(make(false, mailer));
      const work = browser.post('/send-verification-email', { email });
      const reply = await Promise.race([
        work,
        new Promise<'too slow'>((resolve) => setTimeout(resolve, 3000, 'too slow')),
      ]);
      finish();
      expect(reply).toMatchObject({ status: 200, body: { status: true } });
    }
  });

  it('resets the password one time, and ends all sessions', async () => {
    const { email } = await signUp();
    const old = await signIn(email);
    const browser = new Browser(identity);
    await browser.post('/request-password-reset', { email, redirectTo: '/reset-password' });
    const opened = await follow(browser, outbox.lastLink(email));
    expect(opened.status).toBe(302);
    const target = new URL(opened.headers.get('location') as string, ORIGIN);
    expect(target.origin + target.pathname).toBe(`${ORIGIN}/reset-password`);
    const body = { token: target.searchParams.get('token'), newPassword: 'a new long password' };
    expect((await browser.post('/reset-password', body)).status).toBe(200);
    expect((await browser.post('/reset-password', body)).status).toBe(400);
    expect(await session(old)).toBeNull();
    await signIn(email, 'a new long password');
  });

  it('refuses a redirect to a different site', async () => {
    const reply = await new Browser(identity).post('/request-password-reset', {
      email: newEmail(),
      redirectTo: 'https://evil.example/reset',
    });
    expect(reply.status).toBe(403);
  });

  it('refuses a state change from a different origin', async () => {
    const { email } = await signUp();
    const browser = await signIn(email);
    const headers = browser.headers({ 'content-type': 'application/json' });
    headers.set('origin', 'https://evil.example');
    const response = await identity.handle(
      new Request(`${ORIGIN}/api/auth/sign-out`, { method: 'POST', headers, body: '{}' }),
    );
    expect(response.status).toBe(403);
    expect(await session(browser)).not.toBeNull();
  });
});

describe('the strength of a session', () => {
  it('is mfa after a two-factor sign-in, and password before it', async () => {
    const { email, id } = await signUp();
    const first = await signIn(email);
    const { uri } = await enableTotp(first);
    // The setup alone does not make the session strong.
    expect(await strength(first)).toBe('password');

    const browser = new Browser(identity);
    const start = await browser.post('/sign-in/email', { email, password: PASSWORD });
    expect(start.body).toMatchObject({ twoFactorRedirect: true, twoFactorMethods: ['totp'] });
    expect(await session(browser)).toBeNull();
    const wrong = await browser.post('/two-factor/verify-totp', { code: '000000' });
    expect(wrong.status).toBe(401);
    expect(await session(browser)).toBeNull();
    const done = await browser.post('/two-factor/verify-totp', { code: totpCode(uri) });
    expect(done.status).toBe(200);
    expect(await strength(browser)).toBe('mfa');

    const events = await query(
      `select action, metadata from audit_events where actor_user_id = $1 order by id`,
      [id],
    );
    expect(events).toEqual([
      { action: 'user.signed_up', metadata: {} },
      { action: 'user.signed_in_strong', metadata: { authStrength: 'mfa' } },
    ]);
  });

  it('is mfa after a backup code, which operates one time', async () => {
    const { email } = await signUp();
    const { backupCodes } = await enableTotp(await signIn(email));
    const use = async () => {
      const browser = await signIn(email);
      const reply = await browser.post('/two-factor/verify-backup-code', { code: backupCodes[0] });
      return { browser, reply };
    };
    const first = await use();
    expect(first.reply.status).toBe(200);
    expect(await strength(first.browser)).toBe('mfa');
    expect((await use()).reply.status).toBe(401);
  });

  it('is passkey after a passkey sign-in, and stays password when a passkey is added', async () => {
    const { email, id } = await signUp();
    const browser = await signIn(email);
    const { reply, authenticator } = await addPasskey(browser);
    expect(reply.status).toBe(200);
    expect(await strength(browser)).toBe('password');
    const signedIn = await passkeySignIn(authenticator);
    expect(signedIn.reply.status).toBe(200);
    expect(await session(signedIn.browser)).toMatchObject({ userId: id, authStrength: 'passkey' });
    // A later sign-in with a password is not strong.
    expect(await strength(await signIn(email))).toBe('password');
  });

  it('refuses a passkey that did not verify the person', async () => {
    const { email } = await signUp();
    const weak = new SoftAuthenticator(ORIGIN, { userVerified: false });
    const { reply } = await addPasskey(await signIn(email), weak);
    expect(reply.status).toBe(400);
  });

  it('refuses a passkey answer from a different site', async () => {
    const { email } = await signUp();
    const { authenticator } = await addPasskey(await signIn(email));
    const browser = new Browser(identity);
    const options = await browser.get('/passkey/generate-authenticate-options');
    const answer = authenticator.authenticate(options.body.challenge);
    const data = JSON.parse(Buffer.from(answer.response.clientDataJSON, 'base64url').toString());
    answer.response.clientDataJSON = Buffer.from(
      JSON.stringify({ ...data, origin: 'https://evil.example' }),
    ).toString('base64url');
    const reply = await browser.post('/passkey/verify-authentication', { response: answer });
    expect(reply.status).toBe(400);
    expect(await session(browser)).toBeNull();
  });

  it('cannot come from the user', async () => {
    const { email } = await signUp();
    const browser = new Browser(identity);
    await browser.post('/sign-in/email', { email, password: PASSWORD, authStrength: 'mfa' });
    expect(await strength(browser)).toBe('password');
    expect((await browser.post('/update-session', { authStrength: 'mfa' })).status).toBe(404);
    expect(await strength(browser)).toBe('password');
  });

  it('does not permit a trusted device to replace the second factor', async () => {
    const { email } = await signUp();
    const { uri } = await enableTotp(await signIn(email));
    const browser = await signIn(email);
    const reply = await browser.post('/two-factor/verify-totp', {
      code: totpCode(uri),
      trustDevice: true,
    });
    expect(reply).toMatchObject({ status: 400, body: { code: 'INVALID_INPUT' } });
  });

  it('does not permit a code check that makes no session', async () => {
    const { email } = await signUp();
    const { uri } = await enableTotp(await signIn(email));
    const reply = await (await signIn(email)).post('/two-factor/verify-totp', {
      code: totpCode(uri),
      disableSession: true,
    });
    expect(reply).toMatchObject({ status: 400, body: { code: 'INVALID_INPUT' } });
  });

  it('stays after a password change, and does not count as a new sign-in', async () => {
    const { email, id } = await signUp();
    const { uri } = await enableTotp(await signIn(email));
    const browser = await signIn(email);
    await browser.post('/two-factor/verify-totp', { code: totpCode(uri) });
    const reply = await browser.post('/change-password', {
      currentPassword: PASSWORD,
      newPassword: 'a new long password',
      revokeOtherSessions: true,
    });
    expect(reply.status).toBe(200);
    expect(await strength(browser)).toBe('mfa');
    expect(await query('select 1 from sessions where user_id = $1', [id])).toHaveLength(1);
    expect(
      await query(
        `select 1 from audit_events where actor_user_id = $1 and action = 'user.signed_in_strong'`,
        [id],
      ),
    ).toHaveLength(1);
  });

  it('becomes password when the user removes two-factor', async () => {
    const { email } = await signUp();
    const { uri } = await enableTotp(await signIn(email));
    const browser = await signIn(email);
    await browser.post('/two-factor/verify-totp', { code: totpCode(uri) });
    expect((await browser.post('/two-factor/disable', { password: PASSWORD })).status).toBe(200);
    expect(await strength(browser)).toBe('password');
  });
});

describe('a change of a factor', () => {
  const changes: [string, (browser: Browser) => Promise<{ status: number; body: any }>][] = [
    ['two-factor setup', (b) => b.post('/two-factor/enable', { password: PASSWORD })],
    ['two-factor removal', (b) => b.post('/two-factor/disable', { password: PASSWORD })],
    [
      'new backup codes',
      (b) => b.post('/two-factor/generate-backup-codes', { password: PASSWORD }),
    ],
    ['a code for the setup', (b) => b.post('/two-factor/verify-totp', { code: '123456' })],
    ['passkey options', (b) => b.get('/passkey/generate-register-options')],
    ['passkey registration', (b) => b.post('/passkey/verify-registration', { response: {} })],
    [
      'passkey removal',
      (b) => b.post('/passkey/delete-passkey', { id: '01990000-0000-7000-8000-000000000000' }),
    ],
    [
      'passkey name',
      (b) =>
        b.post('/passkey/update-passkey', {
          id: '01990000-0000-7000-8000-000000000000',
          name: 'X',
        }),
    ],
    [
      'password change',
      (b) => b.post('/change-password', { currentPassword: PASSWORD, newPassword: 'x'.repeat(12) }),
    ],
  ];

  it.each(changes)('needs a fresh session: %s', async (_name, change) => {
    const { email, id } = await signUp();
    const browser = await signIn(email);
    await makeOld(id);
    expect(await change(browser)).toMatchObject({
      status: 403,
      body: { code: 'SESSION_NOT_FRESH' },
    });
  });

  it.each(changes)('needs the present factor, if there is one: %s', async (_name, change) => {
    const { email } = await signUp();
    await addPasskey(await signIn(email));
    // This person knows only the password.
    const browser = await signIn(email);
    expect(await change(browser)).toMatchObject({
      status: 403,
      body: { code: 'STRONG_FACTOR_REQUIRED' },
    });
  });

  it('needs a session', async () => {
    for (const [, change] of changes) {
      expect((await change(new Browser(identity))).status).toBe(401);
    }
  });

  it('is possible with a fresh session that used the present factor', async () => {
    const { email } = await signUp();
    const { authenticator } = await addPasskey(await signIn(email));
    const { browser } = await passkeySignIn(authenticator);
    await enableTotp(browser);
    expect(await strength(browser)).toBe('passkey');
    const list = await browser.get('/passkey/list-user-passkeys');
    expect((await browser.post('/passkey/delete-passkey', { id: list.body[0].id })).status).toBe(
      200,
    );
  });

  it('cannot remove the passkey of a different person', async () => {
    const owner = await signUp();
    const ownerBrowser = await signIn(owner.email);
    await addPasskey(ownerBrowser);
    const [key] = await query('select id from passkeys where user_id = $1', [owner.id]);
    const other = await signIn((await signUp()).email);
    const reply = await other.post('/passkey/delete-passkey', { id: key.id });
    expect(reply.status).toBeGreaterThanOrEqual(400);
    expect(await query('select 1 from passkeys where id = $1', [key.id])).toHaveLength(1);
  });
});

describe('a suspended user', () => {
  it('loses the sessions, and cannot sign in by password, passkey or two-factor', async () => {
    const boss = await signUp();
    await addRole(database, boss.id, 'global_superadmin');
    const { email, id } = await signUp();
    const browser = await signIn(email);
    const { authenticator } = await addPasskey(browser);
    const strongBrowser = (await passkeySignIn(authenticator)).browser;
    const { uri, backupCodes } = await enableTotp(strongBrowser);
    // This sign-in waits for the second factor during the suspension.
    const waiting = await signIn(email);
    const waitingBackup = await signIn(email);

    await admin.suspendUser(
      database.app,
      { userId: boss.id, authStrength: 'mfa' },
      { userId: id, reason: 'Because of a test' },
      { requestId: null },
    );

    expect(await session(browser)).toBeNull();
    expect(await session(strongBrowser)).toBeNull();
    const unavailable = { status: 403, body: { code: 'ACCOUNT_UNAVAILABLE' } };
    expect(
      await new Browser(identity).post('/sign-in/email', { email, password: PASSWORD }),
    ).toMatchObject(unavailable);
    // Without the correct password, the answer does not show the suspension.
    expect(
      await new Browser(identity).post('/sign-in/email', { email, password: 'wrong password 1' }),
    ).toMatchObject({ status: 401, body: { code: 'INVALID_EMAIL_OR_PASSWORD' } });
    expect((await passkeySignIn(authenticator)).reply).toMatchObject(unavailable);
    expect(await waiting.post('/two-factor/verify-totp', { code: totpCode(uri) })).toMatchObject(
      unavailable,
    );
    expect(
      await waitingBackup.post('/two-factor/verify-backup-code', { code: backupCodes[1] }),
    ).toMatchObject(unavailable);
    expect(await query('select 1 from sessions where user_id = $1', [id])).toEqual([]);
  });
});

describe('phone verification', () => {
  it('saves the number of the signed-in user after the correct code', async () => {
    const { email, id } = await signUp();
    const browser = await signIn(email);
    const phoneNumber = '+919876500001';
    expect((await browser.post('/phone-number/send-otp', { phoneNumber })).status).toBe(200);
    const wrong = await browser.post('/phone-number/verify', {
      phoneNumber,
      code: '000000',
      updatePhoneNumber: true,
    });
    expect(wrong.status).toBe(400);
    const reply = await browser.post('/phone-number/verify', {
      phoneNumber,
      code: outbox.lastCode(phoneNumber),
      updatePhoneNumber: true,
    });
    expect(reply.status).toBe(200);
    expect(
      await query('select phone_number, phone_number_verified from users where id = $1', [id]),
    ).toEqual([
      {
        phone_number: contactData.encryptForLookup('users.phone_number', phoneNumber),
        phone_number_verified: true,
      },
    ]);
    expect(await strength(browser)).toBe('password');

    // A code by phone must never start a session.
    await browser.post('/phone-number/send-otp', { phoneNumber });
    const code = outbox.lastCode(phoneNumber);
    const visitor = new Browser(identity);
    for (const body of [
      { phoneNumber, code },
      { phoneNumber, code, updatePhoneNumber: true },
    ]) {
      expect((await visitor.post('/phone-number/verify', body)).status).toBe(401);
    }
    expect((await browser.post('/phone-number/verify', { phoneNumber, code })).status).toBe(400);
    expect(visitor.cookies.size).toBe(0);
  });

  it('refuses an incorrect number and a visitor', async () => {
    const browser = await signIn((await signUp()).email);
    expect((await browser.post('/phone-number/send-otp', { phoneNumber: '12345' })).status).toBe(
      400,
    );
    const visitor = await new Browser(identity).post('/phone-number/send-otp', {
      phoneNumber: '+919876500002',
    });
    expect(visitor.status).toBe(401);
    expect(outbox.texts.some((text) => text.to === '+919876500002')).toBe(false);
  });
});

describe('stored contact data (rule 15.3)', () => {
  /** All rows of all tables, as text. */
  async function dump(): Promise<string> {
    const tables = await query(
      `select format('%I.%I', schemaname, tablename) as name from pg_tables
       where schemaname in ('public', 'pgboss') and tablename <> 'spatial_ref_sys'`,
    );
    const parts: string[] = [];
    for (const { name } of tables) {
      const [row] = await query(
        `select coalesce(string_agg(t::text, ' '), '') as text from ${name} t`,
      );
      parts.push(row.text);
    }
    return parts.join(' ');
  }

  it('keeps no email address, phone number or code in plain text', async () => {
    const { email, id } = await signUp();
    const browser = await signIn(email);
    const phoneNumber = '+919876500077';
    const send = () => browser.post('/phone-number/send-otp', { phoneNumber });
    await send();
    const code = outbox.lastCode(phoneNumber);
    await browser.post('/phone-number/verify', { phoneNumber, code, updatePhoneNumber: true });
    await send();
    // These requests wait for a second step. Thus, their rows stay in `verifications`.
    expect((await browser.get('/passkey/generate-register-options')).status).toBe(200);
    await new Browser(limited, '203.0.113.90').post('/request-password-reset', { email });
    await limited.flush();

    const text = await dump();
    expect(text).toContain(id);
    expect(text).not.toMatch(/@example\.com/i);
    expect(text).not.toContain(phoneNumber.slice(1));
    expect(text).not.toContain(`${outbox.lastCode(phoneNumber)}:0`);
    // A hash without a key is not sufficient. A person can calculate it for each phone number.
    for (const value of [email, phoneNumber]) {
      for (const encoding of ['hex', 'base64url'] as const) {
        expect(text).not.toContain(createHash('sha256').update(value).digest(encoding));
      }
    }
  });

  it('refuses a second account with the same address or phone number', async () => {
    const first = await signUp();
    const second = await signUp();
    const phoneNumber = '+919876500078';
    const verify = async (email: string) => {
      const browser = await signIn(email);
      await browser.post('/phone-number/send-otp', { phoneNumber });
      const code = outbox.lastCode(phoneNumber);
      return browser.post('/phone-number/verify', { phoneNumber, code, updatePhoneNumber: true });
    };
    expect((await verify(first.email)).status).toBe(200);
    expect((await verify(second.email)).status).toBe(400);
    await new Browser(identity).post('/sign-up/email', signUpBody(first.email.toUpperCase()));
    expect(await query('select 1 from users where email = $1', [stored(first.email)])).toHaveLength(
      1,
    );
  });
});

describe('the profile', () => {
  it('saves a name without the spaces around it', async () => {
    const email = newEmail();
    const name = `  Asha${' '.repeat(5000)}`;
    await new Browser(identity).post('/sign-up/email', signUpBody(email, { name }));
    const saved = () => query('select name from users where email = $1', [stored(email)]);
    expect(await saved()).toEqual([{ name: 'Asha' }]);
    await follow(new Browser(identity), outbox.lastLink(email));
    const browser = await signIn(email);
    expect((await browser.post('/update-user', { name: ' Ravi ' })).status).toBe(200);
    expect(await saved()).toEqual([{ name: 'Ravi' }]);
  });

  it('permits a change of the name only', async () => {
    const { email, id } = await signUp();
    const browser = await signIn(email);
    expect((await browser.post('/update-user', { name: 'New Name' })).status).toBe(200);
    for (const extra of [
      { countryCode: 'US' },
      { status: 'active' },
      { ageConfirmed: false },
      { image: 'https://example.com/x.png' },
      { phoneNumber: '+919876500003' },
    ]) {
      expect((await browser.post('/update-user', { name: 'X', ...extra })).status).toBe(400);
    }
    expect(await query('select name, country_code from users where id = $1', [id])).toEqual([
      { name: 'New Name', country_code: 'IN' },
    ]);
  });
});

describe('endpoints that are not on the list', () => {
  it.each([
    ['POST', '/sign-in/phone-number'],
    ['POST', '/phone-number/request-password-reset'],
    ['POST', '/phone-number/reset-password'],
    ['POST', '/sign-in/social'],
    ['POST', '/change-email'],
    ['POST', '/delete-user'],
    ['POST', '/update-session'],
    ['GET', '/list-sessions'],
    ['POST', '/two-factor/get-totp-uri'],
    ['POST', '/two-factor/send-otp'],
    ['GET', '/sign-in/email/../../update-session'],
    ['POST', '//update-session'],
    ['POST', '/update-session/'],
    ['POST', '/%75pdate-session'],
  ])('gives 404 for %s %s', async (method, path) => {
    const browser = await signIn((await signUp()).email);
    const reply = await browser.send(method, path, method === 'POST' ? {} : undefined);
    expect(reply.status).toBe(404);
  });
});

describe('sessions of the user', () => {
  it('lists them without tokens, and ends one', async () => {
    const { email, id } = await signUp();
    const first = await signIn(email);
    const second = await signIn(email);
    const current = await session(second);
    const list = await identity.listSessions(id);
    expect(list).toHaveLength(2);
    expect(JSON.stringify(list)).not.toContain('token');
    const other = list.find((item) => item.id !== current?.sessionId);
    await identity.revokeSession(id, other?.id as string);
    expect(await session(first)).toBeNull();
    expect(await session(second)).not.toBeNull();
  });

  it('does not end a session of a different person', async () => {
    const owner = await signUp();
    const browser = await signIn(owner.email);
    const target = (await session(browser))?.sessionId as string;
    const other = await signUp();
    await expect(identity.revokeSession(other.id, target)).rejects.toThrow();
    expect(await session(browser)).not.toBeNull();
  });

  it('refuses a cookie with an incorrect signature, and an old session', async () => {
    const { email, id } = await signUp();
    const browser = await signIn(email);
    const [name, value] = [...browser.cookies].find(([key]) => key.includes('session_token')) as [
      string,
      string,
    ];
    browser.cookies.set(name, `${value.slice(0, -8)}AAAAAAA%3D`);
    expect(await session(browser)).toBeNull();
    browser.cookies.set(name, value);
    expect(await session(browser)).not.toBeNull();
    await query(`update sessions set expires_at = now() - interval '1 minute' where user_id = $1`, [
      id,
    ]);
    expect(await session(browser)).toBeNull();
    expect(new UnauthenticatedError().code).toBe('UNAUTHENTICATED');
  });
});

describe('request limits', () => {
  it('limits sign-in for each address, in the database', async () => {
    const attempt = (ip: string) =>
      new Browser(limited, ip).post('/sign-in/email', {
        email: 'nobody@example.com',
        password: 'wrong password 1',
      });
    const statuses: number[] = [];
    for (let index = 0; index < 11; index += 1)
      statuses.push((await attempt('203.0.113.1')).status);
    expect(statuses).toEqual([...Array(10).fill(401), 429]);
    expect((await attempt('203.0.113.2')).status).toBe(401);
    expect(await query('select 1 from rate_limits')).not.toEqual([]);
  });

  it('limits the emails to one address, for each sender', async () => {
    const { email } = await signUp();
    const statuses: number[] = [];
    for (let index = 0; index < 7; index += 1) {
      const browser = new Browser(limited, `203.0.113.${20 + index}`);
      statuses.push((await browser.post('/request-password-reset', { email })).status);
    }
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429, 429]);
  });

  it('limits sign-up for one address, for each sender, also if the address is new', async () => {
    const { email } = await signUp();
    for (const [block, address] of [email, newEmail()].entries()) {
      const statuses: number[] = [];
      for (let index = 0; index < 6; index += 1) {
        const browser = new Browser(limited, `203.0.${114 + block}.${index + 1}`);
        // The letter case must not make a new limit.
        const written = index % 2 ? address.toUpperCase() : address;
        statuses.push((await browser.post('/sign-up/email', signUpBody(written))).status);
      }
      expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
    }
  });

  it.each<[string, number, () => unknown]>([
    ['/sign-up/email', 5, () => signUpBody(newEmail())],
    ['/two-factor/verify-totp', 10, () => ({ code: '123456' })],
    ['/two-factor/verify-backup-code', 10, () => ({ code: 'abcde-fghij' })],
    ['/passkey/verify-authentication', 10, () => ({ response: {} })],
  ])('limits %s for each sender', async (path, max, body) => {
    const statuses: number[] = [];
    for (let index = 0; index <= max; index += 1) {
      statuses.push((await new Browser(limited, '198.51.100.7').post(path, body())).status);
    }
    expect(statuses.indexOf(429)).toBe(max);
  });

  it('limits the text messages of one user', async () => {
    const { email } = await signUp();
    const statuses: number[] = [];
    const signedIn = await signIn(email);
    for (let index = 0; index < 6; index += 1) {
      const browser = new Browser(limited, `203.0.113.${40 + index}`);
      for (const [name, value] of signedIn.cookies) browser.cookies.set(name, value);
      const phoneNumber = `+91987651000${index}`;
      statuses.push((await browser.post('/phone-number/send-otp', { phoneNumber })).status);
    }
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
  });
});

it('writes no contact data, code or token to the log', () => {
  const text = logs.join('\n');
  expect(text).not.toMatch(/@example\.com/);
  expect(text).not.toContain(PASSWORD);
  expect(text).not.toMatch(/\+9198765/);
});
