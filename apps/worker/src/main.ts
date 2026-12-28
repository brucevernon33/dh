import { envText, isMarketSafe, isPublic, isSearchSafe, loadEnv } from '@dh/config';
import { money, search } from '@dh/core';
import { createSmtpMailer } from '@dh/core/mail';
import { closeDb, createDb, loadContactDataKey } from '@dh/db';
import { serve } from '@hono/node-server';
import { pino } from 'pino';
import { z } from 'zod';
import { startWorker } from './worker.ts';

const env = loadEnv(
  z
    .object({
      NODE_ENV: envText.nodeEnv(),
      LOG_LEVEL: envText.logLevel(),
      DATABASE_URL: envText.postgresUrl(),
      WORKER_HEALTH_PORT: envText.port(4001),
      APP_NAME: z.string().min(1).max(50).default('Throughline'),
      APP_URL: envText.webOrigin(),
      CONTACT_DATA_KEY: envText.key256(),
      SMTP_URL: z.url({ protocol: /^smtps?$/ }),
      MAIL_FROM: z.string().min(3),
      ...envText.searchIndex(),
      ...envText.market(),
      PAYMENT_PROVIDER: z.enum(['none', 'test']).default('none'),
    })
    .refine((env) => env.PAYMENT_PROVIDER !== 'test' || !isPublic(env), {
      path: ['PAYMENT_PROVIDER'],
      message: 'production must not use the test provider',
    })
    .refine(isSearchSafe, { path: ['SEARCH_KEY'], message: 'production needs its own key' })
    .refine(isMarketSafe, {
      path: ['MARKET_SECRET'],
      message: 'a market needs a secret, and production needs its own',
    }),
);
const log = pino({ level: env.LOG_LEVEL, base: { service: 'worker' } });
const keyDb = createDb(env.DATABASE_URL, { max: 1, applicationName: 'dh-worker' });
await loadContactDataKey(keyDb, env.CONTACT_DATA_KEY).finally(() => closeDb(keyDb));
const mailer = createSmtpMailer(env.SMTP_URL, env.MAIL_FROM);
const worker = await startWorker({
  databaseUrl: env.DATABASE_URL,
  log,
  provider:
    env.PAYMENT_PROVIDER === 'test'
      ? money.createTestProvider(env.APP_URL)
      : money.createNoProvider(),
  searchIndex: env.SEARCH_URL
    ? search.createMeilisearch({ url: env.SEARCH_URL, key: env.SEARCH_KEY ?? '' })
    : null,
  market:
    env.MARKET_URL && env.MARKET_SECRET ? { url: env.MARKET_URL, secret: env.MARKET_SECRET } : null,
  webhooks: { allowLocal: !isPublic(env) },
  notifications: { appName: env.APP_NAME, baseUrl: env.APP_URL, mailer },
});
const server = serve({ fetch: worker.health.fetch, port: env.WORKER_HEALTH_PORT }, ({ port }) =>
  log.info({ port }, 'The worker is ready.'),
);

let isStopping = false;
async function stop(): Promise<void> {
  if (isStopping) return;
  isStopping = true;
  setTimeout(() => process.exit(1), 10_000).unref();
  server.close();
  await worker.stop();
  mailer.close();
}
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
