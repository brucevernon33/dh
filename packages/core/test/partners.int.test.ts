import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ActorIdentity } from '@dh/db';
import {
  addPartner,
  addPlan,
  addRole,
  addUser,
  createTestDatabase,
  type TestDatabase,
} from '@dh/db/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../src/errors.ts';
import * as core from '../src/index.ts';
import { post } from '../src/partners/webhooks.ts';
import { Outbox } from './helpers/browser.ts';

const { money, notifications, partners, referrals } = core;

let database: TestDatabase;
let live: string;
let other: string;
let test: string;
let owner: ActorIdentity;
let author: string;
let referrer: string;
let testAuthor: string;
let testReferrer: string;
let boss: ActorIdentity;
let secondBoss: ActorIdentity;
const mails = new Outbox();
const provider = money.createTestProvider('http://localhost:3000');
const meta = { requestId: 'request-1' };
const DAY = 86_400_000;
let counter = 0;

const weak = (userId: string): ActorIdentity => ({ userId, authStrength: 'password' });
const strong = (userId: string): ActorIdentity => ({ userId, authStrength: 'mfa' });
const query = async (text: string, values: unknown[] = []) =>
  (await database.admin.query(text, values)).rows;

type Options = {
  by?: string;
  partner?: string;
  scopes?: core.partners.PartnerScope[];
  key?: string;
};
/** Calls an operation as the API does after it examined the token. */
const call = async (name: string, input: unknown, options: Options = {}) => {
  const { by = author, partner = live, scopes = [...partners.PARTNER_SCOPES], key } = options;
  const operation = partners.findOperation(name);
  if (!operation) throw new Error(`${name} does not exist`);
  return (await partners.callOperation(
    { db: database.app, search: { index: null }, baseUrl: 'http://localhost:3000' },
    operation,
    {
      caller: {
        userId: by,
        partnerId: partner,
        clientId: 'client',
        mode: partner === test ? 'test' : 'live',
        scopes,
      },
      channel: 'api',
      input,
      key,
      meta,
    },
  )) as any;
};
const draft = () => ({
  type: 'service',
  title: 'A new accounting system',
  description: 'We look for a team that can install it.',
  category: 'Software',
  countryCode: 'IN',
  remote: false,
  rewardType: 'both',
  acceptedFee: 10_000,
  successFee: 500_000,
  successConditions: 'The contract is signed.',
  endsAt: new Date(Date.now() + 30 * DAY).toISOString(),
});
const candidate = () => ({
  name: 'Ravi Kumar',
  email: `person${++counter}@example.com`,
  permissionConfirmed: true,
});
async function publish(options: Options = {}): Promise<string> {
  const { id } = await call('create_need', draft(), options);
  await call('publish_need', { needId: id, paymentConfirmed: true }, options);
  return id;
}
async function giveConsent(referralId: string) {
  await query('alter table referrals disable trigger referrals_check_change');
  await query(`update referrals set status = 'consented', consented_at = now() where id = $1`, [
    referralId,
  ]);
  await query('alter table referrals enable trigger referrals_check_change');
}

beforeAll(async () => {
  database = await createTestDatabase();
  owner = weak(await addUser(database));
  author = await addUser(database);
  referrer = await addUser(database);
  boss = strong(await addUser(database));
  secondBoss = strong(await addUser(database));
  await addRole(database, boss.userId, 'global_superadmin');
  await addRole(database, secondBoss.userId, 'country_superadmin', 'IN');
  await addPlan(database, author);
  await addPlan(database, referrer);
  live = await addPartner(database, owner.userId);
  other = await addPartner(database, await addUser(database));
  test = await addPartner(database, owner.userId, { mode: 'test' });
  testAuthor = await addUser(database, { testPartnerId: test });
  testReferrer = await addUser(database, { testPartnerId: test });
});
afterAll(async () => {
  const [total] = await query('select coalesce(sum(amount), 0)::int as sum from ledger_entries');
  await database.drop();
  expect(total.sum).toBe(0);
});

