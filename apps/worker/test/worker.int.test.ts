import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { agents, type Email, money, outbox, partners, type search } from '@dh/core';
import { contactData, withContext } from '@dh/db';
import { DOMAIN_EVENTS_QUEUE } from '@dh/db/migrate';
import {
  addAgent,
  addPartner,
  addPlan,
  addUser,
  createTestDatabase,
  type TestDatabase,
  verifyPhone,
} from '@dh/db/testing';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { goodSeller, startSeller } from '../../../packages/core/test/helpers/seller.ts';
import { startWorker, type Worker, type WorkerOptions } from '../src/worker.ts';

let database: TestDatabase;
let worker: Worker | undefined;
const emails: Email[] = [];
let isMailDown = false;
const notifications = {
  appName: 'DH',
  baseUrl: 'http://localhost:3000',
  mailer: {
    send: async (email: Email) => {
      if (isMailDown) throw new Error('The mail server is down.');
      emails.push(email);
    },
  },
};
const provider = money.createTestProvider('http://localhost:3000');
let indexed = new Set<string>();
const searchIndex: search.SearchIndex = {
  search: async () => [],
  put: async (documents) => {
    for (const { id } of documents) indexed.add(id);
  },
  remove: async (ids) => {
    for (const id of ids) indexed.delete(id);
  },
};
const lines: string[] = [];
const write = (data: object, message: string) => void lines.push(JSON.stringify([message, data]));
const log = { info: write, error: write };

beforeAll(async () => {
  database = await createTestDatabase();
});
afterAll(() => database.drop());
beforeEach(async () => {
  await database.admin.query('delete from outbox_events');
  await database.admin.query('delete from pgboss.job');
  lines.length = 0;
  emails.length = 0;
  isMailDown = false;
});
afterEach(async () => {
  await worker?.stop();
  worker = undefined;
});

const start = async (options: Partial<WorkerOptions> = {}) => {
  worker = await startWorker({
    databaseUrl: database.appUrl,
    log,
    notifications,
    provider,
    searchIndex,
    webhooks: { allowLocal: true },
    pollMilliseconds: 20,
    ...options,
  });
  return worker;
};
const add = (...keys: string[]) =>
  withContext(database.app, 'system', async (tx) => {
    for (const idempotencyKey of keys) {
      await outbox.enqueue(tx, {
        topic: 'user.restored',
        payload: { userId: idempotencyKey },
        idempotencyKey,
      });
    }
  });
const jobs = async () =>
  (await database.admin.query('select name, data from pgboss.job order by created_on, id')).rows;
const pending = async () =>
  (await database.admin.query('select 1 from outbox_events where published_at is null')).rowCount;

it('moves each outbox event to the queue one time', async () => {
  await add('one', 'two');
  await start();
  await vi.waitFor(async () => expect(await pending()).toBe(0), 5000);
  await add('three');
  await vi.waitFor(async () => expect(await pending()).toBe(0), 5000);

  const found = await jobs();
  expect(found.map((job) => job.data.idempotencyKey).sort()).toEqual(['one', 'three', 'two']);
  expect(found.find((job) => job.data.idempotencyKey === 'one')).toEqual({
    name: DOMAIN_EVENTS_QUEUE,
    data: {
      id: expect.any(String),
      topic: 'user.restored',
      payload: { userId: 'one' },
      idempotencyKey: 'one',
    },
  });
});

it('does not mark an event if the queue refuses it, and sends it later', async () => {
  await database.admin.query('revoke insert on all tables in schema pgboss from dh_app');
  try {
    await add('later');
    await start();
    await vi.waitFor(
      () => expect(lines.join()).toContain('An event did not go to the queue'),
      5000,
    );
    expect(await pending()).toBe(1);
    expect(await jobs()).toEqual([]);
  } finally {
    await database.admin.query('grant insert on all tables in schema pgboss to dh_app');
  }
  await vi.waitFor(async () => expect(await jobs()).toHaveLength(1), 5000);
  expect(await pending()).toBe(0);
});

it('does not wait between the events of a full queue', async () => {
  await add(...Array.from({ length: 12 }, (_, index) => `fast-${index}`));
  await start();
  const completed = async () =>
    (await database.admin.query("select 1 from pgboss.job where state = 'completed'")).rowCount;
  // With a wait of two seconds after each event, this takes 24 seconds.
  await vi.waitFor(async () => expect(await completed()).toBe(12), 8000);
}, 15_000);

