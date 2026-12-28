import { type ActorIdentity, contactData } from '@dh/db';
import { addUser, createTestDatabase, type TestDatabase } from '@dh/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { money } from '../src/index.ts';

type Provider = money.PaymentProvider;
type Charge = NonNullable<Provider['renewals']>['charge'];

let database: TestDatabase;
const base = money.createTestProvider('http://localhost:3000');
const meta = { requestId: 'request-1' };
const query = async (text: string, values?: unknown[]) =>
  (await database.admin.query(text, values)).rows;

/** A provider with a selected result. It keeps the calls. */
function withResult(result: Awaited<ReturnType<Charge>> | Error, isPossible = true) {
  const calls: Parameters<Charge>[0][] = [];
  const provider: Provider = {
    ...base,
    renewals: {
      isPossible: () => isPossible,
      charge: async (payment) => {
        calls.push(payment);
        if (result instanceof Error) throw result;
        return result;
      },
    },
  };
  return { calls, provider };
}
const paid = () => withResult({ status: 'paid', chargeRef: `charge-${Math.random()}` });
const failed = () => withResult({ status: 'failed' });

const newUser = async (): Promise<ActorIdentity> => ({
  userId: await addUser(database),
  authStrength: 'password',
});
async function buy(by: ActorIdentity, renews = true): Promise<string> {
  const { paymentId } = await money.startPlan(database.app, base, by, { renews });
  const [{ amount, currency }] = await query('select * from payments where id = $1', [paymentId]);
  const { body, headers } = money.signTestEvent({
    id: `${paymentId}-paid`,
    type: 'paid',
    paymentId,
    chargeRef: `first-${paymentId}`,
    amount: Number(amount),
    currency,
  });
  await money.receiveEvent(database.app, base, body, headers);
  return paymentId;
}
/** Moves the end of the plan to this number of hours from now. */
const endIn = (by: ActorIdentity, hours: number) =>
  query(
    `update subscriptions set starts_at = now() - interval '1 year',
       ends_at = now() + make_interval(hours => $2) where user_id = $1`,
    [by.userId, hours],
  );
const nextDay = (by: ActorIdentity) =>
  query('update plan_renewals set next_attempt_at = now() where user_id = $1', [by.userId]);
const plan = (by: ActorIdentity) => money.getPlan(database.app, by, base);
const charges = (by: ActorIdentity) =>
  query(`select * from payments where user_id = $1 and renewal = 'charge' order by id`, [
    by.userId,
  ]);
const topics = async (by: ActorIdentity) =>
  (
    await query(
      `select topic from outbox_events where payload->>'userId' = $1 and topic like 'plan.renewal%'
       order by id`,
      [by.userId],
    )
  ).map(({ topic }) => topic);
/** Each test uses its own person. Thus, the other plans must not be due. */
async function member(hours = 20, renews = true): Promise<ActorIdentity> {
  await query('update plan_renewals set stopped_at = coalesce(stopped_at, now())');
  const by = await newUser();
  await buy(by, renews);
  await endIn(by, hours);
  return by;
}

beforeAll(async () => {
  database = await createTestDatabase();
});
afterAll(async () => {
  const [total] = await query('select coalesce(sum(amount), 0)::int as total from ledger_entries');
  expect(total.total).toBe(0);
  await database.drop();
});

