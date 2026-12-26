import { notifications, outbox, referrals, safeError } from '@dh/core';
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
  pollMilliseconds?: number;
};
export type Worker = { health: Hono; stop(): Promise<void> };

const BATCH = 100;
const LONGEST_WAIT = 30_000;
const EXPIRY_INTERVAL = 60_000;

/**
 * Moves the outbox events to the queue, sends the messages of the events and closes old referrals,
 * until `stop` is called.
 */
export async function startWorker(options: WorkerOptions): Promise<Worker> {
  const { databaseUrl, log, pollMilliseconds = 1000 } = options;
  const onError = (error: Error) => log.error({ error: safeError(error) }, 'A connection failed.');
  const db = createDb(databaseUrl, { max: 2, applicationName: 'dh-worker', onError });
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
  await boss.work<outbox.OutboxEvent>(DOMAIN_EVENTS_QUEUE, async (jobs) => {
    for (const { data: event } of jobs) {
      try {
        await notifications.deliver(db, event, options.notifications);
      } catch (error) {
        log.error(
          { eventId: event.id, topic: event.topic, error: safeError(error) },
          'A message did not go out. The queue tries again.',
        );
        throw error;
      }
    }
  });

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

  let nextExpiry = 0;
  async function expireReferrals(): Promise<void> {
    if (Date.now() < nextExpiry) return;
    nextExpiry = Date.now() + EXPIRY_INTERVAL;
    try {
      const expired = await referrals.expireOverdue(db);
      if (expired > 0) log.info({ expired }, 'Old referrals are closed.');
    } catch (error) {
      log.error({ error: safeError(error) }, 'The worker cannot close old referrals.');
    }
  }

  async function run(): Promise<void> {
    while (!stopping.signal.aborted) {
      await expireReferrals();
      await wait(await publishBatch());
    }
  }
  const running = run();

  const health = new Hono();
  health.get('/health/live', (c) => c.json({ status: 'ok' }));
  health.get('/health/ready', (c) =>
    isHealthy ? c.json({ status: 'ok' }) : c.json({ status: 'unavailable' }, 503),
  );

  async function shutDown(): Promise<void> {
    stopping.abort();
    await running;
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
