# Handover

Last update: 2026-12-26

## Status

Step 1 (Foundation) of 8 has all its code. Task 10 (encryption of contact data) is complete. Steps 2 to 8 are not started.
Step 1 is committed on the branch `step-1-foundation`, but it is not pushed. Task 10 is not committed.
The design is in `docs/architecture/`: `step-1-foundation.md`, `step-1-api.md` and `step-1-database-security.md`.

- `packages/*`: configuration, database, core rules and design system.
- `apps/api` (port 4000), `apps/web` (port 3000), `apps/worker` (health port 4001).
- `pnpm check`, `pnpm test:integration` and `pnpm test:e2e` are the checks. The last two need `docker compose up -d --wait`.

## Start the application

1. `docker compose up -d --wait`, `pnpm db:migrate`, `pnpm db:seed`, `pnpm dev`.
2. Open `http://localhost:3000`. Emails are at `http://localhost:8025`.
3. Sign up, then run `pnpm admin:bootstrap --email <email>` for the first superadmin.

## Last run

- Encrypted `users.email`, `users.phone_number`, `verifications.identifier` and `verifications.value` with AES-256-GCM. The code is in `packages/db/src/contact-data.ts`.
- The request limits now use a keyed hash of the email address.
- Admin search finds a part of the name or one full email address. It cannot find a part of an email address.
- `CONTACT_DATA_KEY` is a new necessary variable for the API and the bootstrap command. The local `.env` has a local value.
- All unit, integration and browser tests passed. The new storage test failed when each protection was removed.

## Next steps

1. Task 1.8: push and run CI for the first time. The GitHub repository is public. The user must first decide if it becomes private.
2. Commit task 10 when the user asks.
3. Task 2: start the referral core. Write its design in `docs/architecture/` first.
4. Task 11: envelope encryption and key change for `CONTACT_DATA_KEY`. Do this before production.

## Known problems

- If Docker reports `container with given ID already exists`, run `docker compose up -d --wait --force-recreate`. The data stays in its volume.
- Next.js keeps an `X-Forwarded-For` value from a visitor. The host must replace this header (task 9). Vercel does this.
- No SMS provider is set. Production refuses the console adapter, so phone checks do not operate there.
- No consumer reads the `domain-events` queue yet. The first one comes in step 2.
- Integration and browser tests share one PostgreSQL template. Do not run them at the same time.
- The `task-master-ai` MCP server had a connection timeout. The `task-master` CLI operates correctly.
- `.mcp.json` and the graph hooks contain paths for this computer. On a new computer, run `code-review-graph install --platform claude-code --no-instructions`.
- `a.sh` deletes parts of the installed tools.

<!-- auto:start -->
## Automatic state

A hook writes this part. Do not change it. The text above is by Claude and can be older.

- Saved: 2026-12-26T04:47Z, event Stop
- Continue the session: `claude --resume a1a5787a-d21b-4f66-9dbb-97bfc167a1a3`
- Tasks: 1 of 11 done. In progress:
  - 1 Step 1: Foundation
  - 1.8 First run of CI on GitHub (pending)
- Code graph: updated
- claude-mem: the worker operates
- Files that changed after the last handover text: 0
<!-- auto:end -->
