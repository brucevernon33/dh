import { type ActorIdentity, withActor, withContext } from '@dh/db';
import { addPlan, addRole, addUser, createTestDatabase, type TestDatabase } from '@dh/db/testing';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  StrongFactorRequiredError,
  ValidationError,
} from '../src/errors.ts';
import * as core from '../src/index.ts';
import { Outbox } from './helpers/browser.ts';

const { money, needs, notifications, organisations, referrals, search } = core;

let database: TestDatabase;
let author: ActorIdentity;
let referrer: ActorIdentity;
let second: ActorIdentity;
let admin: ActorIdentity;
const outbox = new Outbox();
const app = { appName: 'DH', baseUrl: 'http://localhost:3000', mailer: outbox.mailer };
const meta = { requestId: 'request-1' };
const weak = (userId: string): ActorIdentity => ({ userId, authStrength: 'password' });
const DAY = 24 * 60 * 60 * 1000;
let counter = 0;
const newEmail = () => `candidate${++counter}@example.com`;
const query = async (text: string, values: unknown[] = []) =>
  (await database.admin.query(text, values)).rows;

const needInput = (extra: Partial<core.needs.NeedInput> = {}): core.needs.NeedInput => ({
  type: 'service',
  title: 'A new accounting system',
  description: 'We look for a team that can install it.',
  category: 'Software',
  countryCode: 'IN',
  city: 'Pune',
  remote: false,
  rewardType: 'both',
  acceptedFee: 50_000,
  successFee: 500_000,
  successConditions: 'The contract is signed.',
  endsAt: new Date(Date.now() + 30 * DAY),
  ...extra,
});
const publish = async (extra: Partial<core.needs.NeedInput> = {}, by = author) => {
  const need = await needs.create(database.app, by, needInput(extra), meta);
  return needs.submit(database.app, by, { needId: need.id, paymentConfirmed: true }, meta);
};
const candidate = (extra: Partial<core.referrals.SendInput> = {}): core.referrals.SendInput => ({
  name: 'Ravi Kumar',
  email: newEmail(),
  phoneNumber: '+919876500010',
  note: 'They did this work for me.',
  permissionConfirmed: true,
  ...extra,
});
const send = (needId: string, input = candidate(), by = referrer) =>
  referrals.send(database.app, by, needId, input, meta);

/** Gives all new outbox events to the message consumer, as the worker does. */
const deliver = () =>
  core.outbox.publishPending(database.app, async (event) => {
    await notifications.deliver(database.app, event, app);
  });
const tokenFor = async (email: string) => {
  await deliver();
  return outbox.lastLink(email).pathname.split('/').at(-1) as string;
};
const codeFor = (email: string) =>
  outbox.emails.findLast((item) => item.to === email)?.text.match(/\b\d{6}\b/)?.[0] as string;
async function answer(email: string, decision: core.referrals.ConsentDecision) {
  const token = await tokenFor(email);
  await referrals.requestConsentCode(database.app, token, app);
  const code = codeFor(email);
  await referrals.decideConsent(database.app, token, { code, decision }, meta);
  return token;
}
/** Makes a referral with consent. */
async function consented(needId?: string) {
  const input = candidate();
  const referral = await send(needId ?? (await publish()).id, input);
  const token = await answer(input.email, 'give');
  return { id: referral.id, email: input.email, token };
}
const provider = money.createTestProvider('http://localhost:3000');
/** Pays the reward. The payment has its own tests. */
async function accept(referralId: string, by: ActorIdentity = author) {
  const input = { referralId, termsAccepted: true };
  const { paymentId } = await money.startAcceptance(database.app, provider, by, input);
  const [payment] = await query('select amount, currency from payments where id = $1', [paymentId]);
  const { body, headers } = money.signTestEvent({
    id: paymentId,
    type: 'paid',
    paymentId,
    amount: Number(payment.amount),
    currency: payment.currency,
  });
  await money.receiveEvent(database.app, provider, body, headers);
  return referrals.get(database.app, by, referralId);
}
const act = (
  action: 'accept' | 'start' | 'succeed',
  referralId: string,
  by: ActorIdentity = author,
) =>
  action === 'accept'
    ? accept(referralId, by)
    : referrals[action](database.app, by, { referralId }, meta);
