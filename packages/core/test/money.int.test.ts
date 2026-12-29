import type { ActorIdentity } from '@dh/db';
import { addPlan, addRole, addUser, createTestDatabase, type TestDatabase } from '@dh/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  PlanRequiredError,
  ValidationError,
} from '../src/errors.ts';
import * as core from '../src/index.ts';
import { Outbox } from './helpers/browser.ts';

const { admin, moderation, money, needs, referrals } = core;

let database: TestDatabase;
let author: ActorIdentity;
let referrer: ActorIdentity;
let boss: ActorIdentity;
let secondBoss: ActorIdentity;
const outbox = new Outbox();
const provider = money.createTestProvider('http://localhost:3000');
const meta = { requestId: 'request-1' };
const DAY = 86_400_000;
let counter = 0;

const weak = (userId: string): ActorIdentity => ({ userId, authStrength: 'password' });
const strong = (userId: string): ActorIdentity => ({ userId, authStrength: 'mfa' });
const query = async (text: string, values: unknown[] = []) =>
  (await database.admin.query(text, values)).rows;

/** Sends a signed message of the provider to the core, as the webhook does. */
const event = (paymentId: string, type: 'paid' | 'failed' | 'reversed' = 'paid', id?: string) =>
  readPayment(paymentId).then(({ amount, currency }) => {
    const signed = money.signTestEvent({
      id: id ?? `${paymentId}-${type}`,
      type,
      paymentId,
      amount: Number(amount),
      currency,
    });
    return money.receiveEvent(database.app, provider, signed.body, signed.headers);
  });
const readPayment = async (id: string) =>
  (await query('select * from payments where id = $1', [id]))[0];
const readRewards = (referralId: string) =>
  query('select kind, status, on_hold from rewards where referral_id = $1 order by kind', [
    referralId,
  ]);
/** The balance of each account. The total must be zero. */
const balances = async (paymentId: string) =>
  Object.fromEntries(
    (
      await query(
        `select account, sum(amount)::int as total from ledger_entries where payment_id = $1
         group by account having sum(amount) <> 0`,
        [paymentId],
      )
    ).map((row) => [row.account, row.total]),
  );
const newDraft = (by = author) =>
  needs.create(
    database.app,
    by,
    {
      type: 'service',
      title: 'A new accounting system',
      description: 'We look for a team that can install it.',
      category: 'Software',
      countryCode: 'IN',
      remote: false,
      rewardType: 'both',
      acceptedFee: 10_001,
      successFee: 500_000,
      successConditions: 'The contract is signed.',
      endsAt: new Date(Date.now() + 30 * DAY),
    },
    meta,
  );
const submit = (needId: string, by = author) =>
  needs.submit(database.app, by, { needId, paymentConfirmed: true }, meta);
const candidate = () => ({
  name: 'Ravi Kumar',
  email: `person${++counter}@example.com`,
  permissionConfirmed: true,
});
/** Makes a referral with consent. The consent has its own tests. */
async function consented(): Promise<string> {
  const need = await newDraft();
  await submit(need.id);
  const { id } = await referrals.send(database.app, referrer, need.id, candidate(), meta);
  await query('alter table referrals disable trigger referrals_check_change');
  await query(`update referrals set status = 'consented', consented_at = now() where id = $1`, [
    id,
  ]);
  await query('alter table referrals enable trigger referrals_check_change');
  return id;
}
const acceptCheckout = (referralId: string, by = author) =>
  money.startAcceptance(database.app, provider, by, { referralId, termsAccepted: true });
async function accepted() {
  const referralId = await consented();
  const { paymentId } = await acceptCheckout(referralId);
  await event(paymentId);
  return { referralId, paymentId };
}
const settle = () => money.settleRewards(database.app);
const transfer = () => money.sendTransfers(database.app, provider);
const age = async (referralId: string, days: number) => {
  await query('alter table referrals disable trigger referrals_check_change');
  await query(
    `update referrals set accepted_at = accepted_at - make_interval(days => $2),
       status_changed_at = status_changed_at - make_interval(days => $2) where id = $1`,
    [referralId, days],
  );
  await query('alter table referrals enable trigger referrals_check_change');
};

beforeAll(async () => {
  database = await createTestDatabase();
  author = weak(await addUser(database, { email: 'author@example.com' }));
  referrer = weak(await addUser(database, { email: 'referrer@example.com' }));
  boss = strong(await addUser(database));
  secondBoss = strong(await addUser(database));
  await addRole(database, boss.userId, 'global_superadmin');
  await addRole(database, secondBoss.userId, 'country_superadmin', 'IN');
  await addPlan(database, author.userId);
  await addPlan(database, referrer.userId);
});
afterAll(async () => {
  const [total] = await query('select coalesce(sum(amount), 0)::int as total from ledger_entries');
  expect(total.total).toBe(0);
  await database.drop();
});