describe('the operations', () => {
  it('are the ten functions of the rules', () => {
    expect(partners.OPERATIONS.map(({ name }) => name)).toEqual([
      'create_need',
      'publish_need',
      'search_needs',
      'get_need',
      'create_referral',
      'get_referral_status',
      'respond_to_referral',
      'confirm_outcome',
      'open_dispute',
      'get_earnings',
    ]);
  });

  it('need the right that the person gave, and a correct input', async () => {
    for (const { name, scope } of partners.OPERATIONS) {
      const scopes = partners.PARTNER_SCOPES.filter((item) => item !== scope);
      await expect(call(name, {}, { scopes })).rejects.toThrow(partners.MissingScopeError);
    }
    await expect(call('get_need', { needId: 'x' })).rejects.toThrow(ValidationError);
    await expect(call('get_need', { needId: live, extra: 1 })).rejects.toThrow(ValidationError);
  });

  it('give a payment link and never the contact data of the candidate', async () => {
    const needId = await publish();
    const person = candidate();
    const sent = await call('create_referral', { needId, ...person }, { by: referrer });
    expect(sent).toMatchObject({ status: 'sent', role: 'referrer' });
    await giveConsent(sent.id);
    const answer = await call('respond_to_referral', { referralId: sent.id, decision: 'accept' });
    expect(answer).toMatchObject({
      status: 'consented',
      paymentUrl: `http://localhost:3000/referrals/${sent.id}`,
    });
    expect(JSON.stringify([sent, answer])).not.toMatch(/Ravi|person\d+@/);
    expect(JSON.stringify(sent)).not.toContain('/consent/');
    const [row] = await query('select partner_id from referrals where id = $1', [sent.id]);
    expect(row.partner_id).toBe(live);
  });

  it('do not show the referrals of a different partner', async () => {
    const needId = await publish();
    const { id } = await call('create_referral', { needId, ...candidate() }, { by: referrer });
    const read = (options: Options) => call('get_referral_status', { referralId: id }, options);
    await expect(read({ by: referrer, partner: other })).rejects.toThrow(NotFoundError);
    // The requester must answer the referral. Thus, each of their partners can show it.
    expect((await read({ by: author, partner: other })).role).toBe('requester');
  });

  it('record each call without the input', async () => {
    await expect(call('get_need', { needId: other })).rejects.toThrow(NotFoundError);
    const { items } = await partners.listCalls(database.app, owner, { partnerId: live });
    expect(items[0]).toMatchObject({ operation: 'get_need', result: 'NOT_FOUND', channel: 'api' });
    expect(items[0]).not.toHaveProperty('userId');
    await expect(
      partners.listCalls(database.app, weak(referrer), { partnerId: live }),
    ).rejects.toThrow(NotFoundError);
  });
});

describe('a repeated request', () => {
  it('gives the first record, also for simultaneous requests', async () => {
    const needId = await publish();
    const input = { needId, ...candidate() };
    const options = { by: referrer, key: 'the-key-of-one' };
    const results = await Promise.all([1, 2, 3].map(() => call('create_referral', input, options)));
    expect(new Set(results.map(({ id }) => id)).size).toBe(1);
    expect(await query('select 1 from referrals where need_id = $1', [needId])).toHaveLength(1);
    await expect(call('create_referral', { ...input, note: 'Different' }, options)).rejects.toThrow(
      ConflictError,
    );
  });

  it('is separate for each person, and an error saves no key', async () => {
    const key = 'one-key-two-persons';
    const input = draft();
    const first = await call('create_need', input, { key });
    const second = await call('create_need', input, { key, by: referrer });
    expect(second.id).not.toBe(first.id);
    const wrong = { ...input, title: '' };
    await expect(call('create_need', wrong, { key: 'an-error-key' })).rejects.toThrow();
    await call('create_need', input, { key: 'an-error-key' });
    await expect(call('create_need', input, { key: 'short' })).rejects.toThrow(ValidationError);
    await expect(call('get_need', { needId: first.id }, { key })).rejects.toThrow(ValidationError);
  });
});

