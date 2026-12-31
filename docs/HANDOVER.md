# Handover

Last update: 2026-12-31

## Status

Steps 1 to 12 and tasks 13.5 and 33 to 41 are merged into `main` (PR 18, 2026-12-31). Task 42 is in PR 19, which waits for a merge.
The remaining tasks 13.6 and 17 need keys and answers from the user.
The user permits pushes of each completed part (2026-12-28). A merge into `main` needs a request.

- `packages/*`: configuration, database, core rules and design system.
- `apps/api` (port 4000), `apps/web` (port 3000), `apps/worker` (health port 4001), `apps/market` (Mercur, port 4002, optional).
- `pnpm check`, `pnpm test:integration` and `pnpm test:e2e` are the checks. The last two need `docker compose up -d --wait`.

## Start the application

1. `docker compose up -d --wait`, `pnpm db:migrate`, `pnpm db:seed`, `pnpm dev`.
2. Open `http://localhost:3000`. Emails are at `http://localhost:8025`.
3. Sign up, then run `pnpm admin:bootstrap --email <email>` for the first superadmin.

## Last run

- `docs/architecture/` describes the rules of each step. `step-12-checks.md` has the known differences. The provider adapters (Stripe, Razorpay, Twilio) have only simulated tests. No call to a true provider occurred.
- Search uses the database if `SEARCH_URL` is empty. The Meilisearch tests need `TEST_MEILI_URL=http://127.0.0.1:7700`.
- The assistant is off until the environment has an `AI_*_KEY` and a global superadmin selects a provider and a model.
- 33 prepares the live start: `docker/setup-production.sh` makes `.env.production`, `check-keys.js` tests the keys, and `LEGAL_*` completes the legal pages. `docs/DEPLOY.md` has the steps.
- 34: `docker/make-release.sh` makes one archive with the finished images. `docker/deploy.sh` starts and updates it. The file is in `release/` (not in git): `dh-f0e129ef8337-amd64.tar`. It has all merged tasks, but not 42. The files with `bc99d6e4f189` and `dc7d5227f0a8` are older.
- The full production test, `deploy.sh`, an update, sign-up, the first superadmin and sign-in passed with the older archive in an empty Docker.
- 13.5: a reward for success without a result goes back to the requester 80 days after the acceptance (user decision, 2026-12-29). Emails go out after 60 and 75 days. `docs/architecture/step-3-money.md` has the rules.
- On 2026-12-31, `deploy.sh` started this archive in an empty Docker with a test mail server. All services were healthy, and sign-up, email confirmation and sign-in passed. Later that day, `dh-f0e129ef8337` passed an update from `bc99d6e4f189` (old account, backups, first superadmin) and a new installation.
- The disk of the Codespace is almost full. Build the archive in a `docker:dind` container with its data below `/tmp`: set `DOCKER_HOST`, and give an output folder to `make-release.sh`.
- The seed permits only the countries IN and US at sign-up.
- 35, 2026-12-31: `apps/web/src/lib/payment-page.ts` keeps the test payment page on the present address. Before, a browser on the forwarded Codespace address could not pay. `/opportunities/new` now shows the need for a plan first.
- A reward between two accounts of one network waits in `/admin/rewards` (`app.hold_linked_reward`). This is a rule, not a fault.
- 36, 2026-12-31: the owner and the finance member see the payments and the invoices of the organisation on `/organisations/:id/payments`. Migration 0037 adds `app.organisation_payments`, which examines the role. `dh` and `dh_demo` have it. All checks passed, with all 29 browser tests (one corrected and run again).
- `/prices` gave 500 on 2026-12-31 because the API was off after the Codespace stopped (`NETWORK_ERROR` in the web log). With the API on, the page operates. Start all three services, not only the web.
- 37, 2026-12-31: a test as a user on the local site passed, through a copy of the `https` Codespace address. 121 pages of three roles opened without a fault. The browser suite gave 28 of 29. The other test had a tab crash (memory) and passed alone. No code changed. 38: a second test operated the functions that no browser test uses (drafts, refusals, sessions, password, passkey, backup codes, organisation approval, payout and administrator actions). No fault. 39: the browser tests now also operate the country status, country shares, partner webhooks and test persons, a refused agent order, a request for erasure, and a price approval by a second person. Each button of a list now has a full name for a screen reader (`triggerLabel` in `confirm-dialog.tsx`). The links in the local emails start with `http://localhost:3000`. A browser on a different computer must use the Codespace address in their place. Later on 2026-12-31, a third test as a user on `dh_demo` passed with mouse and keyboard only (44 steps): account, need, opportunity, organisation with approval and payment, and a phone-size screen. 40: it found two incorrect texts, and both are corrected. A refused or expired referral now shows `No protection` (`isProtected` in `lib/text.ts`), and the need page tells when a requester sees the name. 41: a test with unusual input found three faults, and all are corrected. A second click during a slow page load made a second organisation or need. Now a `submit` of `useForm` returns a function that opens the next page, and the form stays locked until then. A last day of 90 days is now possible for an opportunity. The text of the finance role tells about the payments. 42: the last day of a need or an opportunity ends in UTC, and `formatLastDay` shows the same day in each zone (India saw one day too many). `leaveTo` in `lib/payment-page.ts` keeps a form locked while a payment page opens. `0.00` is the same as `0` for a limit and a budget. The test accounts start with `walk-`. An organisation cannot earn rewards. The user must decide.

## Next steps

