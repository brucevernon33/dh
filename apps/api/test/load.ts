/*
 * Load test: `pnpm --filter @dh/api test:load`. Build the API first.
 * It starts the built API with a temporary database, and it deletes the database at the end.
 * With SEARCH_URL and SEARCH_KEY, Meilisearch does the search, as in production. It must be a
 * temporary server, because the test replaces its needs. Without them, the database does the
 * search. That is only the reserve if Meilisearch stops, so it has a higher limit.
 * The clients and the database use the same computer. Thus, the true rate of a server is higher.
 * Do not run it together with the integration tests of this package.
 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { parseArgs } from 'node:util';
import { search } from '@dh/core';
import { createTestDatabase, prepareTemplate } from '@dh/db/testing';
import { ORIGIN, startApi } from './helpers.ts';

const { values } = parseArgs({
  options: {
    needs: { type: 'string', default: '100000' },
    people: { type: 'string', default: '80' },
    clients: { type: 'string', default: '10' },
    seconds: { type: 'string', default: '10' },
  },
});
const [needs, people, clients, seconds] = [
  values.needs,
  values.people,
  values.clients,
  values.seconds,
].map(Number) as [number, number, number, number];
const PORT = 4090;
const SECRET = 'test-secret-that-is-sufficiently-long-0123456789';
const pick = <T>(list: T[]) => list[Math.floor(Math.random() * list.length)] as T;

await prepareTemplate();
const database = await createTestDatabase('load');
const server = { stop: async () => {} };
try {
  const api = startApi(database);
  const members: Awaited<ReturnType<typeof api.member>>[] = [];
  for (let i = 0; i < people; i += 1) members.push(await api.member());

  // The superuser goes around the triggers, because this step only prepares data.
  const client = await database.admin.connect();
  await client.query('set session_replication_role = replica');
  await client.query(
    `insert into needs (author_id, type, title, description, category, country_code, city, remote,
       reward_type, accepted_fee, currency, success_conditions, ends_at, status,
       payment_confirmed_at, published_at)
     select ($1::uuid[])[1 + i % $2], (enum_range(null::need_type))[1 + i % 5],
       (array['Accounting','Plumbing','Design','Translation','Security','Transport','Legal'])[1 + i % 7]
         || ' work for office ' || i,
       'We need a person with experience in ' || md5(i::text) || ' and good references.',
       'category ' || i % 40, case when i % 3 = 0 then 'US' else 'IN' end,
       (array['Mumbai','Delhi','Pune','Austin'])[1 + i % 4], i % 4 = 0, 'accepted', 1000,
       case when i % 3 = 0 then 'USD' else 'INR' end, 'The work is complete.',
       now() + interval '60 days', 'published', now(), now() - i * interval '1 minute'
     from generate_series(1, $3) i`,
    [members.map((member) => member.id), people, needs],
  );
  await client.query('analyze');
  const ids = (
    await client.query<{ id: string }>('select id from needs order by random() limit 1000')
  ).rows.map((row) => row.id);
  client.release();
  const index = process.env.SEARCH_URL
    ? { SEARCH_URL: process.env.SEARCH_URL, SEARCH_KEY: process.env.SEARCH_KEY ?? '' }
    : undefined;
  if (index) {
    await search.rebuild(
      database.app,
      search.createMeilisearch({ url: index.SEARCH_URL, key: index.SEARCH_KEY }),
    );
  }

  const child = spawn('node', ['dist/main.js'], {
    stdio: ['ignore', 'ignore', 'inherit'],
    env: {
      PATH: process.env.PATH,
      NODE_ENV: 'development',
      LOG_LEVEL: 'error',
      APP_URL: ORIGIN,
      API_PORT: String(PORT),
      DATABASE_URL: database.appUrl,
      BETTER_AUTH_SECRET: SECRET,
      CONTACT_DATA_KEY: Buffer.alloc(32, 'test-key').toString('base64'),
      SMTP_URL: 'smtp://127.0.0.1:1',
      MAIL_FROM: 'test@example.com',
      ...index,
    },
  });
  server.stop = async () => {
    if (child.exitCode === null && child.kill()) await once(child, 'exit');
  };
  const base = `http://127.0.0.1:${PORT}`;
  for (let i = 0; ; i += 1) {
    const isReady = await fetch(`${base}/api/health/ready`).then(
      (reply) => reply.ok,
      () => false,
    );
    if (isReady) break;
    if (i === 300) throw new Error('The API did not start.');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  const words = ['accounting', 'plumbing', 'design', 'translation', 'security', 'legal'];
  const scenarios: [name: string, limitMs: number, path: () => string][] = [
    ['Record of a need', 200, () => `/api/v1/needs/${pick(ids)}`],
    ['Newest needs', 500, () => `/api/v1/needs?country=${pick(['IN', 'US'])}`],
    // Rules 20.4 and 20.5 give the limits.
    ['Search for words', index ? 500 : 2000, () => `/api/v1/needs?words=${pick(words)}`],
  ];
  let next = 0;
  let isGood = true;
  // A new process is slow until the engine compiles the code. These requests have no result.
  const warmUpEnd = performance.now() + 3000;
  while (performance.now() < warmUpEnd) {
    for (const [, , path] of scenarios) {
      const headers = members[next++ % people]?.browser.headers() as Headers;
      await (await fetch(`${base}${path()}`, { headers })).arrayBuffer();
    }
  }
  for (const [name, limitMs, path] of scenarios) {
    const times: number[] = [];
    const states = new Map<number, number>();
    const start = performance.now();
    const end = start + seconds * 1000;
    await Promise.all(
      Array.from({ length: clients }, async () => {
        while (performance.now() < end) {
          next += 1;
          const headers = members[next % people]?.browser.headers() as Headers;
          const before = performance.now();
          const reply = await fetch(`${base}${path()}`, { headers });
          await reply.arrayBuffer();
          states.set(reply.status, (states.get(reply.status) ?? 0) + 1);
          if (reply.ok) times.push(performance.now() - before);
        }
      }),
    );
    const total = (performance.now() - start) / 1000;
    times.sort((a, b) => a - b);
    const at = (part: number) => Math.round(times[Math.floor(times.length * part)] ?? Number.NaN);
    const good = at(0.95) < limitMs && [...states.keys()].every((s) => s === 200 || s === 429);
    isGood &&= good;
    console.log(
      `${good ? 'PASS' : 'FAIL'}  ${name}: ${Math.round(times.length / total)} per second, ` +
        `median ${at(0.5)} ms, 95% ${at(0.95)} ms (limit ${limitMs} ms), ` +
        `states ${JSON.stringify(Object.fromEntries(states))}`,
    );
  }
  if (!isGood) process.exitCode = 1;
} finally {
  await server.stop();
  await database.drop();
}
