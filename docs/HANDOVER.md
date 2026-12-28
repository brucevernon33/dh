# Handover

Last update: 2026-12-26

## Status

Steps 1 (Foundation), 2 (Referral core), 3 (Money) and 4 (Discovery) are complete. Each step has its own branch and pull request.
Step 5 (Admin and safety) is complete too: pull request 5, CI passed. Step 6 (Partners) is in progress on `step-6-partners`. Steps 7 and 8 are not started. The branches wait for a merge by the user.

- `packages/*`: configuration, database, core rules and design system.
- `apps/api` (port 4000), `apps/web` (port 3000), `apps/worker` (health port 4001).
- `pnpm check`, `pnpm test:integration` and `pnpm test:e2e` are the checks. The last two need `docker compose up -d --wait`.
- The designs are in `docs/architecture/`, one file for each step.

## Start the application

1. `docker compose up -d --wait`, `pnpm db:migrate`, `pnpm db:seed`, `pnpm dev`.
2. Open `http://localhost:3000`. Emails are at `http://localhost:8025`.
3. Sign up, then run `pnpm admin:bootstrap --email <email>` for the first superadmin.

## Last run

- `packages/core/src/moderation`, `privacy`, `identity/network.ts`, `admin/moderation.ts` and `admin/safety.ts` contain the rules of step 5.
- `apps/api/src/safety-routes.ts` has the routes. The web has `/moderation`, `/my-data` and six new admin pages.
- Integration tests: core 279, database 148, API 69, worker 9. All pass.
- I removed nine protections, one at a time, in a copy. Tests catch all nine. Two needed a new test: the lock of the sign-ups and the approval of an erasure.
- Search uses the database if `SEARCH_URL` is empty. The Meilisearch tests need `TEST_MEILI_URL=http://127.0.0.1:7700`.
- The assistant is off until the environment has an `AI_*_KEY` and a global superadmin selects a provider and a model.

## Next steps

1. Merge the pull requests in sequence, from step 1 to step 5.
2. Step 6 (Partners): design first, from `mvp.txt` section 10. Read the MCP specification 2026-07-28 before the design. Then steps 7 and 8.
3. Task 13 (Stripe and Razorpay) needs accounts and test keys from the user.
4. Task 11: envelope encryption and key change for `CONTACT_DATA_KEY`. Do this before production.

## Known problems

- A requester can reject a referral before the payment. If a dispute then supports the referrer, there is no money to pay the reward.
- The erasure of a user waits for open rewards, payouts and referrals. A deleted person cannot ask for a payout. Thus, a deletion request is not possible before that.
- If Docker reports `container with given ID already exists`, run `docker compose up -d --wait --force-recreate`. The data stays in its volume.
- Next.js keeps an `X-Forwarded-For` value from a visitor. The host must replace this header (task 9). Vercel does this.
- No SMS provider is set. Production refuses the console adapter, so phone checks do not operate there.
- Each package has its own test databases. The suites of different packages can run together, but this computer has only two processors.
- The MCP servers `task-master-ai` and `code-review-graph` had a connection timeout. Their CLIs operate correctly.
- `.mcp.json` and the graph hooks contain paths for this computer. On a new computer, run `code-review-graph install --platform claude-code --no-instructions`.
- `NETWORK_CHECK` has only `none` and `test`. A true VPN service needs an account and a key from the user.
- A memory guard outside the container stops browser tabs (SIGTERM) below about 850 MB. Run `playwright test --workers=1` here, and do no other work at the same time. CI runs all browser tests.
- In a copy, do not link `node_modules` to the project. `pnpm exec` installs packages and changes the project through the link. Run `node_modules/.bin/vitest` directly.
- Remove protections for a test only in a copy. A stopped run left an open policy in the source on 2026-12-26.
- `a.sh` deletes parts of the installed tools.

<!-- auto:start -->
## Automatic state

A hook writes this part. Do not change it. The text above is by Claude and can be older.

- Saved: 2026-12-26T14:22Z, event PreCompact (auto)
- Continue the session: `claude --resume cc20e99d-d787-4f52-9a19-bc199232fca3`
- Tasks: 5 of 13 done. In progress:
  - 5 Step 5: Admin and safety
  - 5.3 Erasure (in-progress)
  - 5.4 Privacy requests (pending)
  - 5.5 Sign-up checks (pending)
  - 5.6 Release of held rewards (pending)
  - 5.7 API, client and web pages (pending)
  - 5.8 Final checks and review of step 5 (pending)
- Code graph: the update failed. Run `code-review-graph build`
- claude-mem: the worker operates
- Files that changed after the last handover text: 0
<!-- auto:end -->