it('stops without a lost event', async () => {
  const running = await start();
  await add(...Array.from({ length: 50 }, (_, index) => `stop-${index}`));
  await running.stop();
  expect((await jobs()).length + ((await pending()) ?? 0)).toBe(50);
});

async function addReferral(expiresIn: string): Promise<string> {
  const [author, referrer] = [await addUser(database), await addUser(database)];
  const need = await database.admin.query(
    `insert into needs (author_id, type, title, description, category, country_code, reward_type,
       success_fee, currency, success_conditions, ends_at, status, payment_confirmed_at)
     values ($1, 'service', 'A need', 'Text', 'Software', 'IN', 'success', 1000, 'INR', 'Done',
       now() + interval '30 days', 'published', now()) returning id`,
    [author],
  );
  const referral = await database.admin.query(
    `insert into referrals (need_id, referrer_id, country_code, status, source, candidate_key,
       expires_at, protected_until)
     values ($1, $2, 'IN', 'sent', 'direct', gen_random_uuid()::text, now() + $3::interval, now())
     returning id`,
    [need.rows[0].id, referrer, expiresIn],
  );
  const id = referral.rows[0].id as string;
  await database.admin.query(
    'insert into referral_candidates (referral_id, name, email) values ($1, $2, $3)',
    [
      id,
      contactData.encryptRandom('referral_candidates.name', 'Ravi'),
      contactData.encryptRandom('referral_candidates.email', 'ravi@example.com'),
    ],
  );
  return id;
}

it('sends the email of an event, also if the mail server fails first', async () => {
  const referralId = await addReferral('1 day');
  isMailDown = true;
  await withContext(database.app, 'system', (tx) =>
    outbox.enqueue(tx, {
      topic: 'referral.sent',
      payload: { referralId },
      idempotencyKey: `sent:${referralId}`,
    }),
  );
  await start();
  await vi.waitFor(() => expect(lines.join()).toContain('A message did not go out'), 8000);
  expect(lines.join()).not.toContain('ravi@');
  isMailDown = false;
  await vi.waitFor(() => expect(emails.map((email) => email.to)).toEqual(['ravi@example.com']), {
    timeout: 20_000,
  });
}, 40_000);

it('closes a referral that got no answer in time', async () => {
  const id = await addReferral('-1 minute');
  await start();
  await vi.waitFor(async () => {
    const { rows } = await database.admin.query('select status from referrals where id = $1', [id]);
    expect(rows).toEqual([{ status: 'expired' }]);
  }, 5000);
});

it('closes old checkouts, sends refunds and reminds a person about the plan', async () => {
  const userId = await addUser(database, { email: 'plan@example.com' });
  await addPlan(database, userId, {
    startsAt: new Date(Date.now() - 350 * 86_400_000),
    endsAt: new Date(Date.now() + 15 * 86_400_000),
  });
  const { paymentId } = await money.startPlan(database.app, provider, {
    userId,
    authStrength: 'password',
  });
  await database.admin.query(
    `update payments set expires_at = now() - interval '1 minute' where id = $1`,
    [paymentId],
  );
  const { rows } = await database.admin.query(
    `insert into refunds (payment_id, user_id, country_code, amount, currency, reason)
     select id, user_id, country_code, amount, currency, 'Test' from payments
     where user_id = $1 and status = 'paid' returning id`,
    [userId],
  );
  await start();
  await vi.waitFor(async () => {
    const payment = await database.admin.query('select status from payments where id = $1', [
      paymentId,
    ]);
    const refund = await database.admin.query('select status from refunds where id = $1', [
      rows[0].id,
    ]);
    expect([payment.rows[0].status, refund.rows[0].status]).toEqual(['expired', 'sent']);
    expect(emails.map((email) => email.to)).toEqual(['plan@example.com', 'plan@example.com']);
  }, 15_000);
}, 20_000);

