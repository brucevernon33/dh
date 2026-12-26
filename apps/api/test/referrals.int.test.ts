import { notifications, outbox } from '@dh/core';
import { addPlan, addRole, createTestDatabase, type TestDatabase } from '@dh/db/testing';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { NeedInput } from '../src/client/index.ts';
import { ORIGIN, startApi } from './helpers.ts';

let database: TestDatabase;
let api: ReturnType<typeof startApi>;
type Member = Awaited<ReturnType<typeof api.member>>;
let author: Member;
let referrer: Member;
let admin: Member;

const input = (): NeedInput => ({
  type: 'service',
  title: 'A new accounting system',
  description: 'We look for a team that can install it.',
  category: 'Software',
  countryCode: 'IN',
  city: 'Pune',
  remote: false,
  rewardType: 'success',
  successFee: 500_000,
  successConditions: 'The contract is signed.',
  endsAt: new Date(Date.now() + 10 * 86_400_000).toISOString(),
});
const deliver = () =>
  outbox.publishPending(database.app, (event) =>
    notifications.deliver(database.app, event, {
      appName: 'DH',
      baseUrl: ORIGIN,
      mailer: api.outbox.mailer,
    }),
  );
const publish = async () => {
  const { data } = await author.client.needs.create(input());
  return (await author.client.needs.submit(data.id)).data;
};

beforeAll(async () => {
  database = await createTestDatabase();
  api = startApi(database);
  author = await api.member();
  referrer = await api.member();
  admin = await api.strongMember();
  await addRole(database, admin.id, 'admin', 'IN');
  await addPlan(database, author.id);
  await addPlan(database, referrer.id);
});
afterAll(() => database.drop());

it('moves a referral from the need to a decision of a dispute', async () => {
  const need = await publish();
  expect(need).toMatchObject({ status: 'published', currency: 'INR' });
  const listed = await referrer.client.needs.list({ type: 'service', remote: false });
  expect(listed.data.map((item) => item.id)).toContain(need.id);
  expect((await referrer.client.needs.list({ remote: true })).data).toEqual([]);

  const email = 'ravi@example.com';
  const { data: sent } = await referrer.client.needs.refer(need.id, {
    name: 'Ravi Kumar',
    email,
    permissionConfirmed: true,
  });
  await deliver();
  const token = api.outbox.lastLink(email).pathname.split('/').at(-1) as string;

  // A person without an account.
  const visitor = api.person().client;
  const { data: view } = await visitor.consent.get(token);
  expect(view).toMatchObject({ maskedEmail: 'r***@example.com', actions: ['give', 'refuse'] });
  await visitor.consent.requestCode(token);
  const code = api.outbox.emails.at(-1)?.text.match(/\b\d{6}\b/)?.[0] as string;
  await expect(
    visitor.consent.decide(token, { code: 'abc', decision: 'give' }),
  ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  const { data: given } = await visitor.consent.decide(token, { code, decision: 'give' });
  expect(given.status).toBe('consented');

  const { data: received } = await author.client.needs.referrals(need.id);
  expect(received).toMatchObject([{ id: sent.id, candidate: null, actions: ['accept', 'reject'] }]);
  const { data: checkout } = await author.client.referrals.accept(sent.id);
  await author.client.testCheckout.complete(checkout.paymentId, 'paid');
  const { data: accepted } = await author.client.referrals.get(sent.id);
  expect(accepted.candidate).toEqual({ name: 'Ravi Kumar', email, phoneNumber: null });
  await author.client.referrals.start(sent.id);
  const { data: rejected } = await author.client.referrals.reject(sent.id, 'No contract.');
  expect(rejected).toMatchObject({ status: 'rejected', reason: 'No contract.' });
  await referrer.client.referrals.dispute(sent.id, 'The contract is signed.');

  const { data: disputes } = await admin.client.admin.disputes.list({ status: 'open' });
  const { data: decided } = await admin.client.admin.disputes.resolve(disputes[0]?.id as string, {
    decidedFor: 'referrer',
    reason: 'The contract shows it.',
  });
  expect(decided).toMatchObject({ status: 'resolved', referralStatus: 'successful' });
  const { data: mine } = await referrer.client.referrals.list();
  expect(mine).toMatchObject([{ id: sent.id, status: 'successful', role: 'referrer' }]);
});

it('lets a signed-in person answer a link and remove consent', async () => {
  const need = await publish();
  const { data: link } = await referrer.client.needs.link(need.id);
  const person = await api.member();
  const { data: opened } = await person.client.links.get(link.code);
  expect(opened).toMatchObject({ canRespond: true, need: { id: need.id } });
  const { data: referral } = await person.client.links.respond(link.code, { consent: true });
  expect(referral).toMatchObject({ role: 'candidate', status: 'consented' });
  const { data: removed } = await person.client.referrals.removeConsent(referral.id);
  expect(removed.status).toBe('rejected');
});

it('needs a session for all endpoints, except the consent page', async () => {
  const visitor = api.person().client;
  for (const work of [
    visitor.needs.list(),
    visitor.needs.mine(),
    visitor.referrals.list(),
    visitor.referrals.get('x'),
    visitor.links.get('x'),
    visitor.admin.disputes.list(),
  ]) {
    await expect(work).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
  }
  await expect(visitor.consent.get('x')).rejects.toMatchObject({ code: 'NOT_FOUND' });
});

it('refuses a payment statement or terms that are not `true`', async () => {
  const { data } = await author.client.needs.create(input());
  const response = await api.send(`/api/v1/needs/${data.id}/submit`, {
    method: 'POST',
    body: JSON.stringify({ paymentConfirmed: false }),
    headers: author.browser.headers({ 'content-type': 'application/json' }),
  });
  expect(response.status).toBe(400);
});

it('does not write a consent token or a link code to the log', () => {
  const text = JSON.stringify(api.lines);
  expect(text).toContain('/api/v1/consent/[token]');
  expect(text).toContain('/api/v1/links/[token]');
  const token = api.outbox.lastLink('ravi@example.com').pathname.split('/').at(-1) as string;
  expect(text).not.toContain(token);
  expect(text).not.toContain('ravi@');
});
