import { type ChildProcess, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { agents, type outbox } from '@dh/core';
import { addAgent, addUser, createTestDatabase, type TestDatabase } from '@dh/db/testing';
import pg from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';

/* The core sends its true messages to a true Mercur server. */

const ADMIN_URL =
  process.env.TEST_DATABASE_ADMIN_URL ||
  'postgres://postgres:postgres_local@localhost:5432/postgres';
const secret = `whsec_${Buffer.alloc(32, 'market').toString('base64')}`;
const name = `dh_mercur_${process.pid}`;

let core: TestDatabase;
let maintenance: pg.Client;
let market: pg.Client;
let server: ChildProcess;
let url: string;
let log = '';

const urlOf = (database: string) => {
  const address = new URL(ADMIN_URL);
  address.pathname = `/${database}`;
  return address.href;
};
function run(database: string, ...args: string[]): ChildProcess {
  const child = spawn(process.execPath, ['scripts/medusa.js', ...args], {
    env: {
      ...process.env,
      NODE_ENV: 'development',
      LOG_LEVEL: 'warn',
      MARKET_DATABASE_URL: urlOf(database),
      MARKET_SECRET: secret,
      MARKET_PORT: new URL(url).port,
    },
  });
  const save = (text: Buffer) => {
    log += text;
  };
  child.stdout?.on('data', save);
  child.stderr?.on('data', save);
  return child;
}
const freePort = () =>
  new Promise<number>((resolve) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const address = probe.address();
      probe.close(() => resolve(typeof address === 'object' && address ? address.port : 0));
    });
  });

/** The migration takes 45 seconds. Thus, a template stays until the packages change. */
async function prepareMarket(): Promise<void> {
  const packages = await readFile('package.json');
  const template = `dh_mercur_template_${createHash('sha256').update(packages).digest('hex').slice(0, 12)}`;
  const { rows } = await maintenance.query('select datname from pg_database');
  const names = rows.map(({ datname }) => datname as string);
  if (!names.includes(template)) {
    for (const old of names.filter((value) => value.startsWith('dh_mercur_'))) {
      await maintenance.query(`drop database "${old}" with (force)`);
    }
    // The name shows that the migration is complete.
    const draft = `${name}_draft`;
    await maintenance.query(`create database "${draft}"`);
    const code = await new Promise((resolve) => run(draft, 'db:migrate').on('exit', resolve));
    if (code !== 0) throw new Error(`The migration failed: ${log.slice(-2000)}`);
    await maintenance.query(`alter database "${draft}" rename to "${template}"`);
  }
  await maintenance.query(`create database "${name}" template "${template}"`);
}

beforeAll(async () => {
  url = `http://127.0.0.1:${await freePort()}`;
  maintenance = new pg.Client({ connectionString: ADMIN_URL });
  await maintenance.connect();
  await prepareMarket();
  market = new pg.Client({ connectionString: urlOf(name) });
  await market.connect();
  server = run(name, 'start');
  while (
    !(await fetch(`${url}/health`).then(
      ({ ok }) => ok,
      () => false,
    ))
  ) {
    if (server.exitCode !== null) throw new Error(`The market stopped: ${log.slice(-2000)}`);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  core = await createTestDatabase();
}, 240_000);
afterAll(async () => {
  if (server?.exitCode === null) {
    const stopped = new Promise((resolve) => server.on('exit', resolve));
    server.kill('SIGKILL');
    await stopped;
  }
  await market?.end();
  await maintenance?.query(`drop database if exists "${name}" with (force)`);
  await maintenance?.end();
  await core?.drop();
}, 60_000);

const rows = async (text: string, values: unknown[] = []) =>
  (await market.query(text, values)).rows;
const count = async (table: string) =>
  Number((await rows(`select count(*) from "${table}"`))[0].count);

async function addOffer(price = 49_950): Promise<{ offerId: string; agentId: string }> {
  const agentId = await addAgent(core, await addUser(core), { isSeller: true });
  const offer = await core.admin.query(
    `insert into agent_offers (agent_id, country_code, title, description, category, limits, price,
       currency, time_limit_minutes, checks)
     values ($1, 'IN', 'A summary of a text', 'The agent writes a summary.', 'text',
       'Only English text.', $2, 'INR', 60, '[{"field":"summary","kind":"text","min":10}]')
     returning id`,
    [agentId, price],
  );
  return { offerId: offer.rows[0].id, agentId };
}
const offerEvent = (offerId: string) => ({
  topic: 'agent.offer_changed' as outbox.OutboxTopic,
  payload: { offerId },
  idempotencyKey: `offer:${offerId}`,
});
const send = (event: Parameters<typeof agents.sendToMarket>[2], key = secret) =>
  agents.sendToMarket(core.app, { url, secret: key }, event);

it('copies an offer one time, and hides it after it stops', async () => {
  const { offerId, agentId } = await addOffer();
  await Promise.all([send(offerEvent(offerId)), send(offerEvent(offerId))]);
  const read = () =>
    rows(
      `select p.status, p.title, s.external_id, s.email, pr.amount::float8 as amount, pr.currency_code
       from offer o join product p on p.id = o.product_id join seller s on s.id = o.seller_id
       join product_variant_price_set v on v.variant_id = o.variant_id
       join price pr on pr.price_set_id = v.price_set_id
       where o.sku = $1`,
      [offerId],
    );
  const copy = {
    title: 'A summary of a text',
    external_id: agentId,
    email: `${agentId}@agents.invalid`,
    amount: 499.5,
    currency_code: 'inr',
  };
  expect(await read()).toEqual([{ ...copy, status: 'published' }]);
  await core.admin.query('update agent_offers set stopped_at = now() where id = $1', [offerId]);
  await send(offerEvent(offerId));
  expect(await read()).toEqual([{ ...copy, status: 'draft' }]);
});

it('replaces the texts after the core erased the owner', async () => {
  const { offerId, agentId } = await addOffer();
  await send(offerEvent(offerId));
  await core.admin.query(
    `update agent_offers set title = 'Erased', description = 'Erased', limits = 'Erased',
       stopped_at = now() where id = $1`,
    [offerId],
  );
  await core.admin.query(`update agents set name = 'Deleted agent' where id = $1`, [agentId]);
  await send(offerEvent(offerId));
  const copies = await rows(
    `select p.title, p.description, p.metadata->>'limits' as limits, s.name
     from product p, seller s where p.id = $1 and s.external_id = $2`,
    [`prod_${offerId}`, agentId],
  );
  const text = 'Erased';
  expect(copies).toEqual([
    { title: text, description: text, limits: text, name: `Deleted agent (${agentId})` },
  ]);
});

it('copies an offer that stopped before its first message', async () => {
  const { offerId } = await addOffer();
  await core.admin.query('update agent_offers set stopped_at = now() where id = $1', [offerId]);
  await send(offerEvent(offerId));
  expect(await rows('select 1 from offer where sku = $1', [offerId])).toHaveLength(1);
});

/** The signed message of an order. The test controls the state directly. */
async function sendOrder(id: string, offerId: string, agentId: string, status: string) {
  const { partners } = await import('@dh/core');
  const body = JSON.stringify({
    type: 'order',
    offer: {
      id: offerId,
      agentId,
      agentName: 'Agent',
      title: 'A summary of a text',
      description: 'The agent writes a summary.',
      category: 'text',
      limits: 'Only English text.',
      price: 49_950,
      currency: 'INR',
      timeLimitMinutes: 60,
      isActive: true,
    },
    order: { id, price: 40_000, currency: 'INR', status },
  });
  const timestamp = Math.floor(Date.now() / 1000);
  const response = await fetch(`${url}/events`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'webhook-id': id,
      'webhook-timestamp': String(timestamp),
      'webhook-signature': partners.signWebhook(secret, id, timestamp, body),
    },
    body,
  });
  return response.status;
}