describe('test access', () => {
  const asTest = (by: string): Options => ({ by, partner: test });

  it('goes through all steps without money and without email', async () => {
    const needId = await publish(asTest(testAuthor));
    const sent = await call('create_referral', { needId, ...candidate() }, asTest(testReferrer));
    const token = String(sent.testConsentUrl).split('/').at(-1) ?? '';
    await referrals.requestConsentCode(database.app, token, {
      mailer: mails.mailer,
      appName: 'DH',
    });
    const change = { code: '000000', decision: 'give' as const };
    await referrals.decideConsent(database.app, token, change, meta);
    const input = { referralId: sent.id, decision: 'accept' };
    expect(await call('respond_to_referral', input, asTest(testAuthor))).toMatchObject({
      status: 'accepted',
      paymentUrl: null,
    });
    const done = { referralId: sent.id, outcome: 'successful' };
    expect((await call('confirm_outcome', done, asTest(testAuthor))).status).toBe('successful');
    expect(await query('select 1 from payments where referral_id = $1', [sent.id])).toEqual([]);

    const rows = await query('select id, topic, payload from outbox_events');
    const about = rows.filter(({ payload }) => payload.referralId === sent.id);
    expect(about.length).toBeGreaterThanOrEqual(4);
    const options = { appName: 'DH', baseUrl: 'http://localhost:3000', mailer: mails.mailer };
    for (const event of rows.filter(
      ({ payload }) => payload.referralId === sent.id || payload.needId === needId,
    )) {
      await notifications.deliver(database.app, event, options);
    }
    expect(mails.emails).toEqual([]);
  });

  it('is separate from the live data', async () => {
    const liveNeed = await publish();
    const testNeed = await publish(asTest(testAuthor));
    const ids = async (options: Options) =>
      (await call('search_needs', { limit: 100 }, options)).items.map((item: any) => item.id);
    expect(await ids(asTest(testReferrer))).toContain(testNeed);
    expect(await ids(asTest(testReferrer))).not.toContain(liveNeed);
    expect(await ids({ by: referrer })).not.toContain(testNeed);
    await expect(call('get_need', { needId: liveNeed }, asTest(testReferrer))).rejects.toThrow(
      NotFoundError,
    );
    const input = { needId: testNeed, ...candidate(), email: 'someone@gmail.com' };
    await expect(call('create_referral', input, asTest(testReferrer))).rejects.toThrow(
      ValidationError,
    );
  });

  it('does not let a live referral skip the payment', async () => {
    const needId = await publish();
    const { id } = await call('create_referral', { needId, ...candidate() }, { by: referrer });
    await giveConsent(id);
    await expect(money.acceptTest(database.app, weak(author), id)).rejects.toThrow(ConflictError);
  });
});

