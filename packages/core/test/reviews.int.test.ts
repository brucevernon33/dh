import { type ActorIdentity, contactData } from '@dh/db';
import { addUser, createTestDatabase, type TestDatabase } from '@dh/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../src/errors.ts';
import * as core from '../src/index.ts';

const { needs, notifications, reviews, search } = core;
const meta = { requestId: 'request-1' };

let database: TestDatabase;
let author: ActorIdentity;
let referrer: ActorIdentity;
let stranger: ActorIdentity;

const query = async (text: string, values: unknown[] = []) =>
  (await database.admin.query(text, values)).rows;
const person = async (values: { name?: string; email?: string } = {}): Promise<ActorIdentity> => ({
  userId: await addUser(database, values),
  authStrength: 'password',
});
async function addReferral({
  status = 'successful',
  paid = true,
  by = author,
  to = referrer,
  organisationId = null as string | null,
} = {}) {
  const [need] = await query(
    `insert into needs (author_id, organisation_id, type, title, description, category, country_code,
       reward_type, success_fee, currency, success_conditions, ends_at, status, payment_confirmed_at,
       published_at)
     values ($1, $2, 'service', 'A need', 'Text', 'Software', 'IN', 'success', 50000, 'INR', 'Signed',
       now() + interval '9 days', 'published', now(), now()) returning id`,
    [by.userId, organisationId],
  );
  const [referral] = await query(
    `insert into referrals (need_id, referrer_id, country_code, status, source, candidate_key,
       expires_at, protected_until, consented_at, accepted_at)
     values ($1, $2, 'IN', $3, 'direct', gen_random_uuid()::text, now(), now(), now(), now())
     returning id`,
    [need.id, to.userId, status],
  );
  await query('insert into referral_candidates (referral_id, name, email) values ($1, $2, $3)', [
    referral.id,
    contactData.encryptRandom('referral_candidates.name', 'Ravi'),
    contactData.encryptRandom('referral_candidates.email', 'ravi@example.com'),
  ]);
  if (paid) {
    await query(
      `insert into payments (user_id, country_code, kind, referral_id, amount, currency, price_id,
         provider, status, expires_at, paid_at)
       select $1, 'IN', 'reward', $2, 50000, 'INR', id, 'test', 'paid', now(), now()
       from country_prices where country_code = 'IN' limit 1`,
      [by.userId, referral.id],
    );
  }
  return { needId: need.id as string, id: referral.id as string };
}
const write = (referralId: string, by: ActorIdentity, stars = 5, body = 'Good work.') =>
  reviews.create(database.app, by, { referralId, stars, body }, meta);
const recalculate = (referralId: string) => reviews.recalculate(database.app, referralId);
const profile = ({ userId: id }: ActorIdentity) =>
  reviews.getProfile(database.app, stranger, { kind: 'person', id });

beforeAll(async () => {
  database = await createTestDatabase();
  author = await person({ name: 'Asha Rao', email: 'author@example.com' });
  referrer = await person({ name: 'Bela Shah', email: 'referrer@example.com' });
  stranger = await person();
});
afterAll(() => database.drop());