describe('a plan', () => {
  const buyer = async () => weak(await addUser(database));
  const checkout = (by: ActorIdentity) => money.startPlan(database.app, provider, by);
  const plan = (by: ActorIdentity) => money.getPlan(database.app, by, provider);

  it('shows the price and tax before the payment (rule 21.3.4)', async () => {
    const prices = await money.listPrices(database.app);
    expect(prices.find((price) => price.countryCode === 'IN')).toMatchObject({
      currency: 'INR',
      planPrice: 500,
      tax: 90,
      total: 590,
      commissionBps: 1000,
    });
    expect(await plan(await buyer())).toMatchObject({
      status: 'none',
      endsAt: null,
      canPay: true,
      freeAction: 'available',
      price: { total: 590 },
    });
  });

  it('operates for one year after the payment, and writes balanced entries', async () => {
    const user = await buyer();
    const { paymentId, url } = await checkout(user);
    expect(url).toBe(`http://localhost:3000/checkout/test/${paymentId}`);
    expect((await checkout(user)).paymentId).toBe(paymentId);
    expect((await plan(user)).status).toBe('none');
    await event(paymentId);
    const active = await plan(user);
    expect(active).toMatchObject({ status: 'active', canPay: false });
    expect(active.endsAt?.getTime()).toBeGreaterThan(Date.now() + 364 * DAY);
    expect(await balances(paymentId)).toEqual({
      provider: 590,
      plan_income: -500,
      tax_payable: -90,
    });
    await expect(checkout(user)).rejects.toThrow(ConflictError);
  });

  it('starts one time if the provider repeats its message (rule 19.3)', async () => {
    const user = await buyer();
    const { paymentId } = await checkout(user);
    await Promise.all([event(paymentId), event(paymentId), event(paymentId, 'paid', 'second-id')]);
    const plans = await query('select id from subscriptions where user_id = $1', [user.userId]);
    expect(plans).toHaveLength(1);
    expect(await balances(paymentId)).toMatchObject({ provider: 590 });
  });

  it('gives back a second payment (rule 21.5.4)', async () => {
    const user = await buyer();
    const first = await checkout(user);
    await query(`update payments set status = 'expired' where id = $1`, [first.paymentId]);
    const second = await checkout(user);
    expect(second.paymentId).not.toBe(first.paymentId);
    await event(second.paymentId);
    await event(first.paymentId);
    expect((await readPayment(first.paymentId)).status).toBe('refunded');
    await transfer();
    expect(await balances(first.paymentId)).toEqual({});
    expect((await plan(user)).status).toBe('active');
  });

  it('starts one year if two payments of one person arrive together', async () => {
    const people = await Promise.all(Array.from({ length: 6 }, buyer));
    for (const user of people) {
      const first = await checkout(user);
      await query(`update payments set status = 'expired' where id = $1`, [first.paymentId]);
      const second = await checkout(user);
      await Promise.all([event(first.paymentId), event(second.paymentId)]);
      const states = await query('select status from payments where user_id = $1 order by status', [
        user.userId,
      ]);
      expect(states.map((row) => row.status)).toEqual(['paid', 'refunded']);
    }
  });

  it('renews from the end of the current year', async () => {
    const user = await buyer();
    const endsAt = new Date(Date.now() + 20 * DAY);
    await addPlan(database, user.userId, { startsAt: new Date(Date.now() - 345 * DAY), endsAt });
    expect(await plan(user)).toMatchObject({ status: 'active', canPay: true });
    await event((await checkout(user)).paymentId);
    const renewed = await plan(user);
    expect(renewed.endsAt?.getTime()).toBeGreaterThan(endsAt.getTime() + 364 * DAY);
  });

  it('has 3 more days after its end (rule 21.5.3)', async () => {
    const user = await buyer();
    const startsAt = new Date(Date.now() - 367 * DAY);
    await addPlan(database, user.userId, { startsAt, endsAt: new Date(Date.now() - 2 * DAY) });
    expect(await plan(user)).toMatchObject({ status: 'grace', canPay: true });
  });

  it('stops after a payment reversal (rule 21.5.5)', async () => {
    const user = await buyer();
    const { paymentId } = await checkout(user);
    await event(paymentId);
    await event(paymentId, 'reversed');
    expect((await plan(user)).status).toBe('none');
    expect((await readPayment(paymentId)).status).toBe('reversed');
  });

  it('refuses a message with a false signature or a different amount', async () => {
    const { paymentId } = await checkout(await buyer());
    const message = { id: 'x1', type: 'paid', paymentId, amount: 1, currency: 'INR' } as const;
    const signed = money.signTestEvent(message);
    const receive = (body: string) =>
      money.receiveEvent(database.app, provider, body, signed.headers);
    await expect(receive(signed.body.replace('"amount":1', '"amount":590'))).rejects.toThrow(
      ForbiddenError,
    );
    await expect(receive(signed.body)).rejects.toThrow('does not agree');
    expect((await readPayment(paymentId)).status).toBe('pending');
  });

  it('sends one reminder before its end (rule 24.3)', async () => {
    const id = await addUser(database, { email: 'ending@example.com' });
    const startsAt = new Date(Date.now() - 350 * DAY);
    await addPlan(database, id, { startsAt, endsAt: new Date(Date.now() + 15 * DAY) });
    await money.remindPlans(database.app);
    await money.remindPlans(database.app);
    const app = { appName: 'DH', baseUrl: 'http://localhost:3000', mailer: outbox.mailer };
    await core.outbox.publishPending(database.app, (item) =>
      core.notifications.deliver(database.app, item, app),
    );
    expect(outbox.emails.filter((email) => email.to === 'ending@example.com')).toHaveLength(1);
  });
});

