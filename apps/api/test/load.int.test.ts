import { createTestDatabase, type TestDatabase } from '@dh/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApi } from './helpers.ts';

let database: TestDatabase;
beforeAll(async () => {
  database = await createTestDatabase('api');
});
afterAll(() => database.drop());

describe('the cache of public lists (rule 20.9)', () => {
  it('keeps an answer, and an administrator change empties it', async () => {
    const api = startApi(database, { cacheSeconds: 30 });
    const state = async (path: string) => {
      const response = await api.send(path);
      return [response.status, response.headers.get('x-cache'), await response.text()];
    };
    const first = await state('/api/v1/countries');
    expect(first.slice(0, 2)).toEqual([200, null]);
    expect(await state('/api/v1/countries')).toEqual([200, 'hit', first[2]]);
    expect((await state('/api/v1/places?country=IN'))[1]).toBe(null);
    expect((await state('/api/v1/places?country=US'))[1]).toBe(null);
    await api.send('/api/v1/admin/prices', {
      method: 'POST',
      headers: { origin: 'http://localhost:3000' },
    });
    expect((await state('/api/v1/countries'))[1]).toBe(null);
  });

  it('never keeps an answer with the data of users', async () => {
    const api = startApi(database, { cacheSeconds: 30 });
    const { browser } = await api.member();
    for (const path of ['/api/v1/needs', '/api/v1/opportunities', '/api/v1/me']) {
      for (let time = 0; time < 2; time += 1) {
        const response = await api.send(path, { headers: browser.headers() });
        expect([path, response.status, response.headers.get('x-cache')]).toEqual([path, 200, null]);
      }
    }
  });
});

describe('the protection against high load (rule 20.18)', () => {
  it('refuses less important requests first', async () => {
    const api = startApi(database, { maxActiveRequests: 2 });
    const { browser } = await api.member();
    const get = (path: string) => api.send(path, { headers: browser.headers() });
    const many = await Promise.all(Array.from({ length: 12 }, () => get('/api/v1/needs')));
    const refused = many.filter(({ status }) => status === 503);
    expect(many.filter(({ status }) => status === 200)).toHaveLength(2);
    expect(refused).toHaveLength(10);
    expect(refused[0]?.headers.get('retry-after')).toBe('3');
    expect(await refused[0]?.json()).toMatchObject({ error: { code: 'OVERLOADED' } });

    // Two reads are active. The account of the person still answers, and health always answers.
    const [, , account, ...health] = await Promise.all([
      get('/api/v1/needs'),
      get('/api/v1/needs'),
      get('/api/v1/me'),
      ...Array.from({ length: 6 }, () => get('/api/health/ready')),
    ]);
    expect(account?.status).toBe(200);
    expect(health.every(({ status }) => status === 200)).toBe(true);
    expect((await get('/api/v1/needs')).status).toBe(200);
  });
});

describe('the measures (rule 20.19)', () => {
  const metricsToken = 'a-test-token-with-more-than-32-characters';

  it('need the token, and show no id', async () => {
    const api = startApi(database, { metricsToken });
    const { browser, id } = await api.member();
    const unknown = '00000000-0000-7000-8000-000000000000';
    await api.send(`/api/v1/profiles/person/${id}`, { headers: browser.headers() });
    await api.send(`/api/v1/needs/${unknown}`, { headers: browser.headers() });
    const read = (authorization?: string) =>
      api.send('/api/metrics', authorization ? { headers: { authorization } } : {});
    expect((await read()).status).toBe(404);
    expect((await read('Bearer wrong')).status).toBe(404);
    const response = await read(`Bearer ${metricsToken}`);
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).toContain('dh_queue_length{queue="events"}');
    expect(text).toContain('dh_queue_length{queue="webhooks"} 0');
    expect(text).toContain('route="/api/v1/me"');
    expect(text).toContain('dh_active_requests 1');
    expect(text).not.toContain(id);
    expect(text).not.toContain(unknown);
  });

  it('are off without a token', async () => {
    const api = startApi(database);
    const response = await api.send('/api/metrics', { headers: { authorization: 'Bearer ' } });
    expect(response.status).toBe(404);
  });
});