describe('automatic renewal (rules 21.5.3, 24.2 and 24.3)', () => {
  it('charges nothing without consent, or before the last day', async () => {
    const { calls, provider } = paid();
    const without = await member(20, false);
    expect((await plan(without)).renewal).toBeNull();
    expect(await money.renewPlans(database.app, provider)).toBe(0);
    const early = await member(30);
    expect((await plan(early)).renewal).toEqual({ maxAmount: 590, currency: 'INR' });
    expect(await money.renewPlans(database.app, provider)).toBe(0);
    expect(calls).toHaveLength(0);
  });

  it('charges the saved method one time, and adds a year after the end', async () => {
    const by = await member();
    const { endsAt } = await plan(by);
    const { calls, provider } = paid();
    expect(await money.renewPlans(database.app, provider)).toBe(1);
    expect(calls).toMatchObject([
      { amount: 590, currency: 'INR', chargeRef: expect.stringMatching(/^first-/) },
    ]);
    const after = await plan(by);
    expect((after.endsAt?.getTime() ?? 0) - (endsAt?.getTime() ?? 0)).toBeGreaterThan(
      364 * 86_400_000,
    );
    expect(after.renewal).not.toBeNull();
    await nextDay(by);
    expect(await money.renewPlans(database.app, provider)).toBe(0);
    expect(calls).toHaveLength(1);
  });

  it('keeps the same payment after an error, so that nobody pays two times', async () => {
    const by = await member();
    const broken = withResult(new Error('No answer.'));
    const errors: unknown[] = [];
    await money.renewPlans(database.app, broken.provider, (error) => errors.push(error));
    expect(errors).toHaveLength(1);
    const { calls, provider } = paid();
    expect(await money.renewPlans(database.app, provider)).toBe(1);
    expect(calls[0]?.id).toBe(broken.calls[0]?.id);
    expect(await charges(by)).toHaveLength(1);
  });

  it('tries again each day after a refusal, and stops after the grace period', async () => {
    const by = await member();
    const { calls, provider } = failed();
    await money.renewPlans(database.app, provider);
    // The second run of the same day does nothing.
    await money.renewPlans(database.app, provider);
    expect(calls).toHaveLength(1);
    await endIn(by, -10);
    await nextDay(by);
    await money.renewPlans(database.app, provider);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.id).not.toBe(calls[0]?.id);
    expect((await plan(by)).status).toBe('grace');
    await endIn(by, -73);
    await nextDay(by);
    await money.renewPlans(database.app, provider);
    expect(calls).toHaveLength(2);
    expect((await plan(by)).renewal).toBeNull();
    expect(await topics(by)).toEqual([
      'plan.renewal_failed',
      'plan.renewal_failed',
      'plan.renewal_stopped',
    ]);
  });

  it('waits for the message of the provider', async () => {
    const by = await member();
    await money.renewPlans(database.app, withResult({ status: 'waiting' }).provider);
    const [payment] = await charges(by);
    expect(payment.status).toBe('pending');
    const { body, headers } = money.signTestEvent({
      id: `${payment.id}-late`,
      type: 'paid',
      paymentId: payment.id,
      chargeRef: `late-${payment.id}`,
      amount: 590,
      currency: 'INR',
    });
    await money.receiveEvent(database.app, base, body, headers);
    expect((await charges(by))[0]).toMatchObject({ status: 'paid' });
    expect((await plan(by)).canPay).toBe(false);
  });

  it('does not charge a higher price than the person accepted', async () => {
    const by = await member();
    await query('update plan_renewals set max_amount = 589 where user_id = $1', [by.userId]);
    const { calls, provider } = paid();
    expect(await money.renewPlans(database.app, provider)).toBe(0);
    expect(calls).toHaveLength(0);
    expect((await plan(by)).renewal).toBeNull();
    expect(await topics(by)).toEqual(['plan.renewal_stopped']);
  });

  it('stops when the person asks, and after a payment reversal', async () => {
    const by = await member();
    await money.stopRenewal(database.app, by, meta);
    await expect(money.stopRenewal(database.app, by, meta)).rejects.toThrow('off already');
    const { calls, provider } = paid();
    await money.renewPlans(database.app, provider);
    expect(calls).toHaveLength(0);

    const other = await newUser();
    const paymentId = await buy(other);
    const { body, headers } = money.signTestEvent({
      id: `${paymentId}-reversed`,
      type: 'reversed',
      paymentId,
      amount: 590,
      currency: 'INR',
    });
    await money.receiveEvent(database.app, base, body, headers);
    expect((await plan(other)).renewal).toBeNull();
  });

  it('refuses the consent if the provider cannot renew in the country', async () => {
    const { provider } = withResult({ status: 'failed' }, false);
    const by = await newUser();
    expect((await money.getPlan(database.app, by, provider)).canRenew).toBe(false);
    await expect(money.startPlan(database.app, provider, by, { renews: true })).rejects.toThrow(
      'not possible in your country',
    );
  });
});

