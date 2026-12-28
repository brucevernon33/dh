# Step 1: Foundation. Architecture and interfaces

Sources: `mvp.txt` (requirements), `docs/PLAN.md` (decisions), `docs/design/look-preview.html` (approved look).
If a source and this file do not agree, this file is correct for step 1.

## Global rules

- TypeScript strict mode, ESM, pnpm workspaces and Turborepo. Node 24. Pin exact package versions.
- Use current stable versions. If TypeScript 7 does not operate with a tool, use the newest version that does, and record this in the report.
- Do not commit, push or deploy. Do not change files in `.claude`, `.taskmaster`, `mvp.txt`, `a.sh` or `CLAUDE.md`.
- Write comments and documents in Simplified Technical English (see `CLAUDE.md`).
- Do not log or return secrets, one-time codes, tokens or contact data. A development mail or SMS adapter is the only exception.
- Each security rule must have a test that fails when the rule is removed.
- The computer has 2 CPU cores and 7 GB of memory. Run a maximum of two heavy processes together. Stop only processes that you started.
- Do not use `latest` container tags.

## Topology

```
browser -> apps/web (Next.js) --rewrite /api/*--> apps/api (Hono) -> packages/core -> packages/db -> PostgreSQL
                                                 apps/worker -> packages/core (pg-boss, outbox)
```

- `apps/web` has no database access and no business rules. Server components call the API and forward the cookie.
- The browser sees one origin. Thus, session cookies are first-party, `HttpOnly`, `Secure` in production and `SameSite=Lax`.
- Only `packages/core` contains rules. `apps/api` changes HTTP into core calls. MCP and A2A will use the same calls later.

## Packages

- `packages/config`: `loadEnv(schema)` with Zod. The process stops at start if a variable is missing. Shared tsconfig files.
- `packages/db`: Drizzle schema, SQL migrations, `createDb(url)`, and `withActor(db, actor, fn)`.
- `packages/core`: modules `identity`, `access`, `audit`, `outbox`, `organisations`, `admin`.
- `packages/ui`: tokens, components and the `Prism` picture.
- `apps/api`: port 4000. `apps/web`: port 3000. `apps/worker`: no port except a health port 4001.

## Database

Local container: PostgreSQL 18 with PostGIS and pgvector (a small Dockerfile), Valkey, Meilisearch and Mailpit. `docker compose up -d --wait` must succeed. Start only PostgreSQL and Mailpit by default. Put Valkey and Meilisearch in the `search` profile until step 4.

Database roles:
- `dh_owner` owns the tables and runs migrations.
- `dh_app` is the application role. It is not a superuser, does not own tables, and has `NOBYPASSRLS`.

Tables. All ids are UUIDv7. All times are `timestamptz`. All tables have `created_at`.
- Better Auth tables: `users`, `sessions`, `accounts`, `verifications`, `two_factors`, `passkeys`. Add `users.phone_number`, `phone_number_verified`, `country_code` (ISO 3166-1 alpha-2) and `status` (`active`, `suspended`, `deleted`).
- `countries`: `code` (primary key), `name`, `currency` (ISO 4217), `default_locale`, `time_zone`, `status` (`draft`, `active`, `stopped`). Seed India and the USA as `active`.
- `role_assignments`: `id`, `user_id`, `role`, `country_code` (null means global), `granted_by`, `revoked_at`. One active row for each user, role and country.
- `organisations`: `id`, `name`, `country_code`, `registration_number`, `tax_number`, `verification_status` (`unverified`, `pending`, `verified`, `rejected`), `status`.
- `organisation_members`: `organisation_id`, `user_id`, `role` (`owner`, `admin`, `poster`, `approver`, `buyer`, `finance`, `viewer`), `removed_at`.
- `audit_events`: `id`, `occurred_at`, `actor_user_id`, `actor_type` (`user`, `system`), `action`, `target_type`, `target_id`, `country_code`, `request_id`, `metadata` (jsonb). `dh_app` can only insert and select. A trigger refuses update and delete for all roles.
- `outbox_events`: `id`, `topic`, `payload`, `idempotency_key` (unique), `published_at`.

Row-level security: enable and force it on `organisations`, `organisation_members`, `role_assignments` and `audit_events`.
- `withActor` opens a transaction and sets `app.user_id`, `app.global_admin` and `app.admin_countries` with `set_config(..., true)`.
- `withActor` calculates these values from `role_assignments` in the database. It does not accept them from the caller.
- A query without an actor sees no rows.
- A country administrator sees only rows of the assigned countries (rule 25.7). A member sees only their organisations (rule 15.7).

## Access (`packages/core/access`)

Platform roles: `moderator`, `admin`, `global_superadmin`, `country_superadmin`, `country_developer`.

```ts
type Permission =
  | 'admin.panel.view' | 'users.read' | 'users.suspend' | 'organisations.read'
  | 'roles.read' | 'roles.grant' | 'audit.read' | 'countries.read' | 'countries.update';
type Scope = { countryCode: string | null };           // null = global
can(actor: Actor, permission: Permission, scope: Scope): boolean;
require(actor, permission, scope): void;                // throws ForbiddenError
```