describe('a person without a plan (rules 21.1.7 and 21.6)', () => {
  it('can publish one need free, and must pay for the second', async () => {
    const user = weak(await addUser(database));
    const first = await newDraft(user);
    expect((await submit(first.id, user)).status).toBe('published');
    expect((await money.getPlan(database.app, user, provider)).freeAction).toBe('used');
    const second = await newDraft(user);
    await expect(submit(second.id, user)).rejects.toThrow(PlanRequiredError);
    await addPlan(database, user.userId);
    expect((await submit(second.id, user)).status).toBe('published');
  });

  it('gets no second free action with an email address that already used it (rule 21.6.8)', async () => {
    const users = [weak(await addUser(database)), weak(await addUser(database))] as const;
    const need = await newDraft(users[0]);
    await submit(need.id, users[0]);
    // The second account takes the address of the first account.
    const [{ email }] = await query('select email from users where id = $1', [users[0].userId]);
    await query(`update users set email = 'v1.old' where id = $1`, [users[0].userId]);
    await query('update users set email = $2 where id = $1', [users[1].userId, email]);
    expect((await money.getPlan(database.app, users[1], provider)).freeAction).toBe('used');
    const second = await newDraft(users[1]);
    await expect(submit(second.id, users[1])).rejects.toThrow(PlanRequiredError);
  });

  it('can send one free referral, and gets it back when the need closes', async () => {
    const [need, other] = [await newDraft(), await newDraft()];
    await submit(need.id);
    await submit(other.id);
    const user = weak(await addUser(database));
    const send = (id: string) => referrals.send(database.app, user, id, candidate(), meta);
    const freeAction = async () => (await money.getPlan(database.app, user, provider)).freeAction;
    await send(need.id);
    expect(await freeAction()).toBe('used');
    // Also not for the same need, and not for a post (rule 21.6.2).
    await expect(send(need.id)).rejects.toThrow(PlanRequiredError);
    await expect(send(other.id)).rejects.toThrow(PlanRequiredError);
    await expect(submit((await newDraft(user)).id, user)).rejects.toThrow(PlanRequiredError);
    await needs.close(database.app, author, need.id, meta);
    expect(await freeAction()).toBe('available');
    await send(other.id);
    expect(await freeAction()).toBe('used');
  });

  it('can use credits, and never more than the total (rule 14.1)', async () => {
    const need = await newDraft();
    await submit(need.id);
    const user = weak(await addUser(database));
    const boss = strong(await addUser(database));
    await addRole(database, boss.userId, 'global_superadmin');
    const give = (change: number, by = boss) =>
      admin.changeCredits(
        database.app,
        by,
        { userId: user.userId, change, reason: 'A gift for a test' },
        meta,
      );
    const credits = async () => (await money.getPlan(database.app, user, provider)).credits;
    await expect(give(5, user)).rejects.toThrow();
    await expect(give(-1)).rejects.toThrow('does not have');
    expect(await give(3)).toEqual({ credits: 3 });
    const send = () => referrals.send(database.app, user, need.id, candidate(), meta);
    await send();
    expect(await credits()).toBe(3);
    await send();
    const draft = await newDraft(user);
    await submit(draft.id, user);
    expect(await credits()).toBe(1);
    const results = await Promise.allSettled([send(), send()]);
    expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
    expect(await credits()).toBe(0);
    expect((await money.listCredits(database.app, user, {})).items).toHaveLength(4);
  });

  it('loses the free action after a serious violation (rules 3.4 and 21.6.7)', async () => {
    const user = weak(await addUser(database));
    const moderator = strong(await addUser(database));
    await addRole(database, moderator.userId, 'moderator', 'IN');
    const warn = (isSerious: boolean, userId = user.userId) =>
      admin.warnUser(
        database.app,
        moderator,
        { userId, isSerious, reason: 'The posts are not true' },
        meta,
      );
    const freeAction = async () => (await money.getPlan(database.app, user, provider)).freeAction;
    await warn(false);
    expect(await freeAction()).toBe('available');
    await warn(true);
    expect(await freeAction()).toBe('used');
    expect(await moderation.listOwnWarnings(database.app, user)).toMatchObject([
      { isSerious: true, reason: 'The posts are not true' },
      { isSerious: false },
    ]);
    await expect(warn(false, moderator.userId)).rejects.toThrow('own account');
  });

  it('cannot share a link', async () => {
    const need = await newDraft();
    await submit(need.id);
    const user = weak(await addUser(database));
    await expect(referrals.getLink(database.app, user, need.id)).rejects.toThrow(PlanRequiredError);
  });

  it('gets no free action if the country stopped it (rule 21.6.10)', async () => {
    const user = weak(await addUser(database));
    const need = await newDraft(user);
    await query(`update countries set free_action_enabled = false where code = 'IN'`);
    expect((await money.getPlan(database.app, user, provider)).freeAction).toBe('off');
    await expect(submit(need.id, user)).rejects.toThrow(PlanRequiredError);
    await query(`update countries set free_action_enabled = true where code = 'IN'`);
  });
});

