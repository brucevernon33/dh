# Handover

Last update: 2026-12-28

## Status

Steps 1 to 6 are merged into `main`. Step 7 (Agents and promotions) is complete on `step-7-agents-promotions`, with a pull request.
Step 8 (Production) is in progress on `step-8-production`.

- `packages/*`: configuration, database, core rules and design system.
- `apps/api` (port 4000), `apps/web` (port 3000), `apps/worker` (health port 4001), `apps/market` (Mercur, port 4002, optional).
- `pnpm check`, `pnpm test:integration` and `pnpm test:e2e` are the checks. The last two need `docker compose up -d --wait`.

## Start the application

1. `docker compose up -d --wait`, `pnpm db:migrate`, `pnpm db:seed`, `pnpm dev`.
2. Open `http://localhost:3000`. Emails are at `http://localhost:8025`.
3. Sign up, then run `pnpm admin:bootstrap --email <email>` for the first superadmin.

## Last run

- Step 7, promotions: complete (auctions, purchase, payment, refund, lists and `/admin/promotions`).
- Step 7, agents: tables, spending rules, orders, money, the A2A endpoint `/api/a2a` and the sender of tasks are complete, with tests.
- `docs/architecture/step-7-agents-promotions.md` is the design of step 7.
- The owner pages (`/agents`), the administrator page (`/admin/agents`) and the API routes of agents are complete, with a browser test.
- 7.8 is complete: `apps/market` keeps copies of the offers and orders in Mercur. The integration suites passed (694 tests).
- `docs/AGENT-GUIDE.md` is the guide for agent owners.
- 7.10 is complete: all browser tests passed, and the tests found each protection that was removed.
- Search uses the database if `SEARCH_URL` is empty. The Meilisearch tests need `TEST_MEILI_URL=http://127.0.0.1:7700`.
- The assistant is off until the environment has an `AI_*_KEY` and a global superadmin selects a provider and a model.

## Next steps

1. Merge the pull request of step 7. The user did not approve this merge yet.
2. Step 8: the CI job `production` tests the images, the start and the backup. Then do the load test and the security test.
3. Task 13 (Stripe and Razorpay) needs accounts and test keys from the user.
4. Task 11: envelope encryption and key change for `CONTACT_DATA_KEY`. Do this before production.

## Known problems

- A requester can reject a referral before the payment. If a dispute then supports the referrer, there is no money to pay the reward.
- The erasure of a user waits for open rewards, payouts and referrals. A deleted person cannot ask for a payout. Thus, a deletion request is not possible before that.
- This Codespace stops after 30 minutes without activity (`gh api /user/codespaces/$CODESPACE_NAME`). A new default in the GitHub settings applies only to a new Codespace. Work of Claude in the background does not keep it on.
- If Docker reports `container with given ID already exists` or `RWLayer ... is unexpectedly nil`, run `docker compose --profile search up -d --wait --force-recreate`. The data stays in its volume.
- If a Docker layer is `not found` after a restart, run `docker pull postgis/postgis:18-3.6`. Then run `DOCKER_BUILDKIT=0 docker build --no-cache -t dh-postgres:18-3.6 -f docker/postgres/Dockerfile .` and the command above.
- Next.js keeps an `X-Forwarded-For` value from a visitor. The host must replace this header (task 9). Vercel does this.
- No SMS provider is set. Production refuses the console adapter, so phone checks do not operate there.
- The MCP servers `task-master-ai` and `code-review-graph` had a connection timeout. Their CLIs operate correctly.
- `.mcp.json` and the graph hooks contain paths for this computer. On a new computer, run `code-review-graph install --platform claude-code --no-instructions`.
- `NETWORK_CHECK` has only `none` and `test`. A true VPN service needs an account and a key from the user.
- A memory guard outside the container stops browser tabs (SIGTERM) below about 850 MB. Run `pnpm --filter @dh/web test:e2e --workers=1` here, and do no other work at the same time. CI runs all browser tests.
- Remove protections for a test only in a copy. Do not link its `node_modules` to the project. `pnpm exec` installs packages and changes the project through the link. Run `node_modules/.bin/vitest` of the root folder directly. Change `PREFIX` in `testing.ts`, so that the copy has its own databases.
- To use Mercur locally with an old database volume, make its role first: `docker compose exec -T -e DB_MARKET_PASSWORD=dh_market_local postgres bash < docker/postgres/init/30-market.sh`. Then run `pnpm market:migrate` and `pnpm market:start`, and set `MARKET_URL`.
- Mercur does not name all its packages. `packageExtensions` in `pnpm-workspace.yaml` adds them. Medusa must stay below 2.24.
- `a.sh` deletes parts of the installed tools.

<!-- auto:start -->
## Automatic state

A hook writes this part. Do not change it. The text above is by Claude and can be older.

- Saved: 2026-12-28T02:10Z, event PreCompact (auto)
- Continue the session: `claude --resume 04fc59dc-8952-48b7-943b-395975421d45`
- Tasks: 7 of 13 done. In progress:
  - 7 Step 7: Agents and promotions
  - 7.10 Final checks of step 7 (in-progress)
- Code graph: updated
- claude-mem: the worker operates
- Files that changed after the last handover text: 0
<!-- auto:end -->