describe('the management of a partner', () => {
  const ask = (by: ActorIdentity, mode: 'live' | 'test' = 'live') =>
    partners.request(
      database.app,
      by,
      { name: 'Jobs India', website: 'https://jobs.example.com', mode },
      meta,
    );
  const client = {
    name: 'Web',
    redirectUris: ['https://jobs.example.com/back'],
    scopes: ['needs:read' as const],
    hasSecret: true,
  };
  const reason = 'We examined the company.';

  it('needs the approval of an administrator for the partner and each application', async () => {
    const person = weak(await addUser(database));
    const { id } = await ask(person);
    await expect(partners.addClient(database.app, person, id, client, meta)).rejects.toThrow(
      ConflictError,
    );
    const approve = { id, decision: 'approve' as const, reason };
    await expect(partners.decidePartner(database.app, person, approve, meta)).rejects.toThrow();
    await partners.decidePartner(database.app, boss, approve, meta);
    const added = await partners.addClient(database.app, person, id, client, meta);
    expect(added.clientSecret).toMatch(/^dhs_/);
    const disabled = async () =>
      (await query('select disabled from oauth_clients where client_id = $1', [added.clientId]))[0]
        .disabled;
    expect(await disabled()).toBe(true);
    await partners.decideClient(database.app, boss, { id: added.id, decision: 'approve' }, meta);
    expect(await disabled()).toBe(false);
    const details = await partners.get(database.app, person, id);
    expect(details).toMatchObject({ status: 'active', clients: [{ status: 'active' }] });
    expect(JSON.stringify(details)).not.toContain(added.clientSecret);
    await partners.stopClient(database.app, person, { partnerId: id, clientId: added.id }, meta);
    expect(await disabled()).toBe(true);
    await expect(partners.get(database.app, weak(referrer), id)).rejects.toThrow(NotFoundError);
  });

  it('refuses an unsafe return address and a decision about an own partner', async () => {
    for (const uri of ['http://jobs.example.com', 'javascript:alert(1)', 'https://a.example/#x']) {
      const input = { ...client, redirectUris: [uri] };
      await expect(partners.addClient(database.app, owner, live, input, meta)).rejects.toThrow(
        ValidationError,
      );
    }
    const own = await ask(boss);
    await expect(
      partners.decidePartner(database.app, boss, { id: own.id, decision: 'approve', reason }, meta),
    ).rejects.toThrow(ForbiddenError);
    const page = await partners.listForAdmin(database.app, boss, { status: 'waiting' });
    expect(page.items.find(({ id }) => id === own.id)).toMatchObject({ canDecide: false });
    await expect(partners.listForAdmin(database.app, weak(boss.userId), {})).rejects.toThrow();
  });

  it('keeps the current share after a proposal is cancelled', async () => {
    const person = weak(await addUser(database));
    const { id: partnerId } = await ask(person);
    await partners.decidePartner(
      database.app,
      boss,
      { id: partnerId, decision: 'approve', reason },
      meta,
    );
    const { id } = await partners.proposeShare(
      database.app,
      boss,
      { partnerId, shareBps: 5000, reason: 'An incorrect proposal.' },
      meta,
    );
    await expect(partners.cancelShare(database.app, person, id, meta)).rejects.toThrow();
    await partners.cancelShare(database.app, boss, id, meta);
    await expect(partners.approveShare(database.app, secondBoss, id, meta)).rejects.toThrow(
      ConflictError,
    );
    expect(await partners.get(database.app, person, partnerId)).toMatchObject({ shareBps: 0 });
  });

  it('gives the partner a share of the commission, after a second approval', async () => {
    const input = { partnerId: live, shareBps: 2500, reason: 'The agreement of this year.' };
    const { id } = await partners.proposeShare(database.app, boss, input, meta);
    await expect(partners.approveShare(database.app, boss, id, meta)).rejects.toThrow(
      ForbiddenError,
    );
    await partners.approveShare(database.app, secondBoss, id, meta);

    const needId = await publish();
    const sent = await call('create_referral', { needId, ...candidate() }, { by: referrer });
    await giveConsent(sent.id);
    const { paymentId } = await money.startAcceptance(database.app, provider, weak(author), {
      referralId: sent.id,
      termsAccepted: true,
    });
    const [payment] = await query('select amount, currency from payments where id = $1', [
      paymentId,
    ]);
    const send = (type: 'paid' | 'reversed') => {
      const signed = money.signTestEvent({
        id: `${paymentId}-${type}`,
        type,
        paymentId,
        amount: Number(payment.amount),
        currency: payment.currency,
      });
      return money.receiveEvent(database.app, provider, signed.body, signed.headers);
    };
    await send('paid');
    await call('confirm_outcome', { referralId: sent.id, outcome: 'successful' });
    await query('alter table referrals disable trigger referrals_check_change');
    await query(
      `update referrals set accepted_at = accepted_at - interval '90 days',
         status_changed_at = status_changed_at - interval '90 days' where id = $1`,
      [sent.id],
    );
    await query('alter table referrals enable trigger referrals_check_change');
    await money.settleRewards(database.app);

    const rewards = await query(
      'select status, commission, partner_share, partner_id from rewards where referral_id = $1',
      [sent.id],
    );
    expect(rewards).toHaveLength(2);
    let expected = 0;
    for (const reward of rewards) {
      expect(reward).toMatchObject({ status: 'available', partner_id: live });
      expect(Number(reward.partner_share)).toBe(Math.floor(Number(reward.commission) / 4));
      expected += Number(reward.partner_share);
    }
    expect(expected).toBeGreaterThan(0);
    const balance = async () =>
      Number(
        (
          await query(
            `select coalesce(sum(amount), 0) as sum from ledger_entries
             where account = 'partner_payable' and partner_id = $1`,
            [live],
          )
        )[0].sum,
      );
    expect(await balance()).toBe(-expected);
    expect((await partners.get(database.app, owner, live)).earnings).toEqual([
      { currency: 'INR', pending: 0, earned: expected },
    ]);
    const earnings = await call('get_earnings', {}, { by: referrer });
    expect(earnings.items).toHaveLength(2);
    expect((await call('get_earnings', {}, { by: referrer, partner: other })).items).toEqual([]);

    await send('reversed');
    expect(await balance()).toBe(0);
  });
});