describe('a reward', () => {
  it('needs the payment before the candidate data is visible (rules 7.2 and 7.3)', async () => {
    const referralId = await consented();
    await expect(
      money.startAcceptance(database.app, provider, author, { referralId, termsAccepted: false }),
    ).rejects.toThrow(ValidationError);
    await expect(acceptCheckout(referralId, referrer)).rejects.toThrow(ForbiddenError);
    const { paymentId } = await acceptCheckout(referralId);
    const before = await referrals.get(database.app, author, referralId);
    expect(before).toMatchObject({ status: 'consented', candidate: null });
    await event(paymentId, 'failed');
    expect((await referrals.get(database.app, author, referralId)).status).toBe('consented');
    await event(paymentId);
    const after = await referrals.get(database.app, author, referralId);
    expect(after).toMatchObject({ status: 'accepted', candidate: { name: 'Ravi Kumar' } });
    expect(await balances(paymentId)).toEqual({ provider: 510_001, held_rewards: -510_001 });
  });

  it('goes to the referrer less the commission, 7 days after its condition', async () => {
    const { referralId, paymentId } = await accepted();
    await settle();
    expect(await readRewards(referralId)).toMatchObject([{ status: 'held' }, { status: 'held' }]);
    await age(referralId, 8);
    await settle();
    expect(await readRewards(referralId)).toMatchObject([
      { kind: 'accepted', status: 'available' },
      { kind: 'success', status: 'held' },
    ]);
    await referrals.succeed(database.app, author, { referralId }, meta);
    await settle();
    expect((await readRewards(referralId))[1]).toMatchObject({ status: 'held' });
    await age(referralId, 8);
    await settle();
    expect((await readRewards(referralId))[1]).toMatchObject({ status: 'available' });
    // 10% of 10,001 is 1,000 after rounding down.
    expect(await balances(paymentId)).toEqual({
      provider: 510_001,
      referrer_payable: -(9001 + 450_000),
      commission_income: -(1000 + 50_000),
    });
  });

  it('returns to the requester 30 days after a rejection without a dispute', async () => {
    const { referralId, paymentId } = await accepted();
    await age(referralId, 8);
    await settle();
    const reason = 'The skills do not agree.';
    await referrals.reject(database.app, author, { referralId, reason }, meta);
    await age(referralId, 29);
    await settle();
    expect((await readRewards(referralId))[1]).toMatchObject({ status: 'held' });
    await age(referralId, 2);
    await settle();
    expect(await readRewards(referralId)).toMatchObject([
      { status: 'available' },
      { status: 'refunded' },
    ]);
    await transfer();
    expect(await balances(paymentId)).toEqual({
      provider: 10_001,
      referrer_payable: -9001,
      commission_income: -1000,
    });
  });

  it('waits for the decision of a dispute, then changes immediately', async () => {
    const { referralId, paymentId } = await accepted();
    await referrals.openDispute(
      database.app,
      author,
      { referralId, reason: 'The data is not correct.' },
      meta,
    );
    await age(referralId, 40);
    await settle();
    expect(await readRewards(referralId)).toMatchObject([{ status: 'held' }, { status: 'held' }]);
    const list = await admin.listDisputes(database.app, boss, { status: 'open' });
    const dispute = list.items.find((item) => item.referralId === referralId);
    const decision = { disputeId: dispute?.id as string, reason: 'The number is not real.' };
    await admin.resolveDispute(database.app, boss, { ...decision, decidedFor: 'requester' }, meta);
    await settle();
    expect(await readRewards(referralId)).toMatchObject([
      { status: 'refunded' },
      { status: 'refunded' },
    ]);
    expect((await readPayment(paymentId)).status).toBe('refunded');
    await transfer();
    expect(await balances(paymentId)).toEqual({});
  });

  it('gives the money back if the candidate removed consent before the payment', async () => {
    const referralId = await consented();
    const { paymentId } = await acceptCheckout(referralId);
    await query('alter table referrals disable trigger referrals_check_change');
    await query(
      `update referrals set status = 'rejected', consent_removed_at = now() where id = $1`,
      [referralId],
    );
    await query('alter table referrals enable trigger referrals_check_change');
    await event(paymentId);
    expect((await readPayment(paymentId)).status).toBe('refunded');
    expect(await readRewards(referralId)).toEqual([]);
    const view = await referrals.get(database.app, author, referralId);
    expect(view).toMatchObject({ status: 'rejected', candidate: null });
  });

  it('stops with a hold after a payment reversal', async () => {
    const { referralId, paymentId } = await accepted();
    await event(paymentId, 'reversed');
    await age(referralId, 8);
    await settle();
    expect(await readRewards(referralId)).toMatchObject([
      { status: 'held', on_hold: true },
      { status: 'held', on_hold: true },
    ]);
  });
});

