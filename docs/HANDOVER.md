# Handover

Last update: 2026-12-26

## Status

Step 1 (Foundation) of 8 has all its code. Its independent review is complete and the findings are corrected. Steps 2 to 8 are not started.
The work is committed on the branch `step-1-foundation`, but it is not pushed.
The design is in `docs/architecture/`: `step-1-foundation.md`, `step-1-api.md` and `step-1-database-security.md`.

- `packages/*`: configuration, database, core rules and design system.
- `apps/api` (port 4000), `apps/web` (port 3000), `apps/worker` (health port 4001).
- `pnpm check`, `pnpm test:integration` and `pnpm test:e2e` are the checks. The last two need `docker compose up -d --wait`.

## Start the application

1. `docker compose up -d --wait`, `pnpm db:migrate`, `pnpm db:seed`, `pnpm dev`.
2. Open `http://localhost:3000`. Emails are at `http://localhost:8025`.
3. Sign up, then run `pnpm admin:bootstrap --email <email>` for the first superadmin.

## Last run

- Corrected all findings of the independent review. The important ones were:
  - The request for a verification email could show an unverified account.
  - A suspension could ignore a role that a simultaneous transaction granted.
  - The production checks did not operate if `NODE_ENV` was missing. They now apply to each `APP_URL` that is not local.
  - Sign-up had no email limit for each address.
- Added tests for security rules that had none. Each test failed when the rule was removed.
- Wrote `step-1-database-security.md`. Removed skills that the project does not use.

## Next steps

1. Task 1.8: push and run CI for the first time. The GitHub repository is public. The user must first decide if it becomes private.
2. Task 10: encrypt contact data (`mvp.txt` 15.3). Do this before real users sign up.
3. Task 2: start the referral core.

## Known problems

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

- Saved: 2026-12-26T01:26Z, event Stop
- Continue the session: `claude --resume 6fb4e212-08ea-4fd4-8e32-f94efbf78a04`
- Tasks: 0 of 9 done. In progress:
  - 1 Step 1: Foundation
  - 1.6 Final review of step 1 (in-progress)
  - 1.8 First run of CI on GitHub (pending)
- Code graph: updated
- claude-mem: the worker operates
- Files that changed after the last handover text: 0
<!-- auto:end -->
