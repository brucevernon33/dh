/** Makes an empty database, then starts the real API and the production build of the web. */
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, prepareTemplate } from '../../../packages/db/src/testing.ts';
import { API_PORT, APP_URL, CONTACT_DATA_KEY, DATABASE_SUFFIX, WEB_PORT } from './settings.ts';

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
if (!existsSync(path('../.next/BUILD_ID'))) {
  throw new Error('There is no web build. Run `pnpm test:e2e` in the root folder.');
}

await prepareTemplate();
const database = await createTestDatabase(DATABASE_SUFFIX);
const children: ChildProcess[] = [];

function start(command: string, args: string[], cwd: string, env: Record<string, string>) {
  const child = spawn(command, args, { cwd, stdio: 'inherit', env: { ...process.env, ...env } });
  child.on('exit', (code) => void stop(code ?? 1));
  children.push(child);
}

let isStopping = false;
async function stop(code: number): Promise<void> {
  if (isStopping) return;
  isStopping = true;
  const ends = children
    .filter((child) => child.exitCode === null && child.signalCode === null)
    .map((child) => new Promise((resolve) => child.once('exit', resolve)));
  for (const child of children) child.kill('SIGTERM');
  await Promise.all(ends);
  await database.drop();
  process.exit(code);
}
process.on('SIGTERM', () => void stop(0));
process.on('SIGINT', () => void stop(0));

start(
  process.execPath,
  ['--import', 'tsx', '--conditions=dh-source', 'src/main.ts'],
  path('../../api'),
  {
    NODE_ENV: 'development',
    LOG_LEVEL: 'error',
    APP_URL,
    API_PORT: String(API_PORT),
    DATABASE_URL: database.appUrl,
    BETTER_AUTH_SECRET: 'local-only-secret-for-browser-tests-0123456789',
    CONTACT_DATA_KEY,
    AUTH_RATE_LIMIT: 'off',
    TRUSTED_PROXIES: '127.0.0.1/32,::1/128',
    SMTP_URL: process.env.SMTP_URL ?? 'smtp://localhost:1025',
    MAIL_FROM: 'DH <no-reply@dh.localhost>',
    SMS_ADAPTER: 'console',
  },
);
start(path('../node_modules/.bin/next'), ['start', '--port', String(WEB_PORT)], path('..'), {
  NODE_ENV: 'production',
  API_URL: `http://localhost:${API_PORT}`,
});
