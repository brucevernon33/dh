import type { ActorIdentity } from '@dh/db';
import {
  addPartner,
  addRole,
  addUser,
  createTestDatabase,
  type TestDatabase,
} from '@dh/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ForbiddenError, NotFoundError } from '../src/errors.ts';
import { admin, money } from '../src/index.ts';

let database: TestDatabase;
let boss: ActorIdentity;
let owner: ActorIdentity;
let partnerId: string;
const provider = money.createTestProvider('http://localhost:3000');
const meta = { requestId: 'request-1' };
const month = new Date().toISOString().slice(0, 7);
let count = 0;
const query = async (text: string, values?: unknown[]) =>
  (await database.admin.query(text, values)).rows;
const member = async (countryCode = 'IN') => {
  count += 1;
  const email = `payer${count}@example.com`;
  const userId = await addUser(database, { email, countryCode });
  return { userId, authStrength: 'password' as const, email };
};
const record = (
  email: string,
  reference: string,
  input: { amount?: number; by?: ActorIdentity } = {},
) =>
  money.recordPartnerPayment(
    database.app,
    input.by ?? boss,
    { partnerId, email, reference, amount: input.amount ?? 590, paidAt: new Date() },
    meta,
  );
const compare = (by = boss) => money.comparePartnerReport(database.app, by, { partnerId, month });

beforeAll(async () => {
  database = await createTestDatabase();
  boss = { userId: await addUser(database), authStrength: 'mfa' };
  await addRole(database, boss.userId, 'global_superadmin');
  owner = await member();
  partnerId = await addPartner(database, owner.userId);
});
afterAll(() => database.drop());

describe('payments that a partner collects (rule 24.4)', () => {
  it('start the plan and stay a debt of the partner', async () => {
    const person = await member();
    const { id } = await record(person.email, 'INV-1');
    expect((await money.getPlan(database.app, person, provider)).status).toBe('active');
    expect((await money.getInvoice(database.app, person, id)).number).toMatch(/^IN-/);
    const ledger = await query(
      `select account, sum(amount)::int as total, max(partner_id::text) as partner
       from ledger_entries where payment_id = $1 group by account order by account::text`,
      [id],
    );
    expect(ledger).toEqual([
      { account: 'partner_payable', total: 590, partner: partnerId },
      { account: 'plan_income', total: -500, partner: null },
      { account: 'tax_payable', total: -90, partner: null },
    ]);
    await expect(record(person.email, 'INV-9')).rejects.toThrow('is active');
  });

  it('refuse a wrong amount, a used reference and a different country', async () => {
    const person = await member();
    await expect(record(person.email, 'INV-2', { amount: 500 })).rejects.toThrow('price');
    await expect(record(person.email, 'INV-1')).rejects.toThrow('has a payment');
    await expect(record((await member('US')).email, 'INV-3')).rejects.toThrow(NotFoundError);
    await expect(record(person.email, 'INV-3', { by: owner })).rejects.toThrow();
  });

  it('stop the plan after a refund, and the partner owes nothing', async () => {
    const person = await member();
    const { id } = await record(person.email, 'BACK-1');
    await admin.refundPayment(
      database.app,
      boss,
      { id, reason: 'The partner gave the money back' },
      meta,
    );
    expect((await money.getPlan(database.app, person, provider)).status).not.toBe('active');
    const [{ total }] = await query(
      `select sum(amount)::int as total from ledger_entries
       where payment_id = $1 and account = 'partner_payable'`,
      [id],
    );
    expect(total).toBe(0);
    expect(await query('select id from refunds where payment_id = $1', [id])).toEqual([]);
  });

  it('are compared with the newest report of the month', async () => {
    await record((await member()).email, 'INV-20');
    const send = (lines: { reference: string; amount: number }[], by = owner) =>
      money.sendPartnerReport(database.app, by, { partnerId, month, lines });
    await send([]);
    await send([
      { reference: 'INV-1', amount: 590 },
      { reference: 'INV-20', amount: 500 },
      { reference: 'INV-30', amount: 590 },
    ]);
    expect(await compare()).toMatchObject({
      recorded: 1180,
      reported: 1680,
      equal: 1,
      differences: [
        { reference: 'INV-20', recorded: 590, reported: 500 },
        { reference: 'INV-30', recorded: null, reported: 590 },
      ],
    });
    expect(await money.listPartnerReports(database.app, owner, partnerId)).toMatchObject([
      { payments: 3, total: 1680 },
      { payments: 0, total: 0 },
    ]);
    await expect(send([], boss)).rejects.toThrow(NotFoundError);
    await expect(compare(owner)).rejects.toThrow();
    const twice = { reference: 'INV-1', amount: 1 };
    await expect(send([twice, twice])).rejects.toThrow('two times');
  });
});

describe('the income of referrals between two countries (rule 25.9)', () => {
  it('goes to the requester country, unless a contract gives a part', async () => {
    const [author, referrer] = [await member('IN'), await member('US')];
    const reward = async (daysAgo: number) => {
      const [need] = await query(
        `insert into needs (author_id, type, title, description, category, country_code,
           reward_type, success_fee, success_conditions, currency, ends_at, status, published_at,
           payment_confirmed_at)
         values ($1, 'service', 'A need', 'A long description', 'Software', 'IN', 'success', 1000,
           'It is done', 'INR', now() + interval '30 days', 'published', now(), now())
         returning id`,
        [author.userId],
      );
      const [referral] = await query(
        `insert into referrals (need_id, referrer_id, country_code, status, source, candidate_key,
           protected_until, expires_at)
         values ($1, $2, 'IN', 'successful', 'direct', gen_random_uuid()::text, now(), now())
         returning id`,
        [need.id, referrer.userId],
      );
      const [payment] = await query(
        `insert into payments (user_id, kind, referral_id, price_id, country_code, amount,
           currency, status, provider, expires_at, paid_at)
         select $1, 'reward', $2, id, 'IN', 1000, 'INR', 'paid', 'test', now(), now()
         from country_prices where country_code = 'IN' limit 1 returning id`,
        [author.userId, referral.id],
      );
      await query(
        `insert into rewards (referral_id, payment_id, user_id, kind, country_code, amount,
           commission, currency, status, available_at, created_at)
         values ($1, $2, $3, 'success', 'IN', 1000, 100, 'INR', 'available', now(),
           now() - make_interval(days => $4))`,
        [referral.id, payment.id, referrer.userId, daysAgo],
      );
    };
    const pair = async () => (await admin.listCountryShares(database.app, boss))[0];
    await reward(1);
    expect(await pair()).toMatchObject({
      requesterCountry: 'IN',
      referrerCountry: 'US',
      shareBps: 10_000,
      totals: [{ currency: 'INR', income: 100, requesterPart: 100 }],
    });
    const set = (shareBps: number, by = boss) =>
      admin.setCountryShare(
        database.app,
        by,
        {
          requesterCountry: 'IN',
          referrerCountry: 'US',
          shareBps,
          reason: 'The contract of the two countries',
        },
        meta,
      );
    await set(7000);
    await reward(0);
    // The first reward keeps the old share.
    expect(await pair()).toMatchObject({
      shareBps: 7000,
      totals: [{ income: 200, requesterPart: 170 }],
    });
    const country: ActorIdentity = { userId: await addUser(database), authStrength: 'mfa' };
    await addRole(database, country.userId, 'country_superadmin', 'IN');
    await expect(set(1, country)).rejects.toThrow(ForbiddenError);
    expect(await admin.listCountryShares(database.app, country)).toHaveLength(1);
  });
});