const reject = (referralId: string, by = author, reason = 'The skills do not agree.') =>
  referrals.reject(database.app, by, { referralId, reason }, meta);
const get = (id: string, by: ActorIdentity) => referrals.get(database.app, by, id);

beforeAll(async () => {
  database = await createTestDatabase();
  author = weak(await addUser(database, { name: 'Asha Rao', email: 'author@example.com' }));
  referrer = weak(await addUser(database, { name: 'Bela Shah', email: 'referrer@example.com' }));
  second = weak(await addUser(database));
  for (const { userId } of [author, referrer, second]) await addPlan(database, userId);
  const adminId = await addUser(database);
  await addPlan(database, adminId);
  await addRole(database, adminId, 'admin', 'IN');
  admin = { userId: adminId, authStrength: 'mfa' };
});
afterAll(() => database.drop());
// The limit for each day counts only the referrals of one test.
beforeEach(() => query(`update referrals set created_at = created_at - interval '1 day'`));

describe('a need', () => {
  it('starts as a draft that only its author sees, with the currency of its country', async () => {
    const need = await needs.create(database.app, author, needInput(), meta);
    expect(need).toMatchObject({
      status: 'draft',
      currency: 'INR',
      requesterName: 'Asha Rao',
      protectionDays: 180,
      permissions: {
        edit: true,
        submit: true,
        approve: false,
        close: true,
        refer: false,
        promote: false,
      },
    });
    await expect(needs.get(database.app, second, need.id)).rejects.toThrow(NotFoundError);
  });

  it('needs a payment confirmation before it is public (rule 2.13)', async () => {
    const need = await needs.create(database.app, author, needInput(), meta);
    await expect(
      needs.submit(database.app, author, { needId: need.id, paymentConfirmed: false }, meta),
    ).rejects.toThrow(ValidationError);
    const published = await needs.submit(
      database.app,
      author,
      { needId: need.id, paymentConfirmed: true },
      meta,
    );
    expect(published).toMatchObject({ status: 'published', permissions: { promote: true } });
    const seen = await needs.get(database.app, second, need.id);
    expect(seen.permissions).toEqual({
      edit: false,
      submit: false,
      approve: false,
      close: false,
      refer: true,
      promote: false,
    });
    const list = await search.needs({ db: database.app, index: null }, second, {
      type: 'service',
      country: 'IN',
    });
    expect(list.items.map((item) => item.id)).toContain(need.id);
  });

  it.each<[string, Partial<core.needs.NeedInput>]>([
    ['an email address in the text', { description: 'Write to me@example.com' }],
    ['a phone number in the title', { title: 'Call +91 98765 00001' }],
    ['a contact in the city', { city: 'a@b.co' }],
    ['a missing fee', { rewardType: 'both', successFee: null }],
    ['a fee that the reward type does not use', { rewardType: 'success' }],
    ['a fee that is zero', { acceptedFee: 0 }],
    [
      'a payment that the provider refuses',
      { rewardType: 'accepted', acceptedFee: 99, successFee: null },
    ],
    ['an end date in the past', { endsAt: new Date(Date.now() - DAY) }],
    ['an end date after more than one year', { endsAt: new Date(Date.now() + 400 * DAY) }],
    ['an unknown country', { countryCode: 'ZZ' }],
  ])('refuses %s', async (_, extra) => {
    await expect(needs.create(database.app, author, needInput(extra), meta)).rejects.toThrow(
      ValidationError,
    );
  });

  it('changes only as a draft and only by its author', async () => {
    const need = await needs.create(database.app, author, needInput(), meta);
    const change = (by: ActorIdentity) =>
      needs.update(database.app, by, need.id, needInput({ title: 'New title' }), meta);
    await expect(change(second)).rejects.toThrow(NotFoundError);
    expect((await change(author)).title).toBe('New title');
    await needs.submit(database.app, author, { needId: need.id, paymentConfirmed: true }, meta);
    await expect(change(author)).rejects.toThrow(ConflictError);
  });

  it('accepts no referral after it closes', async () => {
    const need = await publish();
    await expect(needs.close(database.app, second, need.id, meta)).rejects.toThrow(ForbiddenError);
    expect((await needs.close(database.app, author, need.id, meta)).status).toBe('closed');
    await expect(send(need.id)).rejects.toThrow(NotFoundError);
  });

  it('accepts no referral after its end date', async () => {
    const need = await publish();
    await query(`update needs set ends_at = now() - interval '1 minute' where id = $1`, [need.id]);
    await expect(send(need.id)).rejects.toThrow(ConflictError);
    const list = await search.needs({ db: database.app, index: null }, second, {});
    expect(list.items.map((item) => item.id)).not.toContain(need.id);
  });
});

