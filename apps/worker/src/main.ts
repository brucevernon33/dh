import { envText, loadEnv } from '@dh/config';
import { serve } from '@hono/node-server';
import { pino } from 'pino';
import { z } from 'zod';
import { startWorker } from './worker.ts';

const env = loadEnv(
  z.object({
    LOG_LEVEL: envText.logLevel(),
    DATABASE_URL: envText.postgresUrl(),
    WORKER_HEALTH_PORT: envText.port(4001),
  }),
);
const log = pino({ level: env.LOG_LEVEL, base: { service: 'worker' } });
const worker = await startWorker({ databaseUrl: env.DATABASE_URL, log });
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
}
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