describe('a success reward without a result (hold limit)', () => {
  const events = async (referralId: string, topic: string) =>
    query(
      `select id, topic, payload from outbox_events where topic = $1
      and payload->>'referralId' = $2 order by id`,
      [topic, referralId],
    );
  const remind = () => money.remindHolds(database.app);
  const openDispute = (referralId: string, by = referrer) =>
    referrals.openDispute(
      database.app,
      by,
      { referralId, reason: 'The contract is signed.' },
      meta,
    );

  // These tests must not use the daily limit of the referrer for the other tests.
  afterAll(async () => {
    await query('alter table referrals disable trigger referrals_check_change');
    await query(`update referrals set created_at = created_at - interval '2 days'`);
    await query('alter table referrals enable trigger referrals_check_change');
  });

  it('shows the end of the hold only while there is no result', async () => {
    const { referralId } = await accepted();
    const view = await referrals.get(database.app, author, referralId);
    expect(view.holdEndsAt?.getTime()).toBe((view.acceptedAt as Date).getTime() + 80 * DAY);
    const after = await referrals.succeed(database.app, author, { referralId }, meta);
    expect(after.holdEndsAt).toBeNull();
  });

  it('returns to the requester 80 days after the acceptance', async () => {
    const { referralId, paymentId } = await accepted();
    await referrals.start(database.app, author, { referralId }, meta);
    await age(referralId, 79);
    await settle();
    expect((await readRewards(referralId))[1]).toMatchObject({ status: 'held' });
    await age(referralId, 1);
    await settle();
    await settle();
    expect(await readRewards(referralId)).toMatchObject([
      { kind: 'accepted', status: 'available' },
      { kind: 'success', status: 'refunded' },
    ]);
    const refunds = await query('select amount::int, reason from refunds where payment_id = $1', [
      paymentId,
    ]);
    expect(refunds).toEqual([{ amount: 500_000, reason: 'hold_limit' }]);
    expect(await events(referralId, 'reward.returned')).toHaveLength(1);
  });

  it('gives no reward for a success after the refund', async () => {
    const { referralId } = await accepted();
    await age(referralId, 80);
    await settle();
    await referrals.succeed(database.app, author, { referralId }, meta);
    await age(referralId, 8);
    await settle();
    expect((await readRewards(referralId))[1]).toMatchObject({ status: 'refunded' });
  });

  it('goes to the referrer if the requester reported the success before the limit', async () => {
    const { referralId } = await accepted();
    await age(referralId, 79);
    await referrals.succeed(database.app, author, { referralId }, meta);
    await age(referralId, 8);
    await settle();
    expect((await readRewards(referralId))[1]).toMatchObject({ status: 'available' });
  });

  it('stays after the limit while a dispute is open, which the referrer can open until then', async () => {
    const { referralId } = await accepted();
    await age(referralId, 79);
    await openDispute(referralId);
    await age(referralId, 10);
    await settle();
    expect((await readRewards(referralId))[1]).toMatchObject({ status: 'held' });
  });

  it('refuses a new dispute after the limit', async () => {
    const { referralId } = await accepted();
    await age(referralId, 80);
    await expect(openDispute(referralId)).rejects.toThrow(ConflictError);
  });

  it('sends one reminder after 60 days and one after 75 days', async () => {
    const { referralId } = await accepted();
    const count = async () => (await events(referralId, 'reward.hold_ending')).length;
    await age(referralId, 59);
    await remind();
    expect(await count()).toBe(0);
    await age(referralId, 1);
    await remind();
    await remind();
    expect(await count()).toBe(1);
    await age(referralId, 15);
    await remind();
    await remind();
    expect(await count()).toBe(2);
  });

  it('sends no reminder after a success, during a dispute or after the refund', async () => {
    const [done, disputed, returned] = [await accepted(), await accepted(), await accepted()];
    await referrals.succeed(database.app, author, { referralId: done.referralId }, meta);
    await openDispute(disputed.referralId);
    for (const { referralId } of [done, disputed]) await age(referralId, 61);
    await age(returned.referralId, 80);
    await settle();
    await remind();
    for (const { referralId } of [done, disputed, returned]) {
      expect(await events(referralId, 'reward.hold_ending')).toEqual([]);
    }
  });

  it('sends the messages to the requester and the referrer', async () => {
    const { referralId } = await accepted();
    await age(referralId, 61);
    await remind();
    await age(referralId, 19);
    await settle();
    const mail = new Outbox();
    const app = { appName: 'DH', baseUrl: 'http://localhost:3000', mailer: mail.mailer };
    for (const topic of ['reward.hold_ending', 'reward.returned']) {
      const [row] = await events(referralId, topic);
      mail.emails.length = 0;
      await core.notifications.deliver(database.app, row, app);
      expect(mail.emails.map((email) => email.to).sort()).toEqual([
        'author@example.com',
        'referrer@example.com',
      ]);
      expect(mail.emails[0]?.text).toContain(`/referrals/${referralId}`);
    }
  });
});

