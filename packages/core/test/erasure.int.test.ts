import type { ActorIdentity, PlatformRole } from '@dh/db';
import {
  addAgent,
  addPlan,
  addRole,
  addUser,
  createTestDatabase,
  type TestDatabase,
} from '@dh/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConflictError, ForbiddenError } from '../src/errors.ts';
import * as core from '../src/index.ts';

const { admin, moderation } = core;
const meta = { requestId: 'request-1' };
const reason = 'It is illegal.';

let database: TestDatabase;
let first: ActorIdentity;
let second: ActorIdentity;
const query = async (text: string, values: unknown[] = []) =>
  (await database.admin.query(text, values)).rows;
async function superadmin(role: PlatformRole = 'country_superadmin'): Promise<ActorIdentity> {
  const userId = await addUser(database);
  await addRole(database, userId, role, 'IN');
  return { userId, authStrength: 'mfa' };
}
async function addNeed(author: string): Promise<string> {
  const [need] = await query(
    `insert into needs (author_id, type, title, description, category, country_code, reward_type,
       success_fee, currency, success_conditions, ends_at, status, payment_confirmed_at, published_at)
     values ($1, 'service', 'A secret title', 'Text', 'Software', 'IN', 'success', 50000, 'INR',
       'Signed', now() + interval '9 days', 'published', now(), now()) returning id`,
    [author],
  );
  return need.id;
}
async function addReferral(needId: string, referrer: string, status = 'successful') {
  const [referral] = await query(
    `insert into referrals (need_id, referrer_id, country_code, status, source, candidate_key,
       expires_at, protected_until, consented_at, accepted_at)
     values ($1, $2, 'IN', $3, 'direct', gen_random_uuid()::text, now(), now(), now(), now())
     returning id`,
    [needId, referrer, status],
  );
  return referral.id as string;
}
async function erase(
  type: core.moderation.ItemType,
  id: string,
  erasureReason: core.admin.ErasureReason,
) {
  const removal = await admin.removeItem(
    database.app,
    first,
    { type, id, kind: 'deleted', reason },
    meta,
  );
  await admin.requestErasure(database.app, first, { id: removal.id, reason, erasureReason }, meta);
  await admin.approveErasure(database.app, second, removal.id, meta);
  return removal.id;
}

beforeAll(async () => {
  database = await createTestDatabase();
  first = await superadmin();
  second = await superadmin();
});
afterAll(() => database.drop());

