import type { ActorIdentity, PlatformRole } from '@dh/db';
import { addPlan, addRole, addUser, createTestDatabase, type TestDatabase } from '@dh/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../src/errors.ts';
import * as core from '../src/index.ts';

const { admin, moderation, needs, search } = core;
const meta = { requestId: 'request-1' };
const reason = 'It is spam.';

let database: TestDatabase;
let author: ActorIdentity;
let reader: ActorIdentity;
let moderator: ActorIdentity;
let officer: ActorIdentity;
let superadmin: ActorIdentity;
let america: ActorIdentity;

const query = async (text: string, values: unknown[] = []) =>
  (await database.admin.query(text, values)).rows;
async function person(role?: PlatformRole, country = 'IN'): Promise<ActorIdentity> {
  const userId = await addUser(database, { countryCode: country });
  if (role) await addRole(database, userId, role, country);
  return { userId, authStrength: role ? 'mfa' : 'password' };
}
async function publish(): Promise<string> {
  const need = await needs.create(
    database.app,
    author,
    {
      type: 'service',
      title: 'Accounting system for a shop',
      description: 'A usual description.',
      category: 'Software',
      countryCode: 'IN',
      remote: false,
      rewardType: 'success',
      successFee: 100_000,
      successConditions: 'The contract is signed.',
      endsAt: new Date(Date.now() + 86_400_000),
    },
    meta,
  );
  await needs.submit(database.app, author, { needId: need.id, paymentConfirmed: true }, meta);
  return need.id;
}
const report = (by: ActorIdentity, id: string) =>
  moderation.report(database.app, by, { type: 'need', id, reason: 'spam', details: null });
const remove = (
  by: ActorIdentity,
  id: string,
  kind: 'hidden' | 'deleted' = 'hidden',
  type: core.moderation.ItemType = 'need',
) => admin.removeItem(database.app, by, { type, id, kind, reason }, meta);
const restore = (by: ActorIdentity, id: string) =>
  admin.restoreItem(database.app, by, { id, reason }, meta);
const find = async (index: core.search.SearchIndex | null = null) =>
  (await search.needs({ db: database.app, index }, reader, {})).items.map((need) => need.id);
const topics = async (topic: string) =>
  (await query('select payload from outbox_events where topic = $1', [topic])).map(
    (row) => row.payload.userId ?? row.payload.needId ?? row.payload.referralId,
  );

beforeAll(async () => {
  database = await createTestDatabase();
  author = await person();
  reader = await person();
  await addPlan(database, author.userId);
  moderator = await person('moderator');
  officer = await person('admin');
  superadmin = await person('country_superadmin');
  america = await person('country_superadmin', 'US');
});
afterAll(() => database.drop());