describe('a review', () => {
  it('comes from each party of a paid referral, one time', async () => {
    const { id } = await addReferral();
    expect((await reviews.forReferral(database.app, author, id)).canReview).toBe(true);
    expect(await write(id, author, 4)).toMatchObject({
      stars: 4,
      body: 'Good work.',
      writtenBy: 'requester',
      permissions: { reply: false, appeal: false },
    });
    await write(id, referrer, 5);
    const all = await reviews.forReferral(database.app, author, id);
    expect(all.canReview).toBe(false);
    expect(all.items.map((item) => [item.writtenBy, item.stars])).toEqual([
      ['referrer', 5],
      ['requester', 4],
    ]);
    await expect(write(id, author)).rejects.toBeInstanceOf(ConflictError);
  });

  it('is not possible for a stranger, without a payment, or with incorrect values', async () => {
    const { id } = await addReferral();
    const unpaid = await addReferral({ paid: false });
    await expect(write(id, stranger)).rejects.toBeInstanceOf(NotFoundError);
    await expect(write(unpaid.id, author)).rejects.toBeInstanceOf(ConflictError);
    await expect(write(id, author, 6)).rejects.toBeInstanceOf(ValidationError);
    await expect(write(id, author, 1.5)).rejects.toBeInstanceOf(ValidationError);
    await expect(write(id, author, 5, 'Call +919876500010')).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  it('sends a message to the other party only', async () => {
    await query('delete from outbox_events');
    const { id } = await addReferral();
    await write(id, author);
    const sent: string[] = [];
    await core.outbox.publishPending(database.app, (event) =>
      notifications.deliver(database.app, event, {
        appName: 'DH',
        baseUrl: 'http://localhost:3000',
        mailer: { send: async (email) => void sent.push(email.to) },
      }),
    );
    expect(sent).toEqual(['referrer@example.com']);
  });

  it('gets one reply and one appeal from its subject', async () => {
    const { id } = await addReferral();
    const review = await write(id, author, 1, 'Slow work.');
    const [seen] = (await reviews.forReferral(database.app, referrer, id)).items;
    expect(seen?.permissions).toEqual({ reply: true, appeal: true });
    const reply = (by: ActorIdentity) =>
      reviews.reply(database.app, by, { reviewId: review.id, reply: 'We had a holiday.' });
    const appeal = (by: ActorIdentity) =>
      reviews.appeal(database.app, by, { reviewId: review.id, reason: 'This is not true.' }, meta);
    await expect(reply(author)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(appeal(author)).rejects.toBeInstanceOf(ForbiddenError);
    expect(await reply(referrer)).toMatchObject({
      reply: 'We had a holiday.',
      permissions: { reply: false, appeal: true },
    });
    await expect(reply(referrer)).rejects.toBeInstanceOf(ConflictError);
    expect(await appeal(referrer)).toMatchObject({
      appeal: 'open',
      permissions: { reply: false, appeal: false },
    });
    await expect(appeal(referrer)).rejects.toBeInstanceOf(ConflictError);
    const [other] = (await reviews.forReferral(database.app, author, id)).items;
    expect(other?.appeal).toBeNull();
  });
});

describe('a score', () => {
  it('counts the paid results, and shows after five results', async () => {
    const worker = await person({ name: 'Chand Das' });
    const add = (status?: string, paid?: boolean) =>
      addReferral({ to: worker, ...(status && { status }), ...(paid === false && { paid }) });
    await add('successful', false);
    await add('in_progress');
    for (let count = 0; count < 3; count += 1) await add();
    const { id } = await add('rejected');
    await write(id, author, 4);
    await recalculate(id);
    expect(await profile(worker)).toEqual({
      kind: 'person',
      id: worker.userId,
      name: 'Chand Das',
      score: { completed: 4, successful: 3, reviews: 1, stars: 4, score: null },
    });
    const last = await add();
    await recalculate(last.id);
    expect((await profile(worker)).score).toMatchObject({ completed: 5, score: 38 });
    const list = await reviews.list(
      database.app,
      stranger,
      { kind: 'person', id: worker.userId },
      {},
    );
    expect(list.items.map((item) => item.stars)).toEqual([4]);
  });

  it('does not count a referral with an open dispute', async () => {
    const worker = await person();
    const { id } = await addReferral({ to: worker, status: 'rejected' });
    await recalculate(id);
    expect((await profile(worker)).score.completed).toBe(1);
    await query(
      `insert into disputes (referral_id, opened_by, opened_as, country_code, reason)
       values ($1, $2, 'referrer', 'IN', 'The result is not correct.')`,
      [id, worker.userId],
    );
    await recalculate(id);
    expect((await profile(worker)).score.completed).toBe(0);
  });

  it('is separate for an organisation and its members, and shows with the need', async () => {
    const owner = await person();
    const organisation = await core.organisations.create(
      database.app,
      owner,
      { name: 'Rao Limited', countryCode: 'IN' },
      meta,
    );
    let last = { id: '', needId: '' };
    for (let count = 0; count < 5; count += 1) {
      last = await addReferral({ by: owner, organisationId: organisation.id });
    }
    await recalculate(last.id);
    const found = await reviews.getProfile(database.app, stranger, {
      kind: 'organisation',
      id: organisation.id,
    });
    expect(found).toMatchObject({ name: 'Rao Limited', score: { completed: 5, score: 57 } });
    expect((await needs.get(database.app, stranger, last.needId)).requester).toEqual({
      kind: 'organisation',
      id: organisation.id,
      score: found.score,
    });
    await expect(profile(owner)).rejects.toBeInstanceOf(NotFoundError);
    const options = { db: database.app, index: null };
    const all = await search.needs(options, stranger, { minScore: 57 });
    expect(all.items).toHaveLength(5);
    expect((await search.needs(options, stranger, { minScore: 58 })).items).toEqual([]);
  });
});

it('does not show a person who has no public need and no result', async () => {
  await expect(profile(stranger)).rejects.toBeInstanceOf(NotFoundError);
});