describe('the approval (rule 17.9)', () => {
  it('comes from a second superadmin, for a deleted item only', async () => {
    const id = await addNeed(await addUser(database));
    const target = { type: 'need', id } as const;
    const hidden = await admin.removeItem(
      database.app,
      first,
      { ...target, kind: 'hidden', reason },
      meta,
    );
    const request = (by: ActorIdentity, removalId: string) =>
      admin.requestErasure(
        database.app,
        by,
        { id: removalId, reason, erasureReason: 'illegal' },
        meta,
      );
    await expect(request(first, hidden.id)).rejects.toBeInstanceOf(ConflictError);
    const deleted = await admin.removeItem(
      database.app,
      first,
      { ...target, kind: 'deleted', reason },
      meta,
    );
    const approve = (by: ActorIdentity) => admin.approveErasure(database.app, by, deleted.id, meta);
    await expect(approve(second)).rejects.toBeInstanceOf(ConflictError);
    await expect(request(await superadmin('admin'), deleted.id)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await request(first, deleted.id);
    await expect(approve(first)).rejects.toBeInstanceOf(ForbiddenError);
    expect(await moderation.eraseDue(database.app)).toBe(0);
    await approve(second);
    expect(await moderation.eraseDue(database.app)).toBe(1);
    expect(await moderation.eraseDue(database.app)).toBe(0);
    expect(await query('select title, description from needs where id = $1', [id])).toEqual([
      { title: 'Erased', description: 'Erased' },
    ]);
    const restore = admin.restoreItem(database.app, first, { id: deleted.id, reason }, meta);
    await expect(restore).rejects.toBeInstanceOf(ConflictError);
  });

  it('waits 30 days without a special reason (rule 17.6)', async () => {
    const id = await addNeed(await addUser(database));
    const removalId = await erase('need', id, 'time');
    expect(await moderation.eraseDue(database.app)).toBe(0);
    await query(`update removals set created_at = now() - interval '31 days' where id = $1`, [
      removalId,
    ]);
    expect(await moderation.eraseDue(database.app)).toBe(1);
  });
});

describe('the erasure of a user', () => {
  it('removes the personal data, and keeps the money and audit records (rule 17.8)', async () => {
    const user = await addUser(database, { name: 'Rosa Real', email: 'rosa@example.com' });
    await addPlan(database, user);
    const needId = await addNeed(user);
    await query(
      `insert into accounts (user_id, account_id, provider_id, password) values ($1, $1::uuid::text, 'credential', 'x')`,
      [user],
    );
    await query(`insert into saved_searches (user_id, name, filters) values ($1, 'Mine', '{}')`, [
      user,
    ]);
    const money = () => query('select id, amount, status from payments where user_id = $1', [user]);
    const events = () => query('select 1 from audit_events where actor_user_id = $1', [user]);
    const before = [await money(), await events()];
    await erase('user', user, 'privacy');
    expect(await moderation.eraseDue(database.app)).toBe(1);

    const [row] = await query('select name, email, phone_number, status from users where id = $1', [
      user,
    ]);
    expect(row).toMatchObject({ name: 'Deleted person', phone_number: null, status: 'deleted' });
    for (const table of ['accounts', 'saved_searches', 'sessions']) {
      expect(await query(`select 1 from ${table} where user_id = $1`, [user])).toEqual([]);
    }
    expect(await query('select title from needs where id = $1', [needId])).toEqual([
      { title: 'Erased' },
    ]);
    expect([await money(), await events()]).toEqual(before);
    // The address is free again.
    await addUser(database, { email: 'rosa@example.com' });
  });

  it('tells the market about each offer of the agents of the user', async () => {
    const user = await addUser(database);
    const agentId = await addAgent(database, user, { isSeller: true });
    const [offer] = await query(
      `insert into agent_offers (agent_id, country_code, title, description, category, limits,
         price, currency, time_limit_minutes, checks)
       values ($1, 'IN', 'A secret title', 'A secret text', 'text', 'None at all', 500, 'INR', 60,
         '[{"field":"summary","kind":"text","min":10}]') returning id`,
      [agentId],
    );
    await erase('user', user, 'privacy');
    expect(await moderation.eraseDue(database.app)).toBe(1);
    expect(await query('select title from agent_offers where id = $1', [offer.id])).toEqual([
      { title: 'Erased' },
    ]);
    expect(
      await query(`select payload from outbox_events where idempotency_key = $1`, [
        `agent.offer_changed:${offer.id}:erased`,
      ]),
    ).toEqual([{ payload: { offerId: offer.id, state: 'erased' } }]);
  });

  it('waits for open work, and does not stop other erasures', async () => {
    const author = await addUser(database);
    const busy = await addUser(database);
    const referral = await addReferral(await addNeed(author), busy, 'in_progress');
    await erase('user', busy, 'privacy');
    const other = await addNeed(author);
    await erase('need', other, 'illegal');
    expect(await moderation.eraseDue(database.app)).toBe(1);
    // The trigger permits this change only to a party.
    await query('alter table referrals disable trigger referrals_check_change');
    await query(`update referrals set status = 'rejected' where id = $1`, [referral]);
    await query('alter table referrals enable trigger referrals_check_change');
    expect(await moderation.eraseDue(database.app)).toBe(1);
  });
});

describe('a reward on hold', () => {
  it('goes free only through an administrator who is not its owner', async () => {
    const author = await addUser(database);
    const officer = await superadmin('admin');
    const referral = await addReferral(await addNeed(author), officer.userId);
    const [payment] = await query(
      `insert into payments (user_id, country_code, kind, referral_id, amount, currency, price_id,
         provider, status, expires_at, paid_at)
       select $1, 'IN', 'reward', $2, 50000, 'INR', id, 'test', 'reversed', now(), now()
       from country_prices where country_code = 'IN' limit 1 returning id`,
      [author, referral],
    );
    const [reward] = await query(
      `insert into rewards (referral_id, payment_id, user_id, kind, country_code, amount, commission,
         currency, status, on_hold)
       values ($1, $2, $3, 'success', 'IN', 50000, 5000, 'INR', 'available', true) returning id`,
      [referral, payment.id, officer.userId],
    );
    const listed = await admin.listHeldRewards(database.app, first, {});
    expect(listed.items).toMatchObject([{ id: reward.id, paymentStatus: 'reversed' }]);
    const release = (by: ActorIdentity) =>
      admin.holdReward(database.app, by, { id: reward.id, isHeld: false, reason }, meta);
    await expect(release(officer)).rejects.toBeInstanceOf(ForbiddenError);
    await release(first);
    await expect(release(first)).rejects.toBeInstanceOf(ConflictError);
    expect((await admin.listHeldRewards(database.app, first, {})).items).toEqual([]);
    expect(await query('select on_hold from rewards where id = $1', [reward.id])).toEqual([
      { on_hold: false },
    ]);
  });
});