describe('a payment reversal', () => {
  it('stops a refund that did not go out, so the person gets the money one time', async () => {
    const user = weak(await addUser(database));
    const { paymentId } = await money.startPlan(database.app, provider, user);
    await event(paymentId);
    const reason = 'The person paid by mistake.';
    await admin.refundPayment(database.app, boss, { id: paymentId, reason }, meta);
    await event(paymentId, 'reversed');
    await transfer();
    const [refund] = await query('select status from refunds where payment_id = $1', [paymentId]);
    expect(refund.status).toBe('failed');
    expect(await balances(paymentId)).toEqual({});
  });

  it('waits for the payment message if the messages come in a different sequence', async () => {
    const { paymentId } = await money.startPlan(
      database.app,
      provider,
      weak(await addUser(database)),
    );
    await expect(event(paymentId, 'reversed')).rejects.toThrow('before its payment');
    await event(paymentId);
    await event(paymentId, 'reversed');
    expect((await readPayment(paymentId)).status).toBe('reversed');
  });

  it('puts a hold on a payout that did not go out', async () => {
    const { referralId, paymentId } = await accepted();
    await age(referralId, 8);
    await settle();
    const [payout] = await money.requestPayout(database.app, provider, referrer, 'INR', meta);
    await event(paymentId, 'reversed');
    await transfer();
    const [row] = await query('select status, on_hold from payouts where id = $1', [payout?.id]);
    expect(row).toEqual({ status: 'pending', on_hold: true });
    await query(`update payouts set on_hold = false where id = $1`, [payout?.id]);
    await transfer();
  });
});