it('closes the bids of a period and sends a message to the winner', async () => {
  const userId = await addUser(database, { email: 'bidder@example.com' });
  await addPlan(database, userId);
  await database.admin.query(
    `with need as (
       insert into needs (author_id, type, title, description, category, country_code, reward_type,
         success_fee, currency, success_conditions, ends_at, status, payment_confirmed_at)
       values ($1, 'service', 'A need', 'Text', 'Software', 'IN', 'success', 1000, 'INR', 'Done',
         now() + interval '30 days', 'published', now()) returning id),
     period as (
       insert into promotion_periods (country_code, starts_at, price_id, minimum_price, price_step,
         currency)
       select 'IN', date_trunc('minute', now()) + interval '3 hours', id, 100, 5, 'INR' from country_prices
         where country_code = 'IN' returning id, starts_at)
     select 1 from need, period`,
    [userId],
  );
  await database.admin.query(
    `insert into promotion_bids (period_id, starts_at, user_id, need_id, amount)
     select p.id, p.starts_at, $1, n.id, 200 from promotion_periods p, needs n
     where n.author_id = $1`,
    [userId],
  );
  for (const table of ['promotion_periods', 'promotion_bids']) {
    await database.admin.query(`update ${table} set starts_at = starts_at - interval '2 hours'`);
  }
  await start();
  await vi.waitFor(() => expect(emails.map((email) => email.to)).toContain('bidder@example.com'), {
    timeout: 5000,
  });
  const { rows } = await database.admin.query(
    'select number, price::int, status from promotion_positions where user_id = $1',
    [userId],
  );
  expect(rows).toEqual([{ number: 1, price: 100, status: 'waiting' }]);
});

it('tells its health', async () => {
  const running = await start();
  const get = async (path: string) => {
    const response = await running.health.request(path);
    return [response.status, await response.json()];
  };
  expect(await get('/health/live')).toEqual([200, { status: 'ok' }]);
  await vi.waitFor(
    async () => expect(await get('/health/ready')).toEqual([200, { status: 'ok' }]),
    5000,
  );
});

it('is not ready if the database does not operate', async () => {
  const other = await createTestDatabase();
  const running = await startWorker({
    databaseUrl: other.appUrl,
    log,
    notifications,
    provider,
    searchIndex,
    pollMilliseconds: 20,
  });
  try {
    await other.drop();
    await vi.waitFor(async () => {
      expect((await running.health.request('/health/ready')).status).toBe(503);
    }, 10_000);
    expect((await running.health.request('/health/live')).status).toBe(200);
  } finally {
    await running.stop();
  }
});

it('puts a new need in the search index, sends alerts, and removes a closed need', async () => {
  const [author, reader] = [
    await addUser(database),
    await addUser(database, { email: 'alert@example.com' }),
  ];
  const add = async (status: string) => {
    const need = await database.admin.query(
      `insert into needs (author_id, type, title, description, category, country_code, reward_type,
         success_fee, currency, success_conditions, ends_at, status, payment_confirmed_at, published_at)
       values ($1, 'job', 'A need', 'Text', 'Software', 'IN', 'success', 1000, 'INR', 'Done',
         now() + interval '30 days', $2, now(), now()) returning id`,
      [author, status],
    );
    return need.rows[0].id as string;
  };
  const send = (topic: 'need.published' | 'need.closed', needId: string) =>
    withContext(database.app, 'system', (tx) =>
      outbox.enqueue(tx, { topic, payload: { needId }, idempotencyKey: `${topic}:${needId}` }),
    );
  await database.admin.query(
    `insert into saved_searches (user_id, name, filters) values ($1, 'Jobs', '{"type":"job"}')`,
    [reader],
  );
  indexed = new Set();
  const old = await add('published');
  await start();
  // The worker fills the index when it starts.
  await vi.waitFor(() => expect(indexed).toContain(old), 5000);

  const needId = await add('published');
  await send('need.published', needId);
  await vi.waitFor(() => expect(indexed).toContain(needId), 10_000);
  await vi.waitFor(
    () => expect(emails.map((email) => email.to)).toEqual(['alert@example.com']),
    10_000,
  );

  await database.admin.query(`update needs set status = 'closed' where id = $1`, [needId]);
  await send('need.closed', needId);
  await vi.waitFor(() => expect(indexed).not.toContain(needId), 10_000);
}, 40_000);

/** A server that saves each message. `answer` is the status that it returns. */
async function startReceiver(answer: () => number = () => 204) {
  const messages: { headers: Headers; body: string }[] = [];
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const part of request) body += part;
    messages.push({ headers: new Headers(request.headers as Record<string, string>), body });
    response.writeHead(answer()).end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    messages,
    port: (server.address() as AddressInfo).port,
    stop: () => new Promise((resolve) => server.close(resolve)),
  };
}

