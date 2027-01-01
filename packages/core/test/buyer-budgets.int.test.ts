import type { ActorIdentity } from '@dh/db';
import { addPlan, addUser, createTestDatabase, type TestDatabase } from '@dh/db/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../src/errors.ts';
import { agents, money, needs, organisations, promotions, referrals } from '../src/index.ts';

const meta = { requestId: 'request-1' };
const provider = money.createTestProvider('http://localhost:3000');
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** The fee of each referral in this file. */
const FEE = 10_000;
let database: TestDatabase;
let count = 0;
type Person = ActorIdentity & { email: string };
let owner: Person;
let buyer: Person;
let referrer: Person;
let organisationId: string;
let buyerMember: string;

const query = async (text: string, values: unknown[] = []) =>
  (await database.admin.query(text, values)).rows;
const person = async (): Promise<Person> => {
  count += 1;
  const email = `budget${count}@example.com`;
  const userId = await addUser(database, { email });
  await addPlan(database, userId);
  return { userId, authStrength: 'password', email };
};
const members = (by: Person = owner) => organisations.members(database.app, by, organisationId);
const join = async (role: organisations.MemberRole) => {
  const someone = await person();
  const input = { email: someone.email, role };
  const { id } = await organisations.invite(database.app, owner, organisationId, input, meta);
  await organisations.answerInvitation(database.app, someone, id, true, meta);
  const member = (await members()).find(({ userId }) => userId === someone.userId);
  return { someone, memberId: member?.id as string };
};
const setBudget = (budget: number | null, by = owner, memberId = buyerMember) =>
  organisations.setBudget(database.app, by, organisationId, memberId, budget, meta);
const spent = async () => (await members()).find(({ id }) => id === buyerMember)?.spent;
const publish = async () => {
  const input = {
    organisationId,
    type: 'service' as const,
    title: 'A new accounting system',
    description: 'We look for a team that can install it.',
    category: 'Software',
    countryCode: 'IN',
    remote: true,
    rewardType: 'accepted' as const,
    acceptedFee: FEE,
    successConditions: 'The contract is signed.',
    endsAt: new Date(Date.now() + 30 * DAY),
  };
  const { id } = await needs.create(database.app, owner, input, meta);
  await needs.submit(database.app, owner, { needId: id, paymentConfirmed: true }, meta);
  await needs.approve(database.app, owner, id, meta);
  return id;
};
/** Makes a referral with consent. The consent has its own tests. */
const consented = async (needId: string) => {
  count += 1;
  const { id } = await referrals.send(
    database.app,
    referrer,
    needId,
    { name: 'Ravi Kumar', email: `candidate${count}@example.com`, permissionConfirmed: true },
    meta,
  );
  await query('alter table referrals disable trigger referrals_check_change');
  await query(`update referrals set status = 'consented', consented_at = now() where id = $1`, [
    id,
  ]);
  await query('alter table referrals enable trigger referrals_check_change');
  return id;
};
const accept = (referralId: string, by = buyer) =>
  money.startAcceptance(database.app, provider, by, { referralId, termsAccepted: true });
const pay = async (paymentId: string) => {
  const [{ amount, currency }] = await query('select * from payments where id = $1', [paymentId]);
  const signed = money.signTestEvent({
    id: `${paymentId}-paid`,
    type: 'paid',
    paymentId,
    amount: Number(amount),
    currency,
  });
  await money.receiveEvent(database.app, provider, signed.body, signed.headers);
};

beforeAll(async () => {
  database = await createTestDatabase();
});
afterAll(() => database.drop());
beforeEach(async () => {
  owner = await person();
  referrer = await person();
  const input = { name: 'Acme', countryCode: 'IN' };
  organisationId = (await organisations.create(database.app, owner, input, meta)).id;
  ({ someone: buyer, memberId: buyerMember } = await join('buyer'));
});

