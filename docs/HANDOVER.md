# Handover

Last update: 2026-12-26

## Status

Step 1 (Foundation) and task 10 (encryption of contact data) are complete and in pull request 1.
Step 2 (Referral core) is complete on the branch `step-2-referral-core`. Its design is `docs/architecture/step-2-referral-core.md`.
Steps 3 to 8 are not started. The branches wait for a merge by the user.

- `packages/*`: configuration, database, core rules and design system.
- `apps/api` (port 4000), `apps/web` (port 3000), `apps/worker` (health port 4001).
- `pnpm check`, `pnpm test:integration` and `pnpm test:e2e` are the checks. The last two need `docker compose up -d --wait`.

## Start the application

1. `docker compose up -d --wait`, `pnpm db:migrate`, `pnpm db:seed`, `pnpm dev`.
2. Open `http://localhost:3000`. Emails are at `http://localhost:8025`.
3. Sign up, then run `pnpm admin:bootstrap --email <email>` for the first superadmin.

## Last run

- The core has the modules `needs`, `referrals`, `notifications` and `admin/disputes`.
- The API has the endpoints of step 2 in `apps/api/src/referral-routes.ts`, and the typed client has their functions.
- The worker sends the emails of the outbox events and closes old referrals. It now needs `CONTACT_DATA_KEY`, `SMTP_URL`, `MAIL_FROM` and `APP_URL`.
- The web has the pages `/needs`, `/referrals`, `/r/[code]`, `/consent/[token]` and `/admin/disputes`. The home page shows real data.
- The browser test server also starts the worker. The old `e2e/stub-api.ts` is removed, because the real API replaces it.
- The review added a limit of 20 sent referrals in 24 hours. A referral that the person refused gives no protection now.
- All unit, integration and browser tests passed. A test failed when each of eight database and code protections was removed.

## Next steps

1. Examine the CI result of the step 2 pull request. Merge pull request 1 first, then the step 2 pull request.
2. Task 3: money. Write its design in `docs/architecture/` first.
3. Task 11: envelope encryption and key change for `CONTACT_DATA_KEY`. Do this before production.

## Known problems

- If Docker reports `container with given ID already exists`, run `docker compose up -d --wait --force-recreate`. The data stays in its volume.
- Next.js keeps an `X-Forwarded-For` value from a visitor. The host must replace this header (task 9). Vercel does this.
- No SMS provider is set. Production refuses the console adapter, so phone checks do not operate there.
- Integration and browser tests share one PostgreSQL template. Do not run them at the same time.
- The `task-master-ai` MCP server had a connection timeout. The `task-master` CLI operates correctly.
- `.mcp.json` and the graph hooks contain paths for this computer. On a new computer, run `code-review-graph install --platform claude-code --no-instructions`.
- `a.sh` deletes parts of the installed tools.

<!-- auto:start -->
## Automatic state

A hook writes this part. Do not change it. The text above is by Claude and can be older.

- Saved: 2026-12-26T05:05Z, event SessionEnd (other)
- Continue the session: `claude --resume d29e5635-6561-425d-b063-ea0514907e5a`
- Tasks: 2 of 12 done. In progress:
  - 2 Step 2: Referral core
  - 2.2 Needs in the core (in-progress)
  - 2.3 Referrals, links and consent in the core (pending)
  - 2.4 Disputes in the core (pending)
  - 2.5 Worker consumer and messages (pending)
  - 2.6 HTTP API and typed client for step 2 (pending)
  - 2.7 Web pages for step 2 (pending)
  - 2.8 Final checks and review of step 2 (pending)
- Code graph: updated
- claude-mem: the worker operates
- Files that changed after the last handover text: 48
  - `apps/api/package.json`
  - `apps/api/src/app.ts`
  - `apps/api/src/client/index.ts`
  - `apps/api/src/main.ts`
  - `apps/api/src/messages.ts`
  - `apps/api/src/referral-routes.ts`
  - `apps/api/src/route-helpers.ts`
  - `apps/api/src/routes.ts`
  - `apps/api/src/schemas.ts`
  - `apps/api/test/app.int.test.ts`
  - `apps/api/test/helpers.ts`
  - `apps/api/test/referrals.int.test.ts`
  - and 36 more
<!-- auto:end -->
