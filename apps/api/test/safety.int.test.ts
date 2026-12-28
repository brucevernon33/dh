import { addRole, createTestDatabase, type TestDatabase } from '@dh/db/testing';
import { afterAll, beforeAll, expect, it } from 'vitest';
import * as schemas from '../src/schemas.ts';
import { PASSWORD, startApi } from './helpers.ts';

let database: TestDatabase;
let api: ReturnType<typeof startApi>;
type Member = Awaited<ReturnType<ReturnType<typeof startApi>['member']>>;
let author: Member;
let reader: Member;
let first: Member;
let second: Member;
let needId: string;
const reason = 'It is not correct.';
const query = async (text: string, values: unknown[] = []) =>
  (await database.admin.query(text, values)).rows;

beforeAll(async () => {
  database = await createTestDatabase();
  api = startApi(database);
  author = await api.member();
  reader = await api.member();
  first = await api.strongMember();
  second = await api.strongMember();
  for (const { id } of [first, second]) await addRole(database, id, 'country_superadmin', 'IN');
  const { data } = await author.client.needs.create({
    type: 'service',
    title: 'A need with a problem',
    description: 'We look for a team that can install it.',
    category: 'Software',
    countryCode: 'IN',
    city: 'Pune',
    remote: false,
    rewardType: 'success',
    successFee: 500_000,
    successConditions: 'The contract is signed.',
    endsAt: new Date(Date.now() + 9 * 86_400_000).toISOString(),
  });
  needId = data.id;
  await author.client.needs.submit(needId);
});
afterAll(() => database.drop());

it('takes a report through a removal and an appeal', async () => {
  const input = { type: 'need', id: needId, reason: 'spam', details: 'It is a copy.' } as const;
  await reader.client.reports.create(input);
  await expect(reader.client.reports.create(input)).rejects.toMatchObject({ status: 409 });
  await expect(reader.client.admin.reports.list()).rejects.toMatchObject({ status: 403 });
  const { admin } = first.client;
  const [report] = (await admin.reports.list({ status: 'open' })).data;
  expect(schemas.adminReport.parse(report)).toMatchObject({ itemId: needId, reason: 'spam' });

  await admin.removals.create({ type: 'need', id: needId, kind: 'hidden', reason });
  await expect(reader.client.needs.get(needId)).rejects.toMatchObject({ status: 404 });
  expect((await admin.reports.list({ status: 'open' })).data).toEqual([]);
  const [own] = (await author.client.removals.list()).data;
  expect(schemas.ownRemoval.parse(own)).toMatchObject({ kind: 'hidden', reason });
  await author.client.removals.appeal(own?.id as string, 'It is a true need.');

  const [mine] = (await admin.appeals.list({ status: 'open' })).data;
  expect(schemas.adminAppeal.parse(mine)).toMatchObject({ canDecide: false });
  const decision = { isAccepted: true, reason: 'The need is correct.' };
  await expect(admin.appeals.resolve(mine?.id as string, decision)).rejects.toMatchObject({
    status: 403,
  });
  await second.client.admin.appeals.resolve(mine?.id as string, decision);
  expect((await reader.client.needs.get(needId)).data.id).toBe(needId);
  expect((await admin.reviewAppeals.list()).data).toEqual([]);
});

it('dismisses a report, and restores an item', async () => {
  const { admin } = first.client;
  await reader.client.reports.create({ type: 'user', id: author.id, reason: 'other' });
  const [report] = (await admin.reports.list({ status: 'open' })).data;
  await admin.reports.dismiss(report?.id as string, reason);
  const { data } = await admin.removals.create({
    type: 'need',
    id: needId,
    kind: 'hidden',
    reason,
  });
  await admin.removals.restore(data.id, reason);
  expect((await admin.removals.list({ kind: 'hidden' })).data).toEqual([]);
});

