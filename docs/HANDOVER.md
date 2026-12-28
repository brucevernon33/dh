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

- Step 8 code is complete on `step-8-production`, but it is not committed: contact data keys, organisation members and invitations, and organisation checks.
- Task 9: the real Caddyfile replaced a false `X-Forwarded-For` header in a local test. `docker/test-production.sh` also tests this.
- Passed: lint, types, 233 unit tests and 722 integration tests (with Meilisearch). All 24 browser tests passed.
- The changed `docker/test-production.sh` did not run yet. This computer has only 2 GB of free disk. The CI job `production` runs it after a push.
- `docs/AGENT-GUIDE.md` is the guide for agent owners. `docs/architecture/step-7-agents-promotions.md` is the design of step 7.
- Search uses the database if `SEARCH_URL` is empty. The Meilisearch tests need `TEST_MEILI_URL=http://127.0.0.1:7700`.
- The assistant is off until the environment has an `AI_*_KEY` and a global superadmin selects a provider and a model.

## Next steps

1. Commit and push `step-8-production` when the user asks. Do not add `a.py` and `a.sh`. Then examine the CI job `production`. If it passes, set 8.1 and 8 to `done`.
2. Merge the pull requests of steps 7 and 8. The user did not approve these merges yet.
3. Task 13 (Stripe and Razorpay) needs accounts and test keys from the user.
4. Task 14 (budget for each buyer) needs a decision of the user: what a buyer pays for, and if the budget is monthly or total.

## Known problems

- A requester can reject a referral before the payment. If a dispute then supports the referrer, there is no money to pay the reward.
- The erasure of a user waits for open rewards, payouts and referrals. A deleted person cannot ask for a payout. Thus, a deletion request is not possible before that.
- This Codespace stops after 30 minutes without activity (`gh api /user/codespaces/$CODESPACE_NAME`). A new default in the GitHub settings applies only to a new Codespace. Work of Claude in the background does not keep it on.
- If Docker reports `container with given ID already exists` or `RWLayer ... is unexpectedly nil`, run `docker compose --profile search up -d --wait --force-recreate`. The data stays in its volume.
- If a Docker layer is `not found` after a restart, run `docker pull postgis/postgis:18-3.6`. Then run `DOCKER_BUILDKIT=0 docker build --no-cache -t dh-postgres:18-3.6 -f docker/postgres/Dockerfile .` and the command above.
- Next.js keeps an `X-Forwarded-For` value from a visitor. Caddy replaces this header. A different host must do this too.
- No SMS provider is set. Production refuses the console adapter, so phone checks do not operate there.
- The MCP servers `task-master-ai` and `code-review-graph` had a connection timeout. Their CLIs operate correctly.
- `.mcp.json` and the graph hooks contain paths for this computer. On a new computer, run `code-review-graph install --platform claude-code --no-instructions`.
- `NETWORK_CHECK` has only `none` and `test`. A true VPN service needs an account and a key from the user.
- A memory guard outside the container stops browser tabs (SIGTERM) below about 850 MB. On 2026-12-28 the full run with two workers passed in 11 minutes (lowest free memory: 1155 MB). Do no other large work at the same time. Use `--workers=1` if a tab stops. CI runs all browser tests.
- Remove protections for a test only in a copy. Do not link its `node_modules` to the project. `pnpm exec` installs packages and changes the project through the link. Run `node_modules/.bin/vitest` of the root folder directly. Change `PREFIX` in `testing.ts`, so that the copy has its own databases.
- To use Mercur locally with an old database volume, make its role first: `docker compose exec -T -e DB_MARKET_PASSWORD=dh_market_local postgres bash < docker/postgres/init/30-market.sh`. Then run `pnpm market:migrate` and `pnpm market:start`, and set `MARKET_URL`.
- Mercur does not name all its packages. `packageExtensions` in `pnpm-workspace.yaml` adds them. Medusa must stay below 2.24.
- `a.sh` deletes parts of the installed tools.

<!-- auto:start -->
## Automatic state

A hook writes this part. Do not change it. The text above is by Claude and can be older.

- Saved: 2026-12-28T06:13Z, event Stop
- Continue the session: `claude --resume 77e716be-9671-4e24-8aa2-8b9029b8dbc0`
- Tasks: 12 of 15 done. In progress:
  - 8 Step 8: Production
  - 8.1 Deployment files and guide (in-progress)
- Code graph: updated
- claude-mem: the worker operates
- Files that changed after the last handover text: 0
<!-- auto:end -->
