import { readPayments } from '@dh/config';
import {
  assistant,
  createIdentity,
  createNoNetworkCheck,
  createTestNetworkCheck,
  money,
  safeError,
  search,
} from '@dh/core';
import { createSmtpMailer } from '@dh/core/mail';
import { closeDb, createDb, loadContactDataKey } from '@dh/db';
import { serve } from '@hono/node-server';
import { pino } from 'pino';
import { createApp } from './app.ts';
import { loadApiEnv, readTwilio } from './env.ts';
import { consoleSms, createTwilioSms, noSms } from './messages.ts';

const env = loadApiEnv();
const twilio = readTwilio(env);
const log = pino({ level: env.LOG_LEVEL, base: { service: 'api' } });
const onError = (error: Error) =>
  log.error({ error: safeError(error) }, 'A database connection failed.');

const db = createDb(env.DATABASE_URL, { applicationName: 'dh-api', onError });
await loadContactDataKey(db, env.CONTACT_DATA_KEY);
const identityDb = createDb(env.DATABASE_URL, {
  applicationName: 'dh-api-identity',
  connectionContext: 'identity',
  onError,
});
const mailer = createSmtpMailer(env.SMTP_URL, env.MAIL_FROM);
const identity = createIdentity({
  db: identityDb,
  appName: env.APP_NAME,
  baseUrl: env.APP_URL,
  secret: env.BETTER_AUTH_SECRET,
  trustedOrigins: env.trustedOrigins,
  rateLimit: env.rateLimit,
  network: env.NETWORK_CHECK === 'test' ? createTestNetworkCheck() : createNoNetworkCheck(),
  mailer,
  sms: twilio ? createTwilioSms(twilio) : env.SMS_ADAPTER === 'console' ? consoleSms : noSms,
  log: (level, message, error) => log[level]({ error }, message),
});
const app = createApp({
  db,
  identity,
  mailer,
  provider: money.createProviders(readPayments(env), env.APP_URL),
  searchIndex: env.SEARCH_URL
    ? search.createMeilisearch({ url: env.SEARCH_URL, key: env.SEARCH_KEY ?? '' })
    : null,
  connector: assistant.createConnector({
    keys: {
      anthropic: env.AI_ANTHROPIC_KEY,
      openai: env.AI_OPENAI_KEY,
      groq: env.AI_GROQ_KEY,
      azure: env.AI_AZURE_KEY,
      bedrock: env.AI_BEDROCK_KEY,
      custom: env.AI_CUSTOM_KEY,
    },
    allowLocal: !env.isPublic,
  }),
  appName: env.APP_NAME,
  baseUrl: env.APP_URL,
  allowLocal: !env.isPublic,
  trustedOrigins: env.trustedOrigins,
  trustedProxies: env.TRUSTED_PROXIES,
  log,
  cacheSeconds: env.CACHE_SECONDS,
  maxActiveRequests: env.MAX_ACTIVE_REQUESTS,
  metricsToken: env.METRICS_TOKEN,
});

const server = serve({ fetch: app.fetch, port: env.API_PORT }, ({ port }) =>
  log.info({ port }, 'The API is ready.'),
);

let isStopping = false;
async function stop(): Promise<void> {
  if (isStopping) return;
  isStopping = true;
  // A request that does not end must not stop the shutdown.
  setTimeout(() => process.exit(1), 10_000).unref();
  await new Promise((resolve) => server.close(resolve));
  await identity.flush();
  mailer.close();
  await Promise.all([closeDb(db), closeDb(identityDb)]);
}
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
