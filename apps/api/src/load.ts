import { createHash, timingSafeEqual } from 'node:crypto';
import type { outbox } from '@dh/core';
import type { Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import { routePath } from 'hono/route';
import { type AppEnv, fail } from './http.ts';

/*
 * The cache, the protection and the measures of the API (rules 20.9, 20.10, 20.18 and 20.19).
 * See docs/architecture/step-11-operation.md.
 */

/**
 * Only these answers go into the cache. They have no text of a user and no personal data. Thus, a
 * removed consent or a deleted item is never in the cache (rule 20.10).
 */
const CACHED = new Set(['/api/v1/countries', '/api/v1/places', '/api/v1/prices']);
const MAX_ENTRIES = 300;

export function createPublicCache(seconds: number) {
  const entries = new Map<string, { body: string; until: number }>();
  return createMiddleware<AppEnv>(async (c, next) => {
    const { method, path } = c.req;
    if (method !== 'GET') {
      await next();
      // An administrator can change a country or a price.
      if (path.startsWith('/api/v1/admin/')) entries.clear();
      return;
    }
    if (seconds <= 0 || !CACHED.has(path)) return next();
    const key = path + new URL(c.req.url).search;
    const found = entries.get(key);
    if (found && found.until > Date.now()) {
      c.header('x-cache', 'hit');
      return c.body(found.body, 200, { 'content-type': 'application/json' });
    }
    await next();
    if (c.res.status !== 200) return;
    entries.delete(key);
    // The first key is the oldest one.
    const oldest = entries.size >= MAX_ENTRIES ? entries.keys().next().value : undefined;
    if (oldest !== undefined) entries.delete(oldest);
    entries.set(key, { body: await c.res.clone().text(), until: Date.now() + seconds * 1000 });
  });
}

/** Payments, sign-in, consent and health checks always get an answer. */
const ALWAYS = /^\/api\/(health|auth|metrics|v1\/(webhooks|consent|opportunity-consent))(\/|$)/;
/** A person can read these pages again some seconds later. */
const LESS_IMPORTANT =
  /^\/api\/(mcp|agent|partner|openapi\.json|v1\/(needs|opportunities|profiles|promotions|agent-offers|trades|assistant|images))(\/|$)/;
const BUCKETS = [0.05, 0.1, 0.2, 0.5, 1, 2.5, 5, 10];

type Series = { count: number; sum: number; buckets: number[] };

export function createMeter(maxActive: number) {
  let active = 0;
  let refused = 0;
  const series = new Map<string, Series>();

  function save(c: Context<AppEnv>, seconds: number) {
    // The path of the route has no id, no token and no email address.
    const route = c.res.status === 404 ? 'unknown' : routePath(c, -1).replace(/["\\\n]/g, '');
    const labels = `method="${c.req.method}",route="${route}",status="${c.res.status}"`;
    const one = series.get(labels) ?? { count: 0, sum: 0, buckets: BUCKETS.map(() => 0) };
    series.set(labels, one);
    one.count += 1;
    one.sum += seconds;
    BUCKETS.forEach((limit, index) => {
      if (seconds <= limit) one.buckets[index] = (one.buckets[index] ?? 0) + 1;
    });
  }

  /** Refuses less important requests at the limit, and most requests at two times the limit. */
  const protect = createMiddleware<AppEnv>(async (c, next) => {
    const { method, path } = c.req;
    const limit = ALWAYS.test(path)
      ? Number.POSITIVE_INFINITY
      : method === 'GET' && LESS_IMPORTANT.test(path)
        ? maxActive
        : maxActive * 2;
    if (active >= limit) {
      refused += 1;
      c.header('retry-after', '3');
      return fail(c, 'OVERLOADED', 'Too many persons use the platform now. Try again soon.');
    }
    const start = performance.now();
    active += 1;
    try {
      await next();
    } finally {
      active -= 1;
    }
    save(c, (performance.now() - start) / 1000);
  });

  /** The text format of Prometheus. */
  function write(queues: Awaited<ReturnType<typeof outbox.readQueues>>): string {
    const lines = [
      '# TYPE dh_active_requests gauge',
      `dh_active_requests ${active}`,
      '# TYPE dh_refused_requests_total counter',
      `dh_refused_requests_total ${refused}`,
      '# TYPE dh_queue_length gauge',
      ...queues.map(({ queue, length }) => `dh_queue_length{queue="${queue}"} ${length}`),
      '# TYPE dh_queue_age_seconds gauge',
      ...queues.map(({ queue, age }) => `dh_queue_age_seconds{queue="${queue}"} ${age}`),
      '# TYPE dh_request_seconds histogram',
    ];
    for (const [labels, { count, sum, buckets }] of series) {
      BUCKETS.forEach((limit, index) => {
        lines.push(`dh_request_seconds_bucket{${labels},le="${limit}"} ${buckets[index]}`);
      });
      lines.push(
        `dh_request_seconds_bucket{${labels},le="+Inf"} ${count}`,
        `dh_request_seconds_sum{${labels}} ${sum.toFixed(4)}`,
        `dh_request_seconds_count{${labels}} ${count}`,
      );
    }
    return `${lines.join('\n')}\n`;
  }
  return { protect, write };
}

const digest = (text: string) => createHash('sha256').update(text).digest();

/** Compares the token of the monitoring tool in constant time. */
export const hasToken = (header: string | undefined, token: string) =>
  timingSafeEqual(digest(header ?? ''), digest(`Bearer ${token}`));