it('gives a person their data, and deletes the account after two decisions', async () => {
  const person = await api.member();
  const { data } = await person.client.privacy.exportData();
  expect(data).toMatchObject({ user: { id: person.id, email: person.email }, needs: [] });
  await expect(person.client.privacy.request({ kind: 'correct' })).rejects.toMatchObject({
    status: 400,
  });
  const asked = (await person.client.privacy.request({ kind: 'delete' })).data;
  expect(schemas.privacyRequest.parse(asked)).toMatchObject({ kind: 'delete', status: 'open' });
  expect((await person.client.privacy.list()).data).toHaveLength(1);

  const { admin } = first.client;
  const [request] = (await admin.privacyRequests.list({ status: 'open' })).data;
  expect(schemas.adminPrivacyRequest.parse(request).userId).toBe(person.id);
  await admin.privacyRequests.resolve(asked.id, { isAccepted: true, reason });
  await expect(person.client.me()).rejects.toMatchObject({ status: 401 });
  const [removal] = (await admin.removals.list({ kind: 'deleted' })).data;
  expect(schemas.adminRemoval.parse(removal)).toMatchObject({ requestedByMe: true });
  const id = removal?.id as string;
  await expect(
    admin.removals.requestErasure(id, { erasureReason: 'privacy', reason }),
  ).rejects.toMatchObject({ status: 409 });
  await expect(admin.removals.approveErasure(id)).rejects.toMatchObject({ status: 403 });
  await second.client.admin.removals.approveErasure(id);
});

it('shows the sign-ups that wait, and decides them', async () => {
  const { browser } = api.person();
  const email = 'waits@example.com';
  await browser.post('/sign-up/email', {
    name: 'Wanda Waits',
    email,
    password: PASSWORD,
    countryCode: 'IN',
    ageConfirmed: true,
  });
  await query(`update sign_ups set status = 'waiting', network = 'unknown'
    where user_id = (select max(user_id::text)::uuid from sign_ups where created_at =
      (select max(created_at) from sign_ups))`);
  const { admin } = first.client;
  const [found] = (await admin.signUps.list({ status: 'waiting' })).data;
  expect(schemas.adminSignUp.parse(found)).toMatchObject({ userName: 'Wanda Waits' });
  const link = api.outbox.lastLink(email);
  await browser.get(link.pathname.replace('/api/auth', '') + link.search);
  const signIn = () => browser.post('/sign-in/email', { email, password: PASSWORD });
  expect((await signIn()).body.code).toBe('ACCOUNT_WAITS');
  await admin.signUps.resolve(found?.id as string, { isAccepted: true, reason });
  expect((await signIn()).status).toBe(200);

  const { data } = await admin.networkExceptions.add({
    ip: '192.0.2.77',
    countryCode: 'IN',
    maxAccounts: 50,
    reason,
  });
  const [exception] = (await admin.networkExceptions.list()).data;
  expect(schemas.networkException.parse(exception)).toMatchObject({ id: data.id });
  await admin.networkExceptions.remove(data.id);
  expect((await admin.networkExceptions.list()).data).toEqual([]);
});

it('shows and releases a reward on hold', async () => {
  const [referral] = await query(
    `insert into referrals (need_id, referrer_id, country_code, status, source, candidate_key,
       expires_at, protected_until, consented_at, accepted_at)
     values ($1, $2, 'IN', 'successful', 'direct', 'key', now(), now(), now(), now()) returning id`,
    [needId, reader.id],
  );
  const [payment] = await query(
    `insert into payments (user_id, country_code, kind, referral_id, amount, currency, price_id,
       provider, status, expires_at, paid_at)
     select $1, 'IN', 'reward', $2, 500000, 'INR', id, 'test', 'reversed', now(), now()
     from country_prices where country_code = 'IN' limit 1 returning id`,
    [author.id, referral.id],
  );
  await query(
    `insert into rewards (referral_id, payment_id, user_id, kind, country_code, amount, commission,
       currency, on_hold) values ($1, $2, $3, 'success', 'IN', 500000, 50000, 'INR', true)`,
    [referral.id, payment.id, reader.id],
  );
  const { rewards } = first.client.admin;
  const [held] = (await rewards.held()).data;
  expect(schemas.heldReward.parse(held)).toMatchObject({ paymentStatus: 'reversed' });
  await rewards.release(held?.id as string, reason);
  expect((await rewards.held()).data).toEqual([]);
  await rewards.hold(held?.id as string, reason);
  expect((await rewards.held()).data).toHaveLength(1);
});

it('closes every route of this step to a visitor', async () => {
  const { client } = api.person();
  for (const call of [
    () => client.reports.create({ type: 'need', id: needId, reason: 'spam' }),
    () => client.removals.list(),
    () => client.privacy.exportData(),
    () => client.privacy.list(),
    () => client.admin.removals.list(),
    () => client.admin.signUps.list(),
    () => client.admin.rewards.held(),
  ]) {
    await expect(call()).rejects.toMatchObject({ status: 401 });
  }
});