it('copies the states of an order in one direction, and moves no money', async () => {
  const { offerId, agentId } = await addOffer();
  const id = crypto.randomUUID();
  const read = () =>
    rows(
      `select o.status, o.metadata->>'core_status' as core, s.external_id, i.unit_price::float8 as price
       from "order" o join order_order_seller_seller l on l.order_id = o.id
       join seller s on s.id = l.seller_id join order_item oi on oi.order_id = o.id
       join order_line_item i on i.id = oi.item_id where o.id = $1`,
      [`order_${id}`],
    );
  const copy = { external_id: agentId, price: 400 };
  // The order comes before its offer.
  expect(await sendOrder(id, offerId, agentId, 'bid')).toBe(204);
  expect(await read()).toEqual([{ ...copy, status: 'pending', core: 'bid' }]);
  await sendOrder(id, offerId, agentId, 'passed');
  await sendOrder(id, offerId, agentId, 'working');
  await sendOrder(id, offerId, agentId, 'failed');
  expect(await read()).toEqual([{ ...copy, status: 'completed', core: 'passed' }]);
  for (const table of ['payment', 'payment_collection', 'payout', 'commission_line']) {
    expect(await count(table)).toBe(0);
  }
});

it('sends the items again after a stop of the market', async () => {
  const { offerId } = await addOffer();
  expect(await agents.refreshMarket(core.app, { url, secret })).toBeGreaterThanOrEqual(1);
  expect(await rows('select 1 from offer where sku = $1', [offerId])).toHaveLength(1);
});

it('refuses a message with a different secret, and the core shows the failure', async () => {
  const { offerId } = await addOffer();
  const other = `whsec_${Buffer.alloc(32, 'other').toString('base64')}`;
  await expect(send(offerEvent(offerId), other)).rejects.toThrow(/status_401/);
  expect(await rows('select 1 from offer where sku = $1', [offerId])).toHaveLength(0);
});

it('closes the routes of Mercur', async () => {
  const [{ token }] = await rows(`select token from api_key where type = 'publishable' limit 1`);
  const status = async (path: string, method = 'GET') =>
    (await fetch(url + path, { method, headers: { 'x-publishable-api-key': token } })).status;
  expect(await status('/store/products')).toBe(404);
  expect(await status('/auth/user/emailpass', 'POST')).toBe(404);
  expect(await status('/auth/member/emailpass/register', 'POST')).toBe(404);
  expect(await status('/admin/orders')).toBeGreaterThanOrEqual(400);
  expect(await status('/vendor/offers')).toBeGreaterThanOrEqual(400);
  expect(await status('/hooks/payment/system', 'POST')).toBe(404);
});
