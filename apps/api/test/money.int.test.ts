import { money } from '@dh/core';
import { addRole, createTestDatabase, type TestDatabase } from '@dh/db/testing';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startApi } from './helpers.ts';

let database: TestDatabase;
let api: ReturnType<typeof startApi>;
type Member = Awaited<ReturnType<typeof api.member>>;
let boss: Member;
let secondBoss: Member;

beforeAll(async () => {
  database = await createTestDatabase();
  api = startApi(database);
  boss = await api.strongMember();
  secondBoss = await api.strongMember();
  await addRole(database, boss.id, 'global_superadmin');
  await addRole(database, secondBoss.id, 'country_superadmin', 'IN');
});
afterAll(() => database.drop());

const webhook = (body: string, headers: Headers, provider = 'test') =>
  api.send(`/api/v1/webhooks/payments/${provider}`, { method: 'POST', body, headers });

it('shows the prices without a session (rule 21.1.4)', async () => {
  const { data } = await api.person().client.prices();
  expect(data.find((price) => price.countryCode === 'IN')).toMatchObject({
    planPrice: 500,
    tax: 90,
    total: 590,
    currency: 'INR',
  });
});

it('sells a plan through the checkout, and an administrator refunds it', async () => {
  const buyer = await api.member();
  expect((await buyer.client.plan.get()).data).toMatchObject({
    status: 'none',
    canPay: true,
    freeAction: 'available',
    credits: 0,
  });
  const { data: checkout } = await buyer.client.plan.checkout();
  const visitor = api.person().client;
  expect((await visitor.testCheckout.get(checkout.paymentId)).data).toMatchObject({
    kind: 'plan',
    status: 'pending',
    amount: 590,
  });
  await visitor.testCheckout.complete(checkout.paymentId, 'paid');
  expect((await buyer.client.plan.get()).data.status).toBe('active');
  expect((await buyer.client.payments.list()).data).toMatchObject([
    { id: checkout.paymentId, kind: 'plan', amount: 590, status: 'paid', refunded: 0 },
  ]);
  await expect(buyer.client.plan.checkout()).rejects.toMatchObject({ code: 'CONFLICT' });

  await boss.client.admin.payments.refund(checkout.paymentId, 'The person paid by mistake.');
  const { data } = await boss.client.admin.payments.list();
  expect(data).toMatchObject([{ id: checkout.paymentId, status: 'refunded', refunded: 590 }]);
});

it('accepts a webhook without an origin, but not without a correct signature', async () => {
  const buyer = await api.member();
  const { data } = await buyer.client.plan.checkout();
  const signed = money.signTestEvent({
    id: 'event-1',
    type: 'paid',
    paymentId: data.paymentId,
    amount: 590,
    currency: 'INR',
  });
  expect((await webhook(signed.body, new Headers())).status).toBe(403);
  expect((await webhook(signed.body, signed.headers, 'other')).status).toBe(404);
  expect((await buyer.client.plan.get()).data.status).toBe('none');
  expect((await webhook(signed.body, signed.headers)).status).toBe(200);
  expect((await webhook(signed.body, signed.headers)).status).toBe(200);
  expect((await buyer.client.plan.get()).data.status).toBe('active');
});

it('saves a photo of less than 2 MB, and lets the browser ask for changes', async () => {
  const { client } = await api.member();
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  );
  const { data } = await client.photo.set(new Blob([png], { type: 'image/png' }));
  expect((await client.me()).data.imageId).toBe(data.imageId);
  await expect(
    client.photo.set(new Blob([Buffer.alloc(2 * 1024 * 1024 + 1)], { type: 'image/png' })),
  ).rejects.toMatchObject({ status: 413 });
  await expect(client.photo.set(new Blob(['text'], { type: 'image/png' }))).rejects.toMatchObject({
    code: 'VALIDATION_FAILED',
  });
  await client.photo.remove();
  expect((await client.me()).data.imageId).toBeNull();
});

it('renews a plan only with the consent of the person', async () => {
  const { client } = await api.member();
  expect((await client.plan.get()).data).toMatchObject({ canRenew: true, renewal: null });
  await expect(client.plan.stopRenewal()).rejects.toMatchObject({ code: 'CONFLICT' });
  const { data } = await client.plan.checkout({ renews: true });
  await client.testCheckout.complete(data.paymentId, 'paid');
  expect((await client.plan.get()).data.renewal).toEqual({ maxAmount: 590, currency: 'INR' });
  await client.plan.stopRenewal();
  expect((await client.plan.get()).data).toMatchObject({ status: 'active', renewal: null });
});

it('has no payout account for a provider that does not need one', async () => {
  const { client } = await api.member();
  expect((await client.earnings.payoutAccounts()).data).toEqual([]);
  await expect(client.earnings.openPayoutAccount('test')).rejects.toMatchObject({
    code: 'NOT_FOUND',
  });
});

it('tells a person without a plan that a plan is necessary', async () => {
  const [author, other] = [await api.member(), await api.member()];
  const { data: draft } = await author.client.needs.create({
    type: 'service',
    title: 'A new accounting system',
    description: 'We look for a team that can install it.',
    category: 'Software',
    countryCode: 'IN',
    remote: true,
    rewardType: 'success',
    successFee: 500_000,
    successConditions: 'The contract is signed.',
    endsAt: new Date(Date.now() + 10 * 86_400_000).toISOString(),
  });
  await author.client.needs.submit(draft.id);
  await expect(other.client.needs.link(draft.id)).rejects.toMatchObject({
    status: 402,
    code: 'PLAN_REQUIRED',
  });
});

it('shows the earnings, and refuses a payout without a reward', async () => {
  const { client } = await api.member();
  expect((await client.earnings.get()).data).toEqual([]);
  expect((await client.earnings.rewards()).data).toEqual([]);
  expect((await client.earnings.payouts()).data).toEqual([]);
  await expect(client.earnings.requestPayout('INR')).rejects.toMatchObject({ code: 'CONFLICT' });
});

it('changes a price with two administrators', async () => {
  const { data: proposed } = await boss.client.admin.prices.propose({
    countryCode: 'IN',
    planPrice: 900,
    commissionBps: 1000,
    taxBps: 1800,
    startsAt: new Date(Date.now() + 86_400_000).toISOString(),
    reason: 'A higher price',
  });
  await expect(boss.client.admin.prices.approve(proposed.id)).rejects.toMatchObject({
    code: 'FORBIDDEN',
  });
  await secondBoss.client.admin.prices.approve(proposed.id);
  await secondBoss.client.admin.prices.cancel(proposed.id, 'Not now, but later.');
  const { data } = await secondBoss.client.admin.prices.list({ countryCode: 'IN' });
  expect(data).toMatchObject([
    { id: proposed.id, status: 'cancelled', canApprove: false, canCancel: false },
    { planPrice: 500, status: 'approved', proposedByName: null },
  ]);
  expect((await boss.client.admin.payouts.list()).data).toEqual([]);
  await expect(
    boss.client.admin.payouts.hold(proposed.id, 'We examine this case.'),
  ).rejects.toMatchObject({ code: 'NOT_FOUND' });
});

it('needs a session for the money of a person', async () => {
  const { client } = api.person();
  for (const work of [
    client.plan.get(),
    client.plan.checkout(),
    client.payments.list(),
    client.earnings.get(),
    client.admin.payments.list(),
    client.admin.prices.list(),
  ]) {
    await expect(work).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
  }
});