describe('webhooks', () => {
  type Received = { headers: Headers; body: string };
  let server: Server;
  let url: string;
  let received: Received[] = [];
  let status = 200;
  let secret: string;

  beforeAll(async () => {
    server = createServer((request, response) => {
      let body = '';
      request.on('data', (part) => {
        body += part;
      });
      request.on('end', () => {
        received.push({ headers: new Headers(request.headers as Record<string, string>), body });
        response.writeHead(status, status === 302 ? { location: '/other' } : {}).end('answer');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`;
    const added = await partners.addWebhook(database.app, owner, { partnerId: live, url }, meta, {
      allowLocal: true,
    });
    secret = added.secret;
  });
  afterAll(() => new Promise((resolve) => server.close(resolve)));
  beforeEach(async () => {
    received = [];
    status = 200;
    await query('delete from webhook_deliveries');
  });

  const local = { allowLocal: true };
  const makeEvent = async () => {
    const needId = await publish();
    const { id } = await call('create_referral', { needId, ...candidate() }, { by: referrer });
    const [event] = await query(
      `select id, topic, payload from outbox_events where payload ->> 'referralId' = $1`,
      [id],
    );
    return { id, event };
  };
  const readDelivery = async () => (await query('select * from webhook_deliveries'))[0];
  const makeDue = () => query('update webhook_deliveries set next_attempt_at = now()');

  it('sends one signed message without contact data', async () => {
    const { id, event } = await makeEvent();
    expect(await partners.addDeliveries(database.app, event)).toBe(1);
    expect(await partners.addDeliveries(database.app, event)).toBe(0);
    const counts = await Promise.all([1, 2].map(() => partners.sendDue(database.app, local)));
    expect(counts.sort()).toEqual([0, 1]);
    expect(received).toHaveLength(1);
    const [message] = received as [Received];
    expect(JSON.parse(message.body)).toEqual({
      type: 'referral.status_changed',
      timestamp: expect.any(String),
      data: { referralId: id, status: 'sent' },
    });
    expect(message.headers.get('webhook-id')).toBe(event.id);
    expect(partners.verifyWebhook(secret, message.headers, message.body)).toBe(true);
    expect(partners.verifyWebhook(secret, message.headers, `${message.body} `)).toBe(false);
    const late = Date.now() + 10 * 60_000;
    expect(partners.verifyWebhook(secret, message.headers, message.body, late)).toBe(false);
    expect(await readDelivery()).toMatchObject({ status: 'sent', result: 'ok', attempts: 1 });
  });

  it('tries eight times with the same id, then shows the failure', async () => {
    const { event } = await makeEvent();
    await partners.addDeliveries(database.app, event);
    status = 500;
    for (let attempt = 1; attempt <= partners.MAX_ATTEMPTS; attempt += 1) {
      expect(await partners.sendDue(database.app, local)).toBe(1);
      expect(await partners.sendDue(database.app, local)).toBe(0);
      await makeDue();
    }
    expect(await partners.sendDue(database.app, local)).toBe(0);
    expect(new Set(received.map(({ headers }) => headers.get('webhook-id')))).toEqual(
      new Set([event.id]),
    );
    expect(received).toHaveLength(8);
    expect(await readDelivery()).toMatchObject({ status: 'failed', result: 'status_500' });
    const { items } = await partners.listDeliveries(database.app, owner, { partnerId: live });
    expect(items).toMatchObject([{ status: 'failed', attempts: 8 }]);
  });

  it('follows no redirect', async () => {
    status = 302;
    expect(await post(url, {}, '{}', local)).toBe('status_302');
    expect(received).toHaveLength(1);
  });

  it('refuses the internal network, also through a public name', async () => {
    for (const address of ['127.0.0.1', '169.254.169.254', '::1', '10.0.0.1']) {
      const result = await post('https://partner.example/hook', {}, '{}', {
        resolve: async () => [{ address: '8.8.8.8' }, { address }],
      });
      expect(result).toBe('address_not_permitted');
    }
    for (const target of [
      url,
      'https://127.0.0.1/',
      'https://[::1]/',
      'https://169.254.169.254/',
    ]) {
      expect(await post(target, {}, '{}')).toBe('address_not_permitted');
      await expect(
        partners.addWebhook(database.app, owner, { partnerId: live, url: target }, meta),
      ).rejects.toThrow(ValidationError);
    }
    expect(received).toEqual([]);
  });

  it('sends nothing for a referral of a different partner, or after a stop', async () => {
    const needId = await publish({ partner: other });
    const sent = await call(
      'create_referral',
      { needId, ...candidate() },
      { by: referrer, partner: other },
    );
    const event = { id: core.uuidv7(), topic: 'referral.sent', payload: { referralId: sent.id } };
    expect(await partners.addDeliveries(database.app, event)).toBe(0);

    const { event: own } = await makeEvent();
    await partners.addDeliveries(database.app, own);
    const [hook] = await query('select id from webhooks where partner_id = $1', [live]);
    await partners.stopWebhook(database.app, owner, { partnerId: live, webhookId: hook.id }, meta);
    expect(await partners.sendDue(database.app, local)).toBe(0);
    expect(await readDelivery()).toMatchObject({ status: 'failed', result: 'webhook_stopped' });
    expect(received).toEqual([]);
  });

  it('removes old records', async () => {
    await query(`update partner_calls set created_at = now() - interval '91 days'`);
    await query(`update idempotency_keys set expires_at = now()`);
    expect(await partners.removeOld(database.app)).toBeGreaterThan(0);
    expect(
      await query('select 1 from partner_calls union all select 1 from idempotency_keys'),
    ).toEqual([]);
  });
});