- The rule is deny by default. One table connects each role to its permissions.
- `moderator`: panel, users.read, organisations.read.
- `admin`: moderator permissions, plus users.suspend and audit.read.
- `country_superadmin`: all permissions in the assigned countries only.
- `global_superadmin`: all permissions.
- `country_developer`: panel and countries.read in the assigned country. This role never gets personal data (rule 25.6).
- `moderator` and `admin` can be global or for one country. `country_superadmin` and `country_developer` must have a country.
- `global_superadmin` must have no country.
- Only a global superadmin can grant `global_superadmin` or `country_superadmin`. A country superadmin can grant only `moderator`, `admin` and `country_developer` in the assigned countries.
- Nobody can change their own roles or suspend themselves. The last global superadmin cannot be removed. Use a database lock, so that two simultaneous removals cannot break this rule.
- A user cannot suspend a person with equal or higher rank. Rank: global_superadmin, country_superadmin, admin, moderator, country_developer, user.
- Suspension revokes all sessions in the same transaction. A suspended user cannot sign in.

## Identity (Better Auth in `apps/api`, set up by `packages/core/identity`)

- Email and password (12 to 128 characters), with required email verification. Phone verification by one-time code.
- Two-factor authentication (TOTP and backup codes) and passkeys.
- Sign-up requires `country_code` of an active country and a statement that the user is 18 years old or more (rule 29.10).
- Sign-up, sign-in and password reset must not show if an email address exists.
- Database-backed request limits for sign-in, sign-up and codes.
- Admin routes need a session that has a strong factor: a passkey or a two-factor sign-in. Store `sessions.auth_strength` (`password`, `mfa`, `passkey`). Only the server can set it.
- `status` and roles never come from user input.
- `pnpm admin:bootstrap --email <email>` makes a verified user the first global superadmin. It refuses if one exists. It writes an audit event.

## Audit and outbox

- `audit.record(tx, event)` and `outbox.enqueue(tx, event)` accept only a transaction. The state change, audit event and outbox event save together or not at all.
- Audit metadata must not contain contact data, tokens or passwords. An allow-list for each action controls the keys.
- Write audit events for: sign-up, sign-in with a strong factor, role grant, role revoke, suspend, restore, country update and bootstrap.
- The worker publishes outbox rows with `FOR UPDATE SKIP LOCKED`. Delivery is at least once. Consumers use the idempotency key.

## HTTP API (`apps/api`)

- `ALL /api/auth/*`: Better Auth.
- `GET /api/health/live`, `GET /api/health/ready` (checks the database).
- `GET /api/v1/countries`: active countries. Public.
- `GET /api/v1/me`: user, roles, permissions and `authStrength`.
- `GET|POST /api/v1/organisations`, `GET /api/v1/organisations/:id`.
- `GET /api/v1/admin/overview`: counts in scope.
- `GET /api/v1/admin/users?query&country&status&cursor&limit`.
- `POST /api/v1/admin/users/:id/suspend` and `/restore`, with `{ reason }`.
- `GET /api/v1/admin/roles`, `POST /api/v1/admin/roles`, `DELETE /api/v1/admin/roles/:id`.
- `GET /api/v1/admin/audit?action&actor&cursor&limit`.
- `GET /api/v1/admin/countries`, `PATCH /api/v1/admin/countries/:code` (`status`).
- `GET /api/openapi.json`.

Rules:
- Validate each input with Zod. Refuse unknown keys. Lists use a cursor, with a default of 25 and a maximum of 100.
- Success is `{ data, nextCursor? }`. An error is `{ error: { code, message, requestId } }`. Do not show internal errors.
- Return 404, not 403, for a record outside the scope of the actor.
- State-changing requests need a trusted `Origin`. Set secure headers and a body limit of 100 KB.
- Export the router type and a typed client from `apps/api/client`. `apps/web` uses only this client.

## Web and design system

- Next.js App Router, Tailwind 4, and shadcn/ui patterns on Radix. Font: Outfit, self-hosted through `next/font`.
- Tokens come from the look preview: `day` (pearl glass) and `night` (wine red). Follow the system setting. The user can change it, and the choice stays without a flash at load.
- `Prism`: threads go from contacts through the glass sphere to rewards. Props: `contacts`, `needs`, `pending`, `selectedId`, `onSelect`. It must operate with a keyboard, with 0 to 3 items, and on desktop and mobile.
- With reduced motion there is no animation. Without `backdrop-filter`, cards have an opaque background.
- Dense screens and forms use calm, opaque surfaces. Do not put animation or glass blur behind tables.
- Components: Button, Input, Field, Select, Checkbox, Card, Badge, Table, Dialog, Toast, Tabs, Skeleton, EmptyState, ErrorState, Avatar with initials, ThemeSwitch.
- Public pages: home, sign-up, sign-in, two-factor, verify email, forgot and reset password. Placeholder pages for terms, privacy and rules use the text of `mvp.txt` sections 27 to 29 with the label "Draft".
- Signed-in pages: home with `Prism` (empty state until step 2), profile, security (phone, two-factor, passkeys, sessions), organisations.
- Do not show invented numbers in the application. Use an empty state.
- Admin pages at `/admin`: overview, users, roles, countries, audit. Show only the sections that the permissions allow. Items for later steps do not show.
- An administrator without a strong factor sees a page that explains how to set it up.
- Suspend, role and country changes use a dialog that names the target and asks for a reason.
- WCAG 2.2 AA. Targets are 44 px. Each screen has loading, empty and error states. No sideways scroll at 360 px.
- Content security policy with a nonce. No inline script without it.

## Commands at the root

`pnpm dev`, `build`, `lint`, `typecheck`, `test` (unit), `test:integration` (real PostgreSQL), `test:e2e` (Playwright), `db:migrate`, `db:seed`, `admin:bootstrap`, `check` (lint, typecheck, test).
CI (`.github/workflows/ci.yml`) runs all of these with pinned actions and least permissions.