describe('a report (rule 17.1)', () => {
  it('comes one time from each person, for a public item of a different person', async () => {
    const id = await publish();
    await report(reader, id);
    await expect(report(reader, id)).rejects.toBeInstanceOf(ConflictError);
    await expect(report(author, id)).rejects.toBeInstanceOf(ConflictError);
    await remove(moderator, id);
    await expect(report(await person(), id)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('shows only to moderators of the country, who can dismiss all reports of the item', async () => {
    const id = await publish();
    const first = await report(reader, id);
    await report(await person(), id);
    const list = (by: ActorIdentity) =>
      admin.listReports(database.app, by, { status: 'open', limit: 100 });
    const items = (await list(moderator)).items.filter((item) => item.itemId === id);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ label: 'Accounting system for a shop', reason: 'spam' });
    expect((await list(america)).items).toEqual([]);
    await expect(list(reader)).rejects.toThrow();
    const input = { id: first.id, reason: 'The need is correct.' };
    await expect(admin.dismissReport(database.app, america, input, meta)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await admin.dismissReport(database.app, moderator, input, meta);
    expect((await list(moderator)).items.filter((item) => item.itemId === id)).toEqual([]);
    expect(await topics('report.resolved')).toContain(reader.userId);
    expect(await find()).toContain(id);
  });
});

describe('a hidden item (rule 17.2)', () => {
  it('leaves the search, also if the index contains it, and comes back', async () => {
    const id = await publish();
    const old = { search: async () => [id], put: async () => {}, remove: async () => {} };
    await report(reader, id);
    const removal = await remove(moderator, id);
    expect(await find()).not.toContain(id);
    expect(await find(old)).toEqual([]);
    await expect(needs.get(database.app, reader, id)).rejects.toBeInstanceOf(NotFoundError);
    expect(await needs.get(database.app, author, id)).toMatchObject({ isHidden: true });
    expect(await topics('need.hidden')).toContain(id);
    expect(await topics('item.removed')).toContain(author.userId);
    const [closed] = await query('select status, is_accepted from reports where target_id = $1', [
      id,
    ]);
    expect(closed).toEqual({ status: 'resolved', is_accepted: true });

    await expect(remove(moderator, id)).rejects.toBeInstanceOf(ConflictError);
    await expect(restore(america, removal.id)).rejects.toBeInstanceOf(NotFoundError);
    await restore(moderator, removal.id);
    expect(await find()).toContain(id);
    await expect(restore(moderator, removal.id)).rejects.toBeInstanceOf(ConflictError);
  });

  it('is not the item of the moderator, and not an account', async () => {
    const own = await person('moderator');
    await expect(remove(moderator, own.userId, 'hidden', 'user')).rejects.toBeInstanceOf(
      ValidationError,
    );
    await addRole(database, author.userId, 'moderator', 'IN');
    const id = await publish();
    await expect(remove({ ...author, authStrength: 'mfa' }, id)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await query('delete from role_assignments where user_id = $1', [author.userId]);
  });
});

describe('a deleted item (rules 17.3 to 17.6)', () => {
  it('needs a superadmin of the country, also for its restoration', async () => {
    const id = await publish();
    await remove(moderator, id);
    await expect(remove(moderator, id, 'deleted')).rejects.toBeInstanceOf(ForbiddenError);
    await expect(remove(officer, id, 'deleted')).rejects.toBeInstanceOf(ForbiddenError);
    await expect(remove(america, id, 'deleted')).rejects.toBeInstanceOf(NotFoundError);
    const { id: removalId } = await remove(superadmin, id, 'deleted');
    await expect(restore(moderator, removalId)).rejects.toBeInstanceOf(ForbiddenError);
    await restore(superadmin, removalId);
    expect(await find()).toContain(id);
  });

  it('can be a user with a lower rank only', async () => {
    const user = await person();
    const { id } = await remove(superadmin, user.userId, 'deleted', 'user');
    await expect(needs.listMine(database.app, user, {})).rejects.toThrow();
    await restore(superadmin, id);
    expect((await needs.listMine(database.app, user, {})).items).toEqual([]);
    const equal = await person('country_superadmin');
    await expect(remove(superadmin, equal.userId, 'deleted', 'user')).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });
});

describe('an appeal (rule 17.10)', () => {
  const resolve = (by: ActorIdentity, id: string, isAccepted: boolean) =>
    admin.resolveAppeal(database.app, by, { id, isAccepted, reason: 'We looked again.' }, meta);
  const appeal = (by: ActorIdentity, removalId: string) =>
    moderation.appeal(database.app, by, { removalId, reason: 'The need is correct.' }, meta);

  it('comes from the owner, and a different administrator decides it', async () => {
    const id = await publish();
    const removal = await remove(officer, id);
    const [own] = (await moderation.listOwnRemovals(database.app, author, {})).items;
    expect(own).toMatchObject({ id: removal.id, reason, appealStatus: null });
    await expect(appeal(reader, removal.id)).rejects.toBeInstanceOf(NotFoundError);
    const { id: appealId } = await appeal(author, removal.id);
    await expect(appeal(author, removal.id)).rejects.toBeInstanceOf(ConflictError);
    await expect(resolve(moderator, appealId, true)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(resolve(officer, appealId, true)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(resolve(america, appealId, true)).rejects.toBeInstanceOf(NotFoundError);
    const [listed] = (await admin.listAppeals(database.app, superadmin, { status: 'open' })).items;
    expect(listed).toMatchObject({ id: appealId, canDecide: true, removalReason: reason });
    await resolve(superadmin, appealId, true);
    expect(await find()).toContain(id);
    expect(await topics('appeal.resolved')).toContain(author.userId);
    await expect(resolve(superadmin, appealId, false)).rejects.toBeInstanceOf(ConflictError);
  });

  it('that is refused leaves the item hidden', async () => {
    const id = await publish();
    const removal = await remove(moderator, id);
    const { id: appealId } = await appeal(author, removal.id);
    await resolve(officer, appealId, false);
    expect(await find()).not.toContain(id);
  });

  it('of the subject hides a review, and the score changes (rule 12.6)', async () => {
    const needId = await publish();
    const [referral] = await query(
      `insert into referrals (need_id, referrer_id, country_code, status, source, candidate_key,
         expires_at, protected_until, consented_at, accepted_at)
       values ($1, $2, 'IN', 'successful', 'direct', 'key', now(), now(), now(), now()) returning id`,
      [needId, reader.userId],
    );
    const [review] = await query(
      `insert into reviews (referral_id, author_id, subject_user_id, country_code, stars, body)
       values ($1, $2, $3, 'IN', 1, 'Bad work.') returning id`,
      [referral.id, author.userId, reader.userId],
    );
    await core.reviews.appeal(
      database.app,
      reader,
      { reviewId: review.id, reason: 'The text is not true.' },
      meta,
    );
    const [found] = (await admin.listReviewAppeals(database.app, officer, { status: 'open' }))
      .items;
    expect(found).toMatchObject({ stars: 1, body: 'Bad work.', reason: 'The text is not true.' });
    const input = { id: found?.id as string, isAccepted: true, reason: 'The text is false.' };
    await expect(
      admin.resolveReviewAppeal(database.app, moderator, input, meta),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await admin.resolveReviewAppeal(database.app, officer, input, meta);
    const subject = { kind: 'person', id: reader.userId } as const;
    expect((await core.reviews.list(database.app, author, subject, {})).items).toEqual([]);
    expect(await topics('review.changed')).toContain(referral.id);
    // The author of the review can appeal against the removal.
    const own = (await moderation.listOwnRemovals(database.app, author, {})).items;
    expect(own.some((item) => item.type === 'review')).toBe(true);
  });
});