describe('a need of an organisation (rule 4.6)', () => {
  const join = (organisationId: string, userId: string, role: string) =>
    query('insert into organisation_members (organisation_id, user_id, role) values ($1, $2, $3)', [
      organisationId,
      userId,
      role,
    ]);

  it('goes public only after an approver approves it', async () => {
    const organisation = await organisations.create(
      database.app,
      author,
      { name: 'Acme', countryCode: 'IN' },
      meta,
    );
    const poster = weak(await addUser(database));
    const viewer = weak(await addUser(database));
    await join(organisation.id, poster.userId, 'poster');
    await join(organisation.id, viewer.userId, 'viewer');
    const input = needInput({ organisationId: organisation.id });
    await expect(needs.create(database.app, viewer, input, meta)).rejects.toThrow(ForbiddenError);
    await expect(needs.create(database.app, second, input, meta)).rejects.toThrow(ForbiddenError);

    const need = await needs.create(database.app, poster, input, meta);
    expect(need.requesterName).toBe('Acme');
    const submit = { needId: need.id, paymentConfirmed: true };
    expect((await needs.submit(database.app, poster, submit, meta)).status).toBe(
      'pending_approval',
    );
    await expect(needs.approve(database.app, poster, need.id, meta)).rejects.toThrow(
      ForbiddenError,
    );
    const back = await needs.returnToDraft(
      database.app,
      author,
      { needId: need.id, reason: 'Add more detail.' },
      meta,
    );
    expect(back).toMatchObject({ status: 'draft', returnReason: 'Add more detail.' });
    await needs.submit(database.app, poster, submit, meta);
    expect((await needs.approve(database.app, author, need.id, meta)).status).toBe('published');

    // A member cannot earn a reward from their own organisation.
    await expect(send(need.id, candidate(), viewer)).rejects.toThrow(ForbiddenError);
    // The poster can see the referrals, but cannot decide.
    const { id } = await consented(need.id);
    expect((await get(id, poster)).actions).toEqual([]);
    await expect(act('accept', id, poster)).rejects.toThrow(ForbiddenError);
    expect((await act('accept', id)).status).toBe('accepted');
    const mine = await needs.listMine(database.app, poster, {});
    expect(mine.items.map((item) => item.id)).toEqual([need.id]);
  });
});