1. The user examines the local app. Since 2026-12-31 it uses the separate database `dh_demo` with demo accounts and synthetic data: needs, referrals in most states, reviews, opportunities, organisations and reports (credentials only in the chat). Set `DATABASE_URL` to `dh_demo`, `APP_URL=http://localhost:3000` and `TRUSTED_ORIGINS` to the Codespace address of port 3000. An `https` `APP_URL` refuses the test payments. Set `AUTH_RATE_LIMIT=off` for this local use: a network can make only five accounts, and the demo accounts used them. The file with the old demo passwords is lost. `tester@example.com` is a new account with a plan (password only in the chat). Correct what they find. Do not add `a.py` and `a.sh`.
2. 17: payouts and renewal in India. Razorpay must confirm that Route can pay individual persons.
3. Ask Stripe and Razorpay to confirm their limits for held money. `HOLD_DAYS` in `referrals/shared.ts` has the value.
4. 13.6: test with the true test accounts. The user must supply the keys.
5. The user supplies a host, a domain, an SMTP service, the `LEGAL_*` values, and the tax and invoice texts. Then do the load test on that server.

## Known problems

- `/tmp` has a default ACL. Images that Docker builds with its data below `/tmp` have wrong file modes. Remove the ACL of the folder first (`setfacl -b -k`). `make-release.sh` finds this defect.
- The Codespace token cannot run a CI job again. The CI computer can have a proxy on `127.0.0.2:443`. Thus, `test-production.sh` uses `127.0.0.1` only.
- A requester can reject a referral before the payment. If a dispute then supports the referrer, there is no money to pay the reward.
- The erasure of a user waits for open rewards, payouts and referrals. A deleted person cannot ask for a payout. Thus, a deletion request is not possible before that.
- This Codespace stops after 30 minutes without activity (`gh api /user/codespaces/$CODESPACE_NAME`). A new default in the GitHub settings applies only to a new Codespace. Work of Claude in the background does not keep it on.
- If Docker reports `container with given ID already exists` or `RWLayer ... is unexpectedly nil`, run `docker compose --profile search up -d --wait --force-recreate`. The data stays in its volume.
- If a Docker layer is `not found` after a restart, run `docker pull postgis/postgis:18-3.6`. Then run `DOCKER_BUILDKIT=0 docker build --no-cache -t dh-postgres:18-3.6 -f docker/postgres/Dockerfile .` and the command above.
- Next.js keeps an `X-Forwarded-For` value from a visitor. Caddy replaces this header. A different host must do this too.
- Phone checks are off in production until the user sets Twilio (`SMS_ADAPTER=twilio`). No true message was sent yet.
- `.mcp.json` and the graph hooks contain paths for this computer. On a new computer, run `code-review-graph install --platform claude-code --no-instructions`.
- `NETWORK_CHECK` has only `none` and `test`. A true VPN service needs an account and a key from the user.
- A memory guard outside the container stops browser tabs (SIGTERM) below about 850 MB. On 2026-12-28 the full run with two workers passed in 11 minutes (lowest free memory: 1155 MB). Later that day the guard stopped two tests, and they passed with one worker. Do no other large work at the same time. Use `--workers=1` if a tab stops. CI runs all browser tests.
- Remove protections for a test only in a copy. Do not link its `node_modules` to the project. `pnpm exec` installs packages and changes the project through the link. Run `node_modules/.bin/vitest` of the root folder directly. Change `PREFIX` in `testing.ts`, so that the copy has its own databases.
- To use Mercur locally with an old database volume, make its role first: `docker compose exec -T -e DB_MARKET_PASSWORD=dh_market_local postgres bash < docker/postgres/init/30-market.sh`. Then run `pnpm market:migrate` and `pnpm market:start`, and set `MARKET_URL`.
- Mercur does not name all its packages. `packageExtensions` in `pnpm-workspace.yaml` adds them. Medusa must stay below 2.24.

<!-- auto:start -->
## Automatic state

A hook writes this part. Do not change it. The text above is by Claude and can be older.

- Saved: 2026-12-31T12:21Z, event Stop
- Continue the session: `claude --resume cdd56c1c-8b70-4933-85b5-e549de87bb7b`
- Tasks: 38 of 42 done. In progress:
  - 13 Stripe and Razorpay adapters
  - 13.6 Test with the true test accounts (pending)
  - 40 Correct the protection text of a refused referral
  - 42 Correct the last day and the payment form of an agent
- Code graph: the update failed. Run `code-review-graph build`
- claude-mem: the worker operates
- Files that changed after the last handover text: 18
  - `apps/web/src/app/(account)/agents/[id]/agent-actions.tsx`
  - `apps/web/src/app/(account)/needs/[id]/page.tsx`
  - `apps/web/src/app/(account)/opportunities/[id]/page.tsx`
  - `apps/web/src/app/(account)/opportunities/new/new-form.tsx`
  - `apps/web/src/app/(account)/organisations/member-actions.tsx`
  - `apps/web/src/app/(account)/r/[code]/page.tsx`
  - `apps/web/src/app/(public)/consent/opportunity/[token]/page.tsx`
  - `apps/web/src/components/form-dialog.tsx`
  - `apps/web/src/components/need-list.tsx`
  - `apps/web/src/components/opportunity-list.tsx`
  - `apps/web/src/lib/money.ts`
  - `apps/web/src/lib/payment-page.ts`
  - and 6 more
<!-- auto:end -->
