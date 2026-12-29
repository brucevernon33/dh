import {
  admin,
  agents,
  moderation,
  money,
  notifications,
  opportunities,
  outbox,
  partners,
  promotions,
  referrals,
  reviews,
  safeError,
  search,
} from '@dh/core';
import { closeDb, createDb } from '@dh/db';
import { DOMAIN_EVENTS_QUEUE } from '@dh/db/migrate';
import { sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { fromDrizzle, PgBoss } from 'pg-boss';

export type Log = {
  info(data: object, message: string): void;
  error(data: object, message: string): void;
};
export type WorkerOptions = {
  databaseUrl: string;
  log: Log;
  notifications: notifications.NotificationOptions;
  /** Sends the refunds and the payouts. */
  provider: money.PaymentProvider | money.PaymentProviders;
  /** Limits for the webhooks of partners and for the seller agents. */
  webhooks?: partners.SendOptions;
  /** `null`: the database does the search. */
  searchIndex: search.SearchIndex | null;
  /** `null`: the offers and the orders of agents have no copy in Mercur. */
  market?: agents.MarketOptions | null;
  pollMilliseconds?: number;
};
export type Worker = { health: Hono; stop(): Promise<void> };

const BATCH = 100;
const WEBHOOK_BATCH = 10;
const LONGEST_WAIT = 30_000;
const CHORES_INTERVAL = 60_000;
/** After these events, the search index gets the need again. */
const NEED_TOPICS = new Set(['need.published', 'need.closed', 'need.hidden', 'need.restored']);

/**
 * Moves the outbox events to the queue, sends the messages of the events and does the regular
 * tasks for referrals and money, until `stop` is called.
 */
export async function startWorker(options: WorkerOptions): Promise<Worker> {
  const { databaseUrl, log, searchIndex, market, pollMilliseconds = 1000 } = options;
  const onError = (error: Error) => log.error({ error: safeError(error) }, 'A connection failed.');
  const db = createDb(databaseUrl, { max: 3, applicationName: 'dh-worker', onError });
  // The migration makes the tables. The application role has no permission to change them.
  const boss = new PgBoss({
    connectionString: databaseUrl,
    max: 2,
    migrate: false,
    createSchema: false,
    schedule: false,
    reindex: false,
  });
  boss.on('error', onError);
  await boss.start();

  async function updateScores({ topic, payload }: outbox.OutboxEvent): Promise<void> {
    if (reviews.SCORE_TOPICS.has(topic)) await reviews.recalculate(db, String(payload.referralId));
  }
  /** The queue can send an event again. Each step here can occur two times without a problem. */
  async function updateSearch({ topic, payload }: outbox.OutboxEvent): Promise<void> {
    if (topic === 'owner.changed' && searchIndex) {
      const owner = { type: String(payload.ownerType), id: String(payload.ownerId) };
      return search.syncOwner(db, searchIndex, owner);
    }
    if (!NEED_TOPICS.has(topic)) return;
    const needId = String(payload.needId);
    if (topic === 'need.published') await search.sendAlerts(db, needId);
    if (searchIndex) await search.syncNeed(db, searchIndex, needId);
  }

  // Without this option, the queue waits two seconds after each event.
  await boss.work<outbox.OutboxEvent>(
    DOMAIN_EVENTS_QUEUE,
    { burstWhenBatchFull: true },
    async (jobs) => {
      for (const { data: event } of jobs) {
        try {
          // First, because a mail server that is down must not stop the webhooks.
          await partners.addDeliveries(db, event);
          await notifications.deliver(db, event, options.notifications);
          await updateScores(event);
          await updateSearch(event);
          // Last, because a market that is down must not stop the other steps.
          if (market) await agents.sendToMarket(db, market, event);
        } catch (error) {
          log.error(
            { eventId: event.id, topic: event.topic, error: safeError(error) },
            'A message did not go out, or a score, the search, a webhook or the market did not change. The queue tries again.',
          );
          throw error;
        }
      }
    },
  );

  let isHealthy = false;
  let failures = 0;
  const stopping = new AbortController();

  /** Returns the time to wait before the next batch. */
  async function publishBatch(): Promise<number> {
    try {
      const { published, failed } = await outbox.publishPending(
        db,
        // The job and the mark of the event save in one transaction.
        async (event, tx) => {
          await boss.send(DOMAIN_EVENTS_QUEUE, event, { db: fromDrizzle(tx, sql) });
        },
        {
          limit: BATCH,
          onFailure: (event, error) =>
            log.error(
              { eventId: event.id, topic: event.topic, error: safeError(error) },
              'An event did not go to the queue.',
            ),
        },
      );
      if (published > 0) log.info({ published }, 'The events are in the queue.');
      isHealthy = failed === 0;
      failures = failed === 0 ? 0 : failures + 1;
      if (published === BATCH) return 0;
    } catch (error) {
      isHealthy = false;
      failures += 1;
      log.error({ error: safeError(error) }, 'The worker cannot read the events.');
    }
    return Math.min(pollMilliseconds * 2 ** Math.min(failures, 5), LONGEST_WAIT);
  }

  const wait = (milliseconds: number) =>
    new Promise<void>((resolve) => {
      if (stopping.signal.aborted) return resolve();
      const timer = setTimeout(done, milliseconds);
      function done() {
        clearTimeout(timer);
        stopping.signal.removeEventListener('abort', done);
        resolve();
      }
      stopping.signal.addEventListener('abort', done);
    });

  const onMoneyError = (error: unknown) =>
    log.error({ error: safeError(error) }, 'A money task failed. The worker tries again.');
  /** Each task finds its own rows. Thus, a task that failed continues at the next time. */
  const chores: [name: string, work: () => Promise<number>][] = [
    ['close old referrals', () => referrals.expireOverdue(db)],
    ['close old opportunities', () => opportunities.closeOld(db)],
    ['close old checkouts', () => money.expirePayments(db)],
    // The close comes first. Thus, a winner gets the full time to pay.
    ['close promotion bids', () => promotions.closePeriods(db, onMoneyError)],
    ['end unpaid promotions', () => promotions.endUnpaid(db)],
    ['close agent orders and rules', () => agents.closeDue(db, onMoneyError)],
    ['settle rewards', () => money.settleRewards(db, onMoneyError)],
    ['send hold reminders', () => money.remindHolds(db, onMoneyError)],
    ['send refunds and payouts', () => money.sendTransfers(db, options.provider, onMoneyError)],
    ['propose prices of levels', () => admin.proposeLevelPrices(db)],
    ['renew plans', () => money.renewPlans(db, options.provider, onMoneyError)],
    ['send plan reminders', () => money.remindPlans(db)],
    ['erase deleted items', () => moderation.eraseDue(db)],
    ['remove old partner records', () => partners.removeOld(db)],
    ['remove old agent calls', () => agents.removeOld(db)],
  ];
  let nextChores = 0;
  async function doChores(): Promise<void> {
    if (Date.now() < nextChores) return;
    nextChores = Date.now() + CHORES_INTERVAL;
    for (const [task, work] of chores) {
      if (stopping.signal.aborted) return;
      try {
        const changed = await work();
        if (changed > 0) log.info({ task, changed }, 'A regular task is complete.');
      } catch (error) {
        log.error({ task, error: safeError(error) }, 'A regular task failed.');
      }
    }
  }

  async function run(): Promise<void> {
    while (!stopping.signal.aborted) {
      await doChores();
      await wait(await publishBatch());
    }
  }
  /** A partner with a slow server must not stop the other tasks. Thus, this loop is separate. */
  async function sendWebhooks(): Promise<void> {
    while (!stopping.signal.aborted) {
      let sent = 0;
      try {
        sent = await partners.sendDue(db, options.webhooks, WEBHOOK_BATCH);
      } catch (error) {
        log.error({ error: safeError(error) }, 'The worker cannot send the webhooks.');
      }
      if (sent < WEBHOOK_BATCH) await wait(pollMilliseconds);
    }
  }
  /** A seller agent with a slow server must not stop the webhooks. */
  async function sendAgentTasks(): Promise<void> {
    const onTaskError = (error: unknown) =>
      log.error({ error: safeError(error) }, 'An agent task failed. The worker tries again.');
    while (!stopping.signal.aborted) {
      let sent = 0;
      try {
        sent = await agents.sendTasks(db, options.webhooks, onTaskError, WEBHOOK_BATCH);
      } catch (error) {
        log.error({ error: safeError(error) }, 'The worker cannot send the agent tasks.');
      }
      if (sent < WEBHOOK_BATCH) await wait(pollMilliseconds);
    }
  }
  const running = Promise.all([run(), sendWebhooks(), sendAgentTasks()]);
  // An index that was away for some time gets the needs that it does not have.
  const filling = searchIndex
    ? search.rebuild(db, searchIndex).then(
        (needs) => log.info({ needs }, 'The search index is full.'),
        (error) => log.error({ error: safeError(error) }, 'The search index did not answer.'),
      )
    : undefined;
  const refreshing = market
    ? agents.refreshMarket(db, market, stopping.signal).then(
        (items) => log.info({ items }, 'The market has the offers and the orders.'),
        (error) => log.error({ error: safeError(error) }, 'The market did not answer.'),
      )
    : undefined;

  const health = new Hono();
  health.get('/health/live', (c) => c.json({ status: 'ok' }));
  health.get('/health/ready', (c) =>
    isHealthy ? c.json({ status: 'ok' }) : c.json({ status: 'unavailable' }, 503),
  );

  async function shutDown(): Promise<void> {
    stopping.abort();
    await running;
    await filling;
    await refreshing;
    await boss.stop({ graceful: false });
    await closeDb(db);
  }
  let stopped: Promise<void> | undefined;

  return {
    health,
    stop() {
      stopped ??= shutDown();
      return stopped;
    },
  };
}