describe('a referral', () => {
  it('goes through all states, and shows the candidate data only after acceptance', async () => {
    const need = await publish();
    const input = candidate();
    const sent = await send(need.id, input);
    expect(sent).toMatchObject({ status: 'sent', role: 'referrer', referrerName: 'Bela Shah' });
    expect(sent.candidate).toEqual({
      name: input.name,
      email: input.email,
      phoneNumber: input.phoneNumber,
    });
    const before = await get(sent.id, author);
    expect(before).toMatchObject({ role: 'requester', candidate: null, note: null, actions: [] });
    await expect(act('accept', sent.id)).rejects.toThrow(ConflictError);
    await expect(get(sent.id, second)).rejects.toThrow(NotFoundError);

    await answer(input.email, 'give');
    const preview = await get(sent.id, author);
    expect(preview).toMatchObject({
      status: 'consented',
      candidate: null,
      note: input.note,
      actions: ['accept', 'reject'],
    });
    await expect(
      money.startAcceptance(database.app, provider, author, {
        referralId: sent.id,
        termsAccepted: false,
      }),
    ).rejects.toThrow(ValidationError);
    expect((await act('accept', sent.id)).candidate).toEqual(sent.candidate);
    await expect(act('accept', sent.id)).rejects.toThrow(ConflictError);
    await expect(act('succeed', sent.id, referrer)).rejects.toThrow(ForbiddenError);
    expect((await act('start', sent.id)).status).toBe('in_progress');
    const done = await act('succeed', sent.id);
    expect(done).toMatchObject({ status: 'successful', actions: ['dispute'] });

    const audit = await query(
      `select action, actor_type from audit_events where target_id = $1 order by id`,
      [sent.id],
    );
    expect(audit).toEqual([
      { action: 'referral.sent', actor_type: 'user' },
      { action: 'referral.consented', actor_type: 'candidate' },
      // The payment causes this change. The payment row shows the person.
      { action: 'referral.accepted', actor_type: 'system' },
      { action: 'referral.started', actor_type: 'user' },
      { action: 'referral.succeeded', actor_type: 'user' },
    ]);
    const events = await query(`select payload::text as text from outbox_events`);
    expect(events.map((row) => row.text).join()).not.toMatch(/@example\.com|Ravi|98765/);
  });

  it('records each view of the contact data by a requester (rule 21.5.11)', async () => {
    const views = (id: string) =>
      query('select viewer_id, views from contact_views where referral_id = $1', [id]);
    const { id } = await consented();
    // The requester sees no contact data before the payment. Thus, there is no view.
    expect((await get(id, author)).candidate).toBeNull();
    expect((await get(id, referrer)).candidate).not.toBeNull();
    expect(await views(id)).toEqual([]);
    expect((await get(id, referrer)).contactSeenAt).toBeNull();

    expect((await act('accept', id)).candidate).not.toBeNull();
    const [first] = await views(id);
    expect(first).toEqual({ viewer_id: author.userId, views: 1 });
    expect((await get(id, author)).contactSeenAt).toBeNull();
    expect(await views(id)).toEqual([{ viewer_id: author.userId, views: 2 }]);
    expect((await get(id, referrer)).contactSeenAt).toBeInstanceOf(Date);

    // A stranger cannot add a view, read the table or learn the time.
    const other = await withActor(database.app, second, async (tx) => {
      await tx.execute(sql`select app.save_contact_views(array[${id}]::uuid[])`);
      const seen = await tx.execute(sql`select app.contact_seen_at(${id}) as at`);
      const rows = await tx.execute(sql`select 1 from contact_views`);
      return { at: seen.rows[0]?.at, rows: rows.rows.length };
    });
    expect(other).toEqual({ at: null, rows: 0 });
    expect(await views(id)).toHaveLength(1);
  });

  it('needs a reason for a rejection (rule 2.10)', async () => {
    const { id } = await consented();
    await expect(reject(id, author, ' ')).rejects.toThrow(ValidationError);
    await expect(reject(id, author, 'Write to me@example.com')).rejects.toThrow(ValidationError);
    expect(await reject(id)).toMatchObject({
      status: 'rejected',
      closedBy: 'requester',
      reason: 'The skills do not agree.',
    });
  });

  it('accepts one of two simultaneous first referrals (rules 2.6 and 2.7)', async () => {
    const need = await publish();
    const input = candidate();
    const results = await Promise.allSettled([
      send(need.id, input),
      send(need.id, { ...input, email: input.email.toUpperCase() }, second),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    const failed = results.find((result) => result.status === 'rejected');
    expect(failed?.reason).toBeInstanceOf(ConflictError);
  });

  it('accepts one of two simultaneous referrals to two needs of one requester', async () => {
    const [first, other] = [await publish(), await publish()];
    const input = candidate();
    const results = await Promise.allSettled([
      send(first.id, input),
      send(other.id, input, second),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
  });

  it('protects the first referrer for the set period (rule 2.16)', async () => {
    const input = candidate();
    const { id } = await send((await publish()).id, input);
    const other = await publish();
    await expect(send(other.id, input, second)).rejects.toThrow(
      'This person cannot be referred for this need.',
    );
    // The same referrer can refer the person to a second need.
    await send(other.id, input);
    // A different requester has no connection to the period.
    await send((await publish({}, second)).id, input, admin);
    await query(
      `update referrals set protected_until = now() where candidate_key =
      (select candidate_key from referrals where id = $1)`,
      [id],
    );
    await send((await publish()).id, input, second);
  });

  it('does not protect a referral that the person refused', async () => {
    const input = candidate();
    await send((await publish()).id, input);
    await answer(input.email, 'refuse');
    await send((await publish()).id, input, second);
  });

  it('permits 20 sent referrals in 24 hours, because each one sends an email', async () => {
    const need = await publish();
    const sender = weak(await addUser(database));
    await addPlan(database, sender.userId);
    const results = await Promise.allSettled(
      Array.from({ length: 22 }, () => send(need.id, candidate(), sender)),
    );
    const failed = results.filter((result) => result.status === 'rejected');
    expect(failed.map((result) => result.reason.message)).toEqual(
      Array(2).fill('You sent too many referrals today. Try again tomorrow.'),
    );
    await query(
      `update referrals set created_at = now() - interval '25 hours' where referrer_id = $1`,
      [sender.userId],
    );
    await send(need.id, candidate(), sender);
  });

  it('refuses a referral of oneself and to oneself (rule 2.7)', async () => {
    const need = await publish();
    const self = candidate({ email: 'Referrer@Example.com' });
    await expect(send(need.id, self)).rejects.toThrow(ValidationError);
    await expect(send(need.id, candidate({ email: 'author@example.com' }))).rejects.toThrow(
      ValidationError,
    );
    await expect(send(need.id, candidate(), author)).rejects.toThrow(ForbiddenError);
  });

  it('needs the statement that the referrer has permission, and a clean note', async () => {
    const need = await publish();
    await expect(send(need.id, candidate({ permissionConfirmed: false }))).rejects.toThrow(
      ValidationError,
    );
    await expect(send(need.id, candidate({ note: 'Call +919876500001' }))).rejects.toThrow(
      ValidationError,
    );
  });

  it('gives each list only to the correct person', async () => {
    const need = await publish();
    const { id } = await send(need.id);
    const ids = async (by: ActorIdentity) =>
      (await referrals.listMine(database.app, by, {})).items.map((item) => item.id);
    expect(await ids(referrer)).toContain(id);
    expect(await ids(author)).not.toContain(id);
    const received = await referrals.listForNeed(database.app, author, need.id, {});
    expect(received.items.map((item) => item.id)).toEqual([id]);
    await expect(referrals.listForNeed(database.app, referrer, need.id, {})).rejects.toThrow(
      ForbiddenError,
    );
  });

  it('expires without an answer, and then the person can be referred again', async () => {
    const need = await publish();
    const input = candidate();
    const { id } = await send(need.id, input);
    const token = await tokenFor(input.email);
    const late = await consented(need.id);
    await query(`update referrals set expires_at = now() where id = any($1)`, [[id, late.id]]);
    expect(await referrals.expireOverdue(database.app)).toBe(2);
    expect(await referrals.expireOverdue(database.app)).toBe(0);
    expect((await get(id, referrer)).status).toBe('expired');
    expect((await referrals.viewConsent(database.app, token)).actions).toEqual([]);
    expect((await send(need.id, input, second)).status).toBe('sent');
  });
});

describe('consent (rules 21.1.5 and 21.5.8)', () => {
  const start = async () => {
    const need = await publish();
    const input = candidate();
    const { id } = await send(need.id, input);
    return { id, input, need, token: await tokenFor(input.email) };
  };
  const decide = (token: string, code: string, decision: core.referrals.ConsentDecision = 'give') =>
    referrals.decideConsent(database.app, token, { code, decision }, meta);

  it('shows the need without the candidate data', async () => {
    const { input, need, token } = await start();
    const view = await referrals.viewConsent(database.app, token);
    expect(view).toMatchObject({
      status: 'sent',
      need: { title: need.title, requesterName: 'Asha Rao' },
      referrerName: 'Bela Shah',
      sharesPhone: true,
      actions: ['give', 'refuse'],
    });
    expect(view.maskedEmail).toBe('c***@example.com');
    expect(JSON.stringify(view)).not.toContain(input.email);
    expect(JSON.stringify(view)).not.toContain(input.name);
  });

  it('refuses an unknown token', async () => {
    await expect(referrals.viewConsent(database.app, 'x'.repeat(43))).rejects.toThrow(
      NotFoundError,
    );
    await expect(decide('x'.repeat(43), '123456')).rejects.toThrow(NotFoundError);
  });

  it('refuses a decision without the code from the email', async () => {
    const { id, token } = await start();
    await expect(decide(token, '123456')).rejects.toThrow(ValidationError);
    expect((await get(id, referrer)).status).toBe('sent');
  });

  it('stops after five incorrect codes, also for the correct code', async () => {
    const { id, input, token } = await start();
    await referrals.requestConsentCode(database.app, token, app);
    const code = codeFor(input.email);
    const wrong = code === '111111' ? '222222' : '111111';
    for (let index = 0; index < 5; index += 1) {
      await expect(decide(token, wrong)).rejects.toThrow(ValidationError);
    }
    await expect(decide(token, code)).rejects.toThrow(ValidationError);
    expect((await get(id, referrer)).status).toBe('sent');
  });

  it('accepts a code one time and only before its end', async () => {
    const { id, input, token } = await start();
    await referrals.requestConsentCode(database.app, token, app);
    await query(`update consent_codes set expires_at = now() where referral_id = $1`, [id]);
    await expect(decide(token, codeFor(input.email))).rejects.toThrow(ValidationError);
    await referrals.requestConsentCode(database.app, token, app);
    const code = codeFor(input.email);
    await decide(token, code);
    await expect(decide(token, code, 'remove')).rejects.toThrow(ValidationError);
    expect((await get(id, referrer)).status).toBe('consented');
  });

  it('limits the number of codes', async () => {
    const { token } = await start();
    for (let index = 0; index < 5; index += 1) {
      await referrals.requestConsentCode(database.app, token, app);
    }
    await expect(referrals.requestConsentCode(database.app, token, app)).rejects.toThrow(
      ConflictError,
    );
  });

  it('refuses an answer after the end date of the link', async () => {
    const { id, input, token } = await start();
    await referrals.requestConsentCode(database.app, token, app);
    await query(`update referrals set expires_at = now() where id = $1`, [id]);
    await expect(decide(token, codeFor(input.email))).rejects.toThrow(ConflictError);
  });

  it('ends the referral if the person refuses', async () => {
    const { id, input } = await start();
    await answer(input.email, 'refuse');
    expect(await get(id, referrer)).toMatchObject({ status: 'rejected', closedBy: 'candidate' });
  });

  it('hides the data again after the person removes consent (rule 5.6)', async () => {
    const { id, email } = await consented();
    expect((await act('accept', id)).candidate).not.toBeNull();
    await answer(email, 'remove');
    expect(await get(id, author)).toMatchObject({
      status: 'rejected',
      closedBy: 'candidate',
      candidate: null,
    });
  });

  it('keeps a successful referral after the person removes consent, without the data', async () => {
    const { id, email } = await consented();
    await act('accept', id);
    await act('succeed', id);
    await answer(email, 'remove');
    expect(await get(id, author)).toMatchObject({ status: 'successful', candidate: null });
  });
});

describe('a referral link (rule 2.4)', () => {
  it('is unique for each referrer and need, and stays the same', async () => {
    const need = await publish();
    const first = await referrals.getLink(database.app, referrer, need.id);
    expect(first.code).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(await referrals.getLink(database.app, referrer, need.id)).toEqual(first);
    expect((await referrals.getLink(database.app, second, need.id)).code).not.toBe(first.code);
    await expect(referrals.getLink(database.app, author, need.id)).rejects.toThrow(ForbiddenError);
  });

  it('lets a signed-in person answer, and records the referrer', async () => {
    const need = await publish();
    const { code } = await referrals.getLink(database.app, referrer, need.id);
    const visitor = weak(await addUser(database, { name: 'Zoya', email: 'zoya@example.com' }));
    const opened = await referrals.openLink(database.app, visitor, code);
    expect(opened).toMatchObject({ referrerName: 'Bela Shah', need: { id: need.id } });
    const respond = (by: ActorIdentity, consent = true) =>
      referrals.respondToLink(database.app, by, code, { consent, note: 'I can do this.' }, meta);
    await expect(respond(visitor, false)).rejects.toThrow(ValidationError);
    await expect(respond(referrer)).rejects.toThrow(ForbiddenError);
    await expect(respond(author)).rejects.toThrow(ForbiddenError);
    const referral = await respond(visitor);
    expect(referral).toMatchObject({ status: 'consented', role: 'candidate', source: 'link' });
    await expect(respond(visitor)).rejects.toThrow(ConflictError);
    // The referrer sees the state, but not the data that the person gave.
    expect(await get(referral.id, referrer)).toMatchObject({ candidate: null, role: 'referrer' });
    expect((await act('accept', referral.id)).candidate).toMatchObject({
      name: 'Zoya',
      email: 'zoya@example.com',
    });
    const removed = await referrals.removeOwnConsent(database.app, visitor, referral.id, meta);
    expect(removed.status).toBe('rejected');
    expect((await get(referral.id, author)).candidate).toBeNull();
  });

  it('refuses an unknown code', async () => {
    await expect(referrals.openLink(database.app, second, 'unknown')).rejects.toThrow(
      NotFoundError,
    );
  });
});

describe('a dispute (rule 2.15)', () => {
  const open = (referralId: string, by: ActorIdentity) =>
    referrals.openDispute(database.app, by, { referralId, reason: 'The work is complete.' }, meta);
  const resolve = (disputeId: string, by: ActorIdentity, decidedFor: 'requester' | 'referrer') =>
    core.admin.resolveDispute(
      database.app,
      by,
      { disputeId, decidedFor, reason: 'The contract shows it.' },
      meta,
    );

  it('stops the requester until an administrator decides', async () => {
    const { id } = await consented();
    await act('accept', id);
    const disputed = await open(id, referrer);
    expect(disputed.dispute).toMatchObject({ status: 'open', openedAs: 'referrer' });
    await expect(open(id, author)).rejects.toThrow(ConflictError);
    await expect(reject(id)).rejects.toThrow(ConflictError);
    expect((await get(id, author)).actions).toEqual([]);

    const list = await core.admin.listDisputes(database.app, admin, { status: 'open' });
    const found = list.items.find((item) => item.referralId === id);
    expect(found).toMatchObject({ needTitle: 'A new accounting system', openedAs: 'referrer' });
    const disputeId = found?.id as string;
    await expect(resolve(disputeId, author, 'requester')).rejects.toThrow(
      StrongFactorRequiredError,
    );
    await expect(
      resolve(disputeId, { ...author, authStrength: 'mfa' }, 'requester'),
    ).rejects.toThrow(ForbiddenError);
    expect(await resolve(disputeId, admin, 'referrer')).toMatchObject({ status: 'resolved' });
    await expect(resolve(disputeId, admin, 'requester')).rejects.toThrow(ConflictError);
    expect(await get(id, author)).toMatchObject({
      status: 'successful',
      dispute: { status: 'resolved', decidedFor: 'referrer' },
      actions: [],
    });
  });

  it('can change a rejection to a success, and not before consent', async () => {
    const early = await send((await publish()).id);
    await expect(open(early.id, referrer)).rejects.toThrow(ConflictError);
    const { id } = await consented();
    await act('accept', id);
    await reject(id);
    await open(id, referrer);
    const list = await core.admin.listDisputes(database.app, admin, { status: 'open' });
    const disputeId = list.items.find((item) => item.referralId === id)?.id as string;
    await resolve(disputeId, admin, 'referrer');
    expect(await get(id, referrer)).toMatchObject({
      status: 'successful',
      closedBy: 'administrator',
    });
  });

  it('refuses a dispute 30 days after the last change', async () => {
    const { id } = await consented();
    await reject(id);
    await query(
      `update referrals set status_changed_at = now() - interval '31 days' where id = $1`,
      [id],
    );
    await expect(open(id, referrer)).rejects.toThrow(ConflictError);
  });

  it('does not let an administrator decide their own case', async () => {
    const need = await publish();
    const input = candidate();
    const { id } = await send(need.id, input, admin);
    await answer(input.email, 'give');
    await act('accept', id);
    const { dispute } = await open(id, admin);
    await expect(resolve(dispute?.id as string, admin, 'referrer')).rejects.toThrow(ForbiddenError);
  });
});

describe('messages', () => {
  it('go one time for each event, without names or contact data', async () => {
    const { id } = await consented();
    await act('accept', id);
    const event = await withContext(database.app, 'system', async (tx) => {
      const { rows } = await tx.execute<{ id: string; topic: string; payload: object }>(
        `select id, topic, payload from outbox_events where topic = 'referral.accepted'
         order by id desc limit 1`,
      );
      return { ...rows[0], idempotencyKey: 'x' } as unknown as core.outbox.OutboxEvent;
    });
    outbox.emails.length = 0;
    await notifications.deliver(database.app, event, app);
    await notifications.deliver(database.app, event, app);
    const sent = outbox.emails.filter((item) => item.to === 'referrer@example.com');
    expect([sent.length, outbox.emails.length]).toEqual([1, 2]);
    expect(sent[0]?.text).toContain(`/referrals/${id}`);
    expect(outbox.emails.map((item) => item.text).join()).not.toMatch(/Ravi|@example|Asha/);
  });

  it('tell a person without an account that the requester has their data', async () => {
    const { id, email, token } = await consented();
    await act('accept', id);
    outbox.emails.length = 0;
    await deliver();
    const own = outbox.emails.filter((item) => item.to === email);
    expect(own.map((item) => item.subject)).toEqual(['Your contact data is released (DH)']);
    expect(own[0]?.text).toContain(`/consent/${token}`);
  });

  it('go again if the mail server did not accept them', async () => {
    const input = candidate();
    await send((await publish()).id, input);
    const broken = { ...app, mailer: { send: () => Promise.reject(new Error('down')) } };
    const failures: unknown[] = [];
    await core.outbox.publishPending(
      database.app,
      (event) => notifications.deliver(database.app, event, broken),
      { onFailure: (event) => failures.push(event.topic) },
    );
    expect(failures).toContain('referral.sent');
    expect(await tokenFor(input.email)).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});