describe('a payout account', () => {
  const state = { isReady: false, created: 0 };
  const provider: Provider = {
    ...base,
    name: 'bank',
    accounts: {
      isPossible: (code) => code === 'IN',
      create: async ({ userId }) => {
        state.created += 1;
        return { ref: `account-${userId}` };
      },
      open: async (ref, path) => ({ url: `https://bank.example/${ref}${path}` }),
      isReady: async () => state.isReady,
    },
  };
  const list = (by: ActorIdentity) => money.listPayoutAccounts(database.app, provider, by);
  const open = (by: ActorIdentity) =>
    money.openPayoutAccount(database.app, provider, by, 'bank', meta);

  it('is made one time, and is ready when the provider tells it', async () => {
    const by = await newUser();
    expect(await list(by)).toEqual([{ provider: 'bank', status: 'none' }]);
    const url = `https://bank.example/account-${by.userId}/earnings`;
    expect(await open(by)).toEqual({ url });
    expect(await open(by)).toEqual({ url });
    expect(state.created).toBe(1);
    expect(await list(by)).toEqual([{ provider: 'bank', status: 'waiting' }]);
    state.isReady = true;
    expect(await list(by)).toEqual([{ provider: 'bank', status: 'ready' }]);
    await expect(
      money.openPayoutAccount(database.app, provider, by, 'other', meta),
    ).rejects.toThrow();
  });

  it('is necessary for a payout, and gets the money', async () => {
    const by = await newUser();
    const payer = await newUser();
    const paymentId = await buy(payer, false);
    // Only the parts of a reward that a payout reads. The rewards have their own tests.
    const refs: (string | null)[] = [];
    const paying: Provider = {
      ...provider,
      payOut: async ({ id, accountRef }) => {
        refs.push(accountRef);
        return { ref: id };
      },
    };
    await query(
      `set session_replication_role = replica;
       insert into rewards (id, referral_id, payment_id, user_id, country_code, kind, amount,
         commission, currency, status, available_at)
       values (uuidv7(), uuidv7(), '${paymentId}', '${by.userId}', 'IN', 'accepted', 1000, 100,
         'INR', 'available', now());
       set session_replication_role = origin`,
    );
    const ask = () => money.requestPayout(database.app, paying, by, 'INR', meta);
    await expect(ask()).rejects.toThrow('Set up your payout account first.');
    await open(by);
    await list(by);
    const [payout] = await ask();
    expect(payout).toMatchObject({ amount: 900, status: 'pending' });
    await money.sendTransfers(database.app, paying);
    expect(refs).toEqual([`account-${by.userId}`]);
  });

  it('goes away with the renewal when the person is erased', async () => {
    const by = await newUser();
    await buy(by);
    await open(by);
    const count = async () =>
      (
        await query(
          `select (select count(*) from payout_accounts where user_id = $1)::int as accounts,
             (select count(*) from plan_renewals where user_id = $1)::int as renewals`,
          [by.userId],
        )
      )[0];
    const address = (name: string) =>
      contactData.encryptForLookup('users.email', `${name}-${by.userId}@example.com`);
    // A key change also writes the address, and must not remove the account.
    await query('update users set email = $2 where id = $1', [by.userId, address('changed')]);
    expect(await count()).toEqual({ accounts: 1, renewals: 1 });
    await query('update users set email = $2, email_verified = false where id = $1', [
      by.userId,
      address('erased'),
    ]);
    expect(await count()).toEqual({ accounts: 0, renewals: 0 });
  });
});