describe('the budget of a buyer (rule 4.7)', () => {
  it('comes only from an owner, for a buyer', async () => {
    await setBudget(50_000);
    expect((await members()).find(({ id }) => id === buyerMember)).toMatchObject({
      monthlyBudget: 50_000,
      spent: 0,
    });
    const { someone: admin, memberId } = await join('admin');
    await expect(setBudget(1, admin)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(setBudget(1, buyer)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(setBudget(1, referrer)).rejects.toBeInstanceOf(NotFoundError);
    await expect(setBudget(1, owner, memberId)).rejects.toBeInstanceOf(ConflictError);
    await expect(setBudget(-1)).rejects.toBeInstanceOf(ValidationError);
    await expect(setBudget(1.5)).rejects.toBeInstanceOf(ValidationError);
  });

  it('shows only to the owners and to the buyer', async () => {
    await setBudget(50_000);
    const { someone: viewer } = await join('viewer');
    const own = async (by: Person) =>
      (await members(by)).find(({ id }) => id === buyerMember)?.monthlyBudget;
    expect(await own(buyer)).toBe(50_000);
    expect(await own(viewer)).toBeNull();
  });

  it('goes when the role changes', async () => {
    await setBudget(50_000);
    const change = (role: organisations.MemberRole) =>
      organisations.changeRole(database.app, owner, organisationId, buyerMember, role, meta);
    await change('viewer');
    await change('buyer');
    expect((await members()).find(({ id }) => id === buyerMember)?.monthlyBudget).toBeNull();
  });
});

describe('a buyer', () => {
  it('cannot spend without a budget', async () => {
    const referralId = await consented(await publish());
    await expect(accept(referralId)).rejects.toBeInstanceOf(ConflictError);
    expect(await query('select 1 from payments where referral_id = $1', [referralId])).toEqual([]);
  });

  it('accepts and pays referrals until the budget is empty', async () => {
    const needId = await publish();
    const [first, second, third] = [
      await consented(needId),
      await consented(needId),
      await consented(needId),
    ];
    await setBudget(2 * FEE);
    await pay((await accept(first)).paymentId);
    expect(await spent()).toBe(FEE);
    // An open checkout counts, so the buyer cannot open many of them.
    const open = await accept(second);
    expect((await accept(second)).paymentId).toBe(open.paymentId);
    expect(await spent()).toBe(2 * FEE);
    await expect(accept(third)).rejects.toThrow(/budget/);
    // The other roles have no budget.
    await pay((await accept(third, owner)).paymentId);
    await query(`update payments set expires_at = now() where id = $1`, [open.paymentId]);
    expect(await spent()).toBe(FEE);
  });

  it('gets a refund back in the budget, and a new budget each month', async () => {
    const needId = await publish();
    await setBudget(FEE);
    const { paymentId } = await accept(await consented(needId));
    await pay(paymentId);
    const [{ user_id, country_code, currency }] = await query(
      'select * from payments where id = $1',
      [paymentId],
    );
    await query(
      `insert into refunds (id, payment_id, user_id, country_code, amount, currency, reason)
       values (uuidv7(), $1, $2, $3, 4000, $4, 'not_earned')`,
      [paymentId, user_id, country_code, currency],
    );
    expect(await spent()).toBe(FEE - 4000);
    await query(`update payments set paid_at = paid_at - interval '32 days' where id = $1`, [
      paymentId,
    ]);
    expect(await spent()).toBe(0);
    await accept(await consented(needId));
  });

  it('cannot open two checkouts at the same time for more than the budget', async () => {
    const needId = await publish();
    const ids = [await consented(needId), await consented(needId), await consented(needId)];
    await setBudget(FEE);
    const results = await Promise.allSettled(ids.map((id) => accept(id)));
    expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
    expect(await spent()).toBe(FEE);
  });

  it('cannot use the open checkout of a different member', async () => {
    const referralId = await consented(await publish());
    await accept(referralId, owner);
    await expect(accept(referralId)).rejects.toBeInstanceOf(ConflictError);
  });

  it('can only pay, and cannot decide, write or close', async () => {
    const needId = await publish();
    const referralId = await consented(needId);
    expect((await referrals.get(database.app, buyer, referralId)).actions).toEqual(['accept']);
    const need = await needs.get(database.app, buyer, needId);
    expect(need).toMatchObject({ isRequester: true });
    // A promotion is a payment.
    expect(Object.entries(need.permissions).filter(([, allowed]) => allowed)).toEqual([
      ['promote', true],
    ]);
    await expect(needs.close(database.app, buyer, needId, meta)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    const { someone: viewer } = await join('viewer');
    await expect(accept(referralId, viewer)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('buys a promotion with the budget', async () => {
    const needId = await publish();
    const start = Math.ceil(Date.now() / HOUR) * HOUR + HOUR / 2;
    const buy = () =>
      promotions.buy(database.app, provider, buyer, { needId, startsAt: new Date(start) }, meta);
    await expect(buy()).rejects.toThrow(/budget/);
    await setBudget(10_000_000);
    const { paymentId } = await buy();
    const [payment] = await query('select * from payments where id = $1', [paymentId]);
    expect(payment.organisation_id).toBe(organisationId);
    expect(await spent()).toBe(Number(payment.amount));
  });

  it('sets the limits of an agent of the organisation with the budget', async () => {
    await query(`update organisations set verification_status = 'verified' where id = $1`, [
      organisationId,
    ]);
    await query('update users set phone_number_verified = true where id = $1', [owner.userId]);
    const input = { name: 'Buyer agent', description: 'It buys summaries.', organisationId };
    const { id: agentId } = await agents.create(database.app, owner, input, meta);
    const rule = {
      agentId,
      categories: ['text'],
      orderLimit: 20_000,
      total: 30_000,
      approvalAbove: 15_000,
      endsAt: new Date(Date.now() + 10 * DAY),
    };
    const add = (by: Person) => agents.addRule(database.app, provider, by, rule, meta);
    await expect(add(buyer)).rejects.toThrow(/budget/);
    await setBudget(30_000);
    await pay((await add(buyer)).paymentId);
    expect(await spent()).toBe(30_000);
    const list = await agents.listFundable(database.app, buyer, organisationId);
    expect(list).toMatchObject([{ id: agentId, rule: { total: 30_000, status: 'active' } }]);
    // The buyer controls the money, but not the agent.
    await expect(agents.stop(database.app, buyer, agentId, meta)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(agents.addKey(database.app, buyer, agentId, meta)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    const { someone: viewer } = await join('viewer');
    await expect(agents.listFundable(database.app, viewer, organisationId)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(add(viewer)).rejects.toBeInstanceOf(NotFoundError);
    await agents.stopRule(database.app, buyer, list[0]?.rule?.id as string, meta);
    // The money that the agent did not use goes back to the buyer.
    expect(await spent()).toBe(0);
  });
});

describe('the payments of an organisation (rules 4.5, 4.8 and 7.6)', () => {
  const list = (by: Person, page = {}) =>
    money.listOrganisationPayments(database.app, by, organisationId, page);
  const invoice = (by: Person, id: string) =>
    money.getOrganisationInvoice(database.app, by, organisationId, id);
  const paid = async (needId: string) => {
    const { paymentId } = await accept(await consented(needId));
    await pay(paymentId);
    return paymentId;
  };

  it('show to the owner and to the finance member, also after the buyer goes', async () => {
    const needId = await publish();
    await setBudget(5 * FEE);
    const first = await paid(needId);
    const second = await paid(needId);
    // Nobody paid this checkout, so it is not in the list.
    await accept(await consented(needId));
    const { someone: finance } = await join('finance');
    await organisations.removeMember(database.app, owner, organisationId, buyerMember, meta);

    for (const reader of [owner, finance]) {
      const { items } = await list(reader);
      expect(items.map(({ id }) => id)).toEqual([second, first]);
      expect(items[0]).toMatchObject({
        kind: 'reward',
        amount: FEE,
        refunded: 0,
        currency: 'INR',
        status: 'paid',
        needTitle: 'A new accounting system',
        paidAt: expect.any(Date),
      });
      expect(items[0]?.buyerName).toBeTruthy();
      expect(await invoice(reader, first)).toMatchObject({
        id: first,
        number: expect.stringMatching(/^IN-\d{4}-\d{6}$/),
        organisationName: 'Acme',
        countryName: 'India',
      });
    }
    const page = await list(finance, { limit: 1 });
    expect(page.items.map(({ id }) => id)).toEqual([second]);
    const next = await list(finance, { limit: 1, cursor: page.nextCursor });
    expect(next.items.map(({ id }) => id)).toEqual([first]);
    expect(next.nextCursor).toBeUndefined();
  });

  it('do not show to the other roles, to a former member or to a stranger', async () => {
    const needId = await publish();
    await setBudget(FEE);
    const id = await paid(needId);
    for (const role of ['admin', 'poster', 'approver', 'viewer'] as const) {
      const { someone } = await join(role);
      await expect(list(someone)).rejects.toBeInstanceOf(ForbiddenError);
      await expect(invoice(someone, id)).rejects.toBeInstanceOf(ForbiddenError);
    }
    await expect(list(buyer)).rejects.toBeInstanceOf(ForbiddenError);
    const { someone: finance, memberId } = await join('finance');
    await organisations.removeMember(database.app, owner, organisationId, memberId, meta);
    await expect(list(finance)).rejects.toBeInstanceOf(NotFoundError);
    await expect(list(referrer)).rejects.toBeInstanceOf(NotFoundError);
    await expect(invoice(referrer, id)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('do not include the own payments of a member or a different organisation', async () => {
    const [own] = (await money.listPayments(database.app, owner, {})).items;
    expect(own?.kind).toBe('plan');
    expect((await list(owner)).items).toEqual([]);
    await expect(invoice(owner, own?.id as string)).rejects.toBeInstanceOf(NotFoundError);
    const needId = await publish();
    await setBudget(FEE);
    const id = await paid(needId);
    const stranger = await person();
    const other = await organisations.create(
      database.app,
      stranger,
      { name: 'Other', countryCode: 'IN' },
      meta,
    );
    await expect(
      money.getOrganisationInvoice(database.app, stranger, other.id, id),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});