describe('a payout', () => {
  async function earn() {
    const { referralId } = await accepted();
    await age(referralId, 8);
    await settle();
  }

  it('pays all available rewards one time', async () => {
    await money.requestPayout(database.app, provider, referrer, 'INR', meta).catch(() => []);
    await transfer();
    await earn();
    const before = await money.getEarnings(database.app, referrer);
    expect(before.find((item) => item.currency === 'INR')).toMatchObject({ available: 9001 });
    const results = await Promise.allSettled([
      money.requestPayout(database.app, provider, referrer, 'INR', meta),
      money.requestPayout(database.app, provider, referrer, 'INR', meta),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    const { items } = await money.listPayouts(database.app, referrer, {});
    expect(items[0]).toMatchObject({ amount: 9001, currency: 'INR', status: 'pending' });
    await transfer();
    await transfer();
    const [sent] = (await money.listPayouts(database.app, referrer, {})).items;
    expect(sent).toMatchObject({ status: 'sent' });
    const entries = await query(
      `select count(*)::int as total from ledger_entries where payout_id = $1`,
      [sent?.id],
    );
    expect(entries[0].total).toBe(4);
  });

  it('stops while an administrator holds it (rule 16.4)', async () => {
    await earn();
    const [payout] = await money.requestPayout(database.app, provider, referrer, 'INR', meta);
    const id = payout?.id as string;
    const hold = (isHeld: boolean, by = boss) =>
      admin.holdPayout(database.app, by, { id, isHeld, reason: 'We examine this case.' }, meta);
    await expect(hold(true, referrer)).rejects.toThrow();
    await hold(true);
    await transfer();
    const status = async () =>
      (await query('select status from payouts where id = $1', [id]))[0].status;
    expect(await status()).toBe('pending');
    await hold(false);
    await transfer();
    expect(await status()).toBe('sent');
  });

  it('stops if the hold arrives after the worker read its list', async () => {
    const request = async () => {
      await earn();
      const [payout] = await money.requestPayout(database.app, provider, referrer, 'INR', meta);
      return payout?.id as string;
    };
    const first = await request();
    const second = await request();
    const sent: string[] = [];
    // The hold on the second payout comes while the worker sends the first one.
    const slow: typeof provider = {
      ...provider,
      payOut: async (input) => {
        sent.push(input.id);
        if (input.id === first) {
          const hold = { id: second, isHeld: true, reason: 'We examine this case.' };
          await admin.holdPayout(database.app, boss, hold, meta);
        }
        return { ref: input.id };
      },
    };
    await money.sendTransfers(database.app, slow);
    expect(sent).toContain(first);
    expect(sent).not.toContain(second);
    const [row] = await query('select status, on_hold from payouts where id = $1', [second]);
    expect(row).toEqual({ status: 'pending', on_hold: true });
  });

  it('tries again if the provider fails', async () => {
    await earn();
    const [payout] = await money.requestPayout(database.app, provider, referrer, 'INR', meta);
    const errors: unknown[] = [];
    const broken = { ...provider, payOut: () => Promise.reject(new Error('No connection.')) };
    await money.sendTransfers(database.app, broken, (error) => errors.push(error));
    expect(errors).toHaveLength(1);
    await transfer();
    const [row] = await query('select status from payouts where id = $1', [payout?.id]);
    expect(row.status).toBe('sent');
  });
});

describe('an administrator', () => {
  it('refunds a plan, and the plan stops', async () => {
    const user = weak(await addUser(database));
    const { paymentId } = await money.startPlan(database.app, provider, user);
    await event(paymentId);
    const refund = (by: ActorIdentity) =>
      admin.refundPayment(
        database.app,
        by,
        { id: paymentId, reason: 'The person paid by mistake.' },
        meta,
      );
    await expect(refund(strong(user.userId))).rejects.toThrow(ForbiddenError);
    await refund(boss);
    await expect(refund(boss)).rejects.toThrow(ConflictError);
    await transfer();
    expect(await balances(paymentId)).toEqual({});
    expect((await money.getPlan(database.app, user, provider)).status).toBe('none');
  });

  it('refunds only the rewards that the platform holds, after the dispute', async () => {
    const { referralId, paymentId } = await accepted();
    await age(referralId, 8);
    await settle();
    const input = { id: paymentId, reason: 'The need is not real.' };
    const refund = () => admin.refundPayment(database.app, boss, input, meta);
    const reason = 'The data is not correct.';
    await referrals.openDispute(database.app, author, { referralId, reason }, meta);
    await expect(refund()).rejects.toThrow('Decide the dispute');
    await query(`delete from disputes where referral_id = $1`, [referralId]);
    await refund();
    expect(await readRewards(referralId)).toMatchObject([
      { kind: 'accepted', status: 'available' },
      { kind: 'success', status: 'refunded' },
    ]);
    await expect(refund()).rejects.toThrow('holds no money');
    const { items } = await admin.listPayments(database.app, boss, {});
    expect(items.find((item) => item.id === paymentId)).toMatchObject({ refunded: 500_000 });
  });

  it('cannot change their own payment or payout', async () => {
    const { paymentId } = await money.startPlan(database.app, provider, boss);
    await event(paymentId);
    const reason = 'I want it back.';
    await expect(
      admin.refundPayment(database.app, boss, { id: paymentId, reason }, meta),
    ).rejects.toThrow(ForbiddenError);
  });

  it('changes a price only with a second person (rule 22.5)', async () => {
    const propose = (planPrice: number, startsAt?: Date) =>
      admin.proposePrice(
        database.app,
        boss,
        {
          countryCode: 'IN',
          planPrice,
          commissionBps: 1000,
          taxBps: 1800,
          startsAt,
          reason: 'A higher price',
        },
        meta,
      );
    const approve = (id: string, by: ActorIdentity) =>
      admin.approvePrice(database.app, by, id, meta);
    await expect(propose(100)).rejects.toThrow(ValidationError);
    const later = await propose(1200, new Date(Date.now() + DAY));
    await expect(approve(later.id, boss)).rejects.toThrow(ForbiddenError);
    await approve(later.id, secondBoss);
    const current = async () =>
      (await money.listPrices(database.app)).find((price) => price.countryCode === 'IN')?.planPrice;
    expect(await current()).toBe(500);
    await admin.cancelPrice(database.app, secondBoss, { id: later.id, reason: 'Not now.' }, meta);
    const now = await propose(1000);
    await approve(now.id, secondBoss);
    expect(await current()).toBe(1000);
    const history = await admin.listPrices(database.app, secondBoss, { countryCode: 'IN' });
    expect(history.items.map((item) => [item.planPrice, item.status])).toEqual([
      [1000, 'approved'],
      [1200, 'cancelled'],
      [500, 'approved'],
    ]);
  });

  it('reads payments only in their countries', async () => {
    const usa = strong(await addUser(database));
    await addRole(database, usa.userId, 'admin', 'US');
    expect((await admin.listPayments(database.app, usa, {})).items).toEqual([]);
    expect((await admin.listPayments(database.app, boss, {})).items.length).toBeGreaterThan(0);
    await expect(
      admin.refundPayment(
        database.app,
        usa,
        {
          id: (await admin.listPayments(database.app, boss, {})).items[0]?.id as string,
          reason: 'A test case.',
        },
        meta,
      ),
    ).rejects.toThrow(NotFoundError);
  });
});

it('closes a checkout after one hour', async () => {
  const user = weak(await addUser(database));
  const { paymentId } = await money.startPlan(database.app, provider, user);
  await query(`update payments set expires_at = now() - interval '1 minute' where id = $1`, [
    paymentId,
  ]);
  await money.expirePayments(database.app);
  expect((await readPayment(paymentId)).status).toBe('expired');
});

describe('a provider for each country', () => {
  const charge = `charge-${Date.now()}`;
  const fake = (name: string, canPayOut: boolean): core.money.PaymentProvider => ({
    name,
    createCheckout: async ({ id, returnPath }) => ({
      ref: `${name}-${id}`,
      url: `https://${name}.example${returnPath}`,
    }),
    readEvent: (body) => JSON.parse(body),
    refund: async ({ id, chargeRef }) => ({ ref: `${chargeRef}/${id}` }),
    ...(canPayOut && { payOut: async ({ id }) => ({ ref: id }) }),
  });
  const india = fake('india', false);
  const other = fake('other', true);
  const providers = {
    all: [other, india],
    forCountry: (code: string) => (code === 'IN' ? india : other),
  };
  const send = (message: object) =>
    money.receiveEvent(database.app, india, JSON.stringify(message), new Headers());

  it('keeps the charge for the refund and the reversal', async () => {
    const payer = weak(await addUser(database));
    const { paymentId, url } = await money.startPlan(database.app, providers, payer);
    expect(url).toBe('https://india.example/plan');
    const { amount, currency, provider: name } = await readPayment(paymentId);
    expect(name).toBe('india');
    const values = { amount: Number(amount), currency };
    // The reversal came first. The error makes the provider send it again.
    const reversal = { ...values, id: 'r1', type: 'reversed', chargeRef: charge };
    await expect(send(reversal)).rejects.toBeInstanceOf(NotFoundError);
    await send({ ...values, id: 'p1', type: 'paid', paymentId, chargeRef: charge });
    expect(await readPayment(paymentId)).toMatchObject({ status: 'paid', charge_ref: charge });

    // A second payment of the plan goes back to its own charge.
    const [second] = await query(
      `insert into payments (id, user_id, kind, price_id, country_code, amount, tax, currency,
         provider, expires_at)
       select uuidv7(), user_id, kind, price_id, country_code, amount, tax, currency, provider,
         expires_at from payments where id = $1 returning id`,
      [paymentId],
    );
    const again = { ...values, id: 'p2', type: 'paid', chargeRef: `${charge}-2` };
    await send({ ...again, paymentId: second.id });
    await money.sendTransfers(database.app, providers);
    const [refund] = await query('select * from refunds where payment_id = $1', [second.id]);
    expect(refund).toMatchObject({ status: 'sent', provider_ref: `${charge}-2/${refund.id}` });

    await send(reversal);
    expect(await readPayment(paymentId)).toMatchObject({ status: 'reversed' });
  });

  it('refuses a payout if the provider cannot pay a person, and keeps the money', async () => {
    const { referralId } = await accepted();
    await age(referralId, 8);
    await settle();
    const ask = () => money.requestPayout(database.app, providers, referrer, 'INR', meta);
    await expect(ask()).rejects.toThrow('Payouts are not available yet');
    expect(await readRewards(referralId)).toContainEqual(
      expect.objectContaining({ kind: 'accepted', status: 'available' }),
    );
  });
});
