# Handover

Last update: 2026-12-29

## Status

Steps 1 to 12 and task 33 are merged into `main` (PR 13, 2026-12-29). The CI run of `main` passed, with the job `production`.
Task 34 (release package) is on the branch `release-package`, and needs a merge. The user must request it.
Step 10 has the payout accounts, the automatic renewal and the SMS adapter.
The user permits pushes of each completed part (2026-12-28). A merge into `main` needs a request.

- `packages/*`: configuration, database, core rules and design system.
- `apps/api` (port 4000), `apps/web` (port 3000), `apps/worker` (health port 4001), `apps/market` (Mercur, port 4002, optional).
- `pnpm check`, `pnpm test:integration` and `pnpm test:e2e` are the checks. The last two need `docker compose up -d --wait`.

## Start the application

1. `docker compose up -d --wait`, `pnpm db:migrate`, `pnpm db:seed`, `pnpm dev`.
2. Open `http://localhost:3000`. Emails are at `http://localhost:8025`.
3. Sign up, then run `pnpm admin:bootstrap --email <email>` for the first superadmin.

## Last run

- The rules of `mvp.txt` were compared with the code on 2026-12-28. Tasks 18 to 28 contain the rules that had no code.
- 18 to 28 are complete and merged. `docs/architecture/step-11-*.md` describe them.
- 29 to 32 correct the gaps of a second comparison, and are merged. `docs/architecture/step-12-checks.md` describes them and the known differences.
- Production now needs `BACKUP_KEY`. Migration 0036 is new.
- The provider adapters (Stripe, Razorpay, Twilio) have only simulated tests. No call to a true provider occurred.
- `docs/architecture/step-3-money.md` and `docs/DEPLOY.md` describe the money rules.
- Search uses the database if `SEARCH_URL` is empty. The Meilisearch tests need `TEST_MEILI_URL=http://127.0.0.1:7700`.
- The assistant is off until the environment has an `AI_*_KEY` and a global superadmin selects a provider and a model.

- 33 prepares the live start: `docker/setup-production.sh` makes `.env.production`, `check-keys.js` tests the keys, and `LEGAL_*` completes the legal pages. `docs/DEPLOY.md` has the steps.
- 34: `docker/make-release.sh` makes one archive with the finished images. `docker/deploy.sh` starts and updates it. The file is in `release/` (not in git): `dh-6ace6e27a14b-amd64.tar`.
- The full production test, `deploy.sh`, an update, sign-up, the first superadmin and sign-in passed with this archive in an empty Docker.
- The seed permits only the countries IN and US at sign-up.

## Next steps

1. The user examines the local app (built API, worker and web on port 3000). Correct what they find. Do not add `a.py` and `a.sh`.
2. 17: payouts and renewal in India. Razorpay must confirm that Route can pay individual persons.
3. 13.5: rewards longer than the hold limit. Each provider must confirm its limit for held money.
4. 13.6: test with the true test accounts. The user must supply the keys.
5. The user supplies a host, a domain, an SMTP service, the `LEGAL_*` values, and the tax and invoice texts. Then do the load test on that server.

## Known problems

- `/tmp` has a default ACL. Images that Docker builds with its data below `/tmp` have wrong file modes. Remove the ACL of the folder first (`setfacl -b -k`). `make-release.sh` finds this defect.
- The Codespace token cannot run a CI job again.
- A requester can reject a referral before the payment. If a dispute then supports the referrer, there is no money to pay the reward.
- The erasure of a user waits for open rewards, payouts and referrals. A deleted person cannot ask for a payout. Thus, a deletion request is not possible before that.
- This Codespace stops after 30 minutes without activity (`gh api /user/codespaces/$CODESPACE_NAME`). A new default in the GitHub settings applies only to a new Codespace. Work of Claude in the background does not keep it on.
- If Docker reports `container with given ID already exists` or `RWLayer ... is unexpectedly nil`, run `docker compose --profile search up -d --wait --force-recreate`. The data stays in its volume.
- If a Docker layer is `not found` after a restart, run `docker pull postgis/postgis:18-3.6`. Then run `DOCKER_BUILDKIT=0 docker build --no-cache -t dh-postgres:18-3.6 -f docker/postgres/Dockerfile .` and the command above.
- Next.js keeps an `X-Forwarded-For` value from a visitor. Caddy replaces this header. A different host must do this too.
- Phone checks are off in production until the user sets Twilio (`SMS_ADAPTER=twilio`). No true message was sent yet.
- The MCP servers `task-master-ai` and `code-review-graph` had a connection timeout. Their CLIs operate correctly.
- `.mcp.json` and the graph hooks contain paths for this computer. On a new computer, run `code-review-graph install --platform claude-code --no-instructions`.
- `NETWORK_CHECK` has only `none` and `test`. A true VPN service needs an account and a key from the user.
- A memory guard outside the container stops browser tabs (SIGTERM) below about 850 MB. On 2026-12-28 the full run with two workers passed in 11 minutes (lowest free memory: 1155 MB). Later that day the guard stopped two tests, and they passed with one worker. Do no other large work at the same time. Use `--workers=1` if a tab stops. CI runs all browser tests.
- Remove protections for a test only in a copy. Do not link its `node_modules` to the project. `pnpm exec` installs packages and changes the project through the link. Run `node_modules/.bin/vitest` of the root folder directly. Change `PREFIX` in `testing.ts`, so that the copy has its own databases.
- To use Mercur locally with an old database volume, make its role first: `docker compose exec -T -e DB_MARKET_PASSWORD=dh_market_local postgres bash < docker/postgres/init/30-market.sh`. Then run `pnpm market:migrate` and `pnpm market:start`, and set `MARKET_URL`.
- Mercur does not name all its packages. `packageExtensions` in `pnpm-workspace.yaml` adds them. Medusa must stay below 2.24.
- `a.sh` deletes parts of the installed tools.

<!-- auto:start -->
## Automatic state

A hook writes this part. Do not change it. The text above is by Claude and can be older.

- Saved: 2026-12-29T06:25Z, event Stop
- Continue the session: `claude --resume 5abb3068-ed3a-4288-8471-6aa76c389115`
- Tasks: 31 of 34 done. In progress:
  - 13 Stripe and Razorpay adapters
  - 13.5 Rewards longer than the hold limit of the provider (pending)
  - 13.6 Test with the true test accounts (pending)
  - 34 Release package with finished images
- Code graph: updated
- claude-mem: the worker operates
- Files that changed after the last handover text: 4
  - `.gitignore`
  - `docker/deploy.sh`
  - `docker/make-release.sh`
  - `docs/DEPLOY.md`
<!-- auto:end -->
