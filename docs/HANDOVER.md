# Handover

Last update: 2026-12-26

## Status

Steps 1 (Foundation), 2 (Referral core), 3 (Money) and 4 (Discovery) are complete. Each step has its own branch.
Step 5 (Admin and safety) is in progress on `step-5-admin-safety`: moderation, erasure and the release of held rewards operate in the core. Privacy requests and sign-up checks operate too. The API and web (5.7) and the final checks (5.8) remain. Steps 6 to 8 are not started. The branches wait for a merge by the user.

- `packages/*`: configuration, database, core rules and design system.
- `apps/api` (port 4000), `apps/web` (port 3000), `apps/worker` (health port 4001).
- `pnpm check`, `pnpm test:integration` and `pnpm test:e2e` are the checks. The last two need `docker compose up -d --wait`.
- The designs are in `docs/architecture/`, one file for each step.

## Start the application

1. `docker compose up -d --wait`, `pnpm db:migrate`, `pnpm db:seed`, `pnpm dev`.
2. Open `http://localhost:3000`. Emails are at `http://localhost:8025`.
3. Sign up, then run `pnpm admin:bootstrap --email <email>` for the first superadmin.

## Last run

- `packages/core/src/search` has filters, places, saved searches, alerts and the optional Meilisearch index.
- `packages/core/src/reviews` has reviews, replies, appeals, profiles and scores. `packages/core/src/assistant` has the AI connector.
- The web has filters on `/needs`, `/searches`, `/profiles/[kind]/[id]`, reviews on a referral and `/admin/assistant`.
- Search uses the database if `SEARCH_URL` is empty. For the index, run `docker compose --profile search up -d --wait`.
- The assistant is off until the environment has an `AI_*_KEY` and a global superadmin selects a provider and a model.
- The Meilisearch tests need `TEST_MEILI_URL=http://127.0.0.1:7700`. Without it, they do not run.
- I removed nine protections, one at a time, in a copy of the project. Tests catch all nine.
- This work found a defect: the worker could not read organisation members, so members got alerts for their own needs. It is corrected.
- No test called a true AI provider, because no key is available.

## Next steps

1. Merge the pull requests in sequence, from step 1 to step 4.
2. Continue step 5 with task 5.7. The design is in `docs/architecture/step-5-admin-safety.md`. Then steps 6 to 8.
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
