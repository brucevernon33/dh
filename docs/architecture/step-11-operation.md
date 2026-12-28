# Cache, high load and measures

Rules 20.9, 20.10, 20.18, 20.19 and 20.20. The code is in `apps/api/src/load.ts`.

## Cache

- The API keeps the public lists of countries, places and prices in its memory for `CACHE_SECONDS`.
- These lists have no text of a user. Thus, a removed consent or a deleted item is never in the cache.
- An administrator change empties the cache of that API process. A different process can show the old list until the time ends.
- A payment always reads its price from the database.

## High load

- `MAX_ACTIVE_REQUESTS` is the number of requests that one API process does at one time.
- At this number, the API refuses less important reads, for example lists and searches. The answer is 503 with `Retry-After`.
- At two times this number, it refuses most other requests also.
- It does not refuse sign-in, consent, payment messages and health checks.

## Measures

- `/api/metrics` gives the measures in the Prometheus format. It needs `METRICS_TOKEN` as a bearer token.
- It shows the time and the state of the requests, the active and refused requests, and each queue with its oldest item.
- The labels have the path of the route only. They have no id, token or email address.
- Each process has its own request numbers. They start again at 0 after a restart.

## Load test

- `pnpm --filter @dh/api test:load` measures the built API with a temporary database.
- A test on this computer is not sufficient for a public release. Do it again on the true server, with two times the expected load.
