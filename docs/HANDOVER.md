# Handover

Last update: 2026-12-26

## Status

Step 1 (Foundation) and task 10 (encryption of contact data) are complete and in pull request 1.
Step 2 (Referral core) is complete on the branch `step-2-referral-core`. Its design is `docs/architecture/step-2-referral-core.md`.
Step 3 (Money) is in progress on the branch `step-3-money`. Its design is `docs/architecture/step-3-money.md`.
The money tables and their security (3.1) are complete. The core (3.2) is next. Until then, the core tests that need a plan fail.
Steps 4 to 8 are not started. The branches wait for a merge by the user.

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
2. Subtasks 3.2 to 3.6 with the test payment provider. Task 13 (Stripe and Razorpay) needs accounts and test keys from the user.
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

- Saved: 2026-12-26T05:32Z, event PreCompact (auto)
- Continue the session: `claude --resume a1a5787a-d21b-4f66-9dbb-97bfc167a1a3`
- Tasks: 3 of 13 done. In progress:
  - 3 Step 3: Money
  - 3.1 Design and database tables for money (in-progress)
  - 3.2 Money in the core: prices, plans, payments, rewards, payouts (pending)
  - 3.3 Worker: settlement, refunds, payouts and reminders (pending)
  - 3.4 HTTP API and typed client for money (pending)
  - 3.5 Web pages for money (pending)
  - 3.6 Final checks and review of step 3 (pending)
- Code graph: updated
- claude-mem: the worker operates
- Files that changed after the last handover text: 0
<!-- auto:end -->