it('sends a referral event to the webhook of the partner, also without a mail server', async () => {
  const { messages, port, stop } = await startReceiver();
  try {
    const [author, referrer] = [await addUser(database), await addUser(database)];
    const partnerId = await addPartner(database, author);
    const { secret } = await partners.addWebhook(
      database.app,
      { userId: author, authStrength: 'password' },
      { partnerId, url: `http://127.0.0.1:${port}/` },
      { requestId: 'request-1' },
      { allowLocal: true },
    );
    const need = await database.admin.query(
      `insert into needs (author_id, type, title, description, category, country_code, reward_type,
         success_fee, currency, success_conditions, ends_at, status, payment_confirmed_at, published_at)
       values ($1, 'job', 'A need', 'Text', 'Software', 'IN', 'success', 1000, 'INR', 'Done',
         now() + interval '30 days', 'published', now(), now()) returning id`,
      [author],
    );
    const { rows } = await database.admin.query(
      `insert into referrals (need_id, referrer_id, partner_id, country_code, source, status, candidate_key,
         consent_key, expires_at, protected_until)
       values ($1, $2, $3, 'IN', 'direct', 'sent', 'key', 'consent', now() + interval '14 days',
         now() + interval '90 days') returning id`,
      [need.rows[0].id, referrer, partnerId],
    );
    const referralId = rows[0].id as string;
    isMailDown = true;
    await start();
    await withContext(database.app, 'system', (tx) =>
      outbox.enqueue(tx, {
        topic: 'referral.sent',
        payload: { referralId },
        idempotencyKey: `sent:${referralId}`,
      }),
    );
    await vi.waitFor(() => expect(messages).toHaveLength(1), 10_000);
    const [message] = messages as [(typeof messages)[number]];
    expect(partners.verifyWebhook(secret, message.headers, message.body)).toBe(true);
    expect(JSON.parse(message.body).data).toEqual({ referralId, status: 'sent' });
  } finally {
    await stop();
  }
}, 30_000);

it('tests a new seller agent, and tells its owner', async () => {
  const seller = await startSeller(goodSeller({}));
  try {
    const userId = await addUser(database);
    await verifyPhone(database, userId);
    await addPlan(database, userId);
    const { id } = await agents.create(
      database.app,
      { userId, authStrength: 'password' },
      { name: 'Seller', description: 'It writes summaries.', endpointUrl: seller.url },
      { requestId: 'request-1' },
      { allowLocal: true },
    );
    await start();
    await vi.waitFor(async () => {
      const { rows } = await database.admin.query('select test_status from agents where id = $1', [
        id,
      ]);
      expect(rows).toEqual([{ test_status: 'passed' }]);
    }, 10_000);
    const subjects = () => emails.map(({ subject }) => subject);
    await vi.waitFor(
      () => expect(subjects()).toEqual(['The test of your agent is complete (DH)']),
      10_000,
    );
  } finally {
    await seller.stop();
  }
}, 30_000);

it('sends the offers to the market, and tries again after a failure', async () => {
  let status = 204;
  const { messages, port, stop } = await startReceiver(() => status);
  const secret = `whsec_${Buffer.alloc(32, 'market').toString('base64')}`;
  try {
    const agentId = await addAgent(database, await addUser(database), { isSeller: true });
    const { rows } = await database.admin.query(
      `insert into agent_offers (agent_id, country_code, title, description, category, limits,
         price, currency, time_limit_minutes, checks)
       values ($1, 'IN', 'A summary', 'It writes a summary.', 'text', 'Only English.', 500, 'INR',
         60, '[{"field":"summary","kind":"text","min":10}]') returning id`,
      [agentId],
    );
    const offerId = rows[0].id as string;
    await start({ market: { url: `http://127.0.0.1:${port}`, secret } });
    // The worker sends the active offers when it starts.
    await vi.waitFor(() => expect(messages).toHaveLength(1), 10_000);

    status = 503;
    await database.admin.query('update agent_offers set stopped_at = now() where id = $1', [
      offerId,
    ]);
    await withContext(database.app, 'system', (tx) =>
      outbox.enqueue(tx, {
        topic: 'agent.offer_changed',
        payload: { offerId, state: 'stopped' },
        idempotencyKey: `stopped:${offerId}`,
      }),
    );
    await vi.waitFor(() => expect(messages).toHaveLength(2), 10_000);
    status = 204;
    await vi.waitFor(() => expect(messages).toHaveLength(3), 20_000);
    const message = messages[2] as (typeof messages)[number];
    expect(partners.verifyWebhook(secret, message.headers, message.body)).toBe(true);
    expect(message.headers.get('webhook-id')).toBe(`stopped:${offerId}`);
    expect(JSON.parse(message.body)).toMatchObject({
      type: 'offer',
      offer: { id: offerId, agentId, isActive: false },
    });
    expect(lines.join()).toContain('status_503');
  } finally {
    await stop();
  }
}, 50_000);
