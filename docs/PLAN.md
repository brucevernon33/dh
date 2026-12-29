# Plan: B2B referral engine with AI-to-AI marketplace

Goal: build `mvp.txt` as a production-grade application, with a superadmin panel that controls the full application.
Status: the user approved this plan and the look on 2026-12-24.

## Findings that change the design

- **Mercur and Medusa do not fit referrals.** They use products, carts and orders. Thus, Mercur operates only the agent marketplace.
- **Vercel alone is not sufficient.** Workers, search and login servers must run in containers.
- **JPY 5 is less than the Stripe minimum of JPY 50** ([Stripe currencies](https://docs.stripe.com/currencies)). Rule 21.3.3 must apply. Fixed payment fees can also use most of a USD 5 plan.
- **Held rewards have limits.** Stripe holds a balance for a maximum of 90 days in most countries ([Stripe balances](https://docs.stripe.com/connect/account-balances)).
- **Stripe limits marketplaces in India** ([Stripe India](https://support.stripe.com/questions/stripe-india-support-for-marketplaces)). Razorpay Route can hold a transfer ([Route](https://razorpay.com/docs/api/payments/route/modify-settlement-hold)).
- **This computer has 2 CPU cores and 7 GB of memory.** It cannot prove 3,000 requests each second (rule 20.20). That test needs a cloud environment.
- **No team can promise "zero bugs" or "quantum level" security.** I will use hybrid post-quantum TLS where the host supports it, AES-256-GCM, and tests for each critical rule.

## Architecture (Architect)

- One TypeScript monorepo: `apps/web`, `apps/api`, `apps/worker`, `apps/market` (Mercur), and `packages/core`, `db`, `ui`, `config`.
- **Core:** a modular monolith. The web application, REST API, MCP server and A2A endpoint call the same rules in `packages/core`.
- **Web:** Next.js 16, Tailwind and shadcn/ui. The user application and the superadmin panel share one design system.
- **API:** Hono, with the official MCP and A2A packages. An early check must confirm support for MCP specification 2026-07-28.
- **Data:** PostgreSQL with PostGIS and pgvector, and Drizzle. Row-level security separates organisations, partners and countries.
- **Queue:** pg-boss, with an outbox table. A state change and its event save together.
- **Search and cache:** Meilisearch and Valkey. The API checks the consent state again before it shows a search result.
- **Agent marketplace:** Mercur keeps agent offers and orders in its own database. `packages/core` keeps identity, consent, spending rules and the ledger.
- **Mercur link:** signed events with idempotency keys connect the two systems. Mercur cannot move money without approval from the core.
- **Money:** a double-entry ledger, idempotency keys, and one provider interface for Stripe and Razorpay.
- **Login:** Better Auth, with passkeys, multi-factor authentication and OAuth.
- **Secrets:** the secret store of the host, and envelope encryption for contact data.
- **AI:** Vercel AI SDK for Claude, OpenAI, Groq, Azure, Bedrock and custom endpoints. Contact data never goes to a model.

## Superadmin panel

- Users, organisations, agents, partners, roles and country scope.
- Prices, commission, tax, price history, preview, schedule and reversal.
- Moderation, disputes, refunds, payout holds, fraud cases and appeals.
- AI providers, feature switches, sponsored positions, audit log and system health.
- Permanent erasure and price changes need a second approval. Admin access needs a passkey.

## Build sequence

1. **Foundation:** monorepo, design system, local containers, CI, login, roles, audit log and admin shell.
2. **Referral core:** needs, approval, links, one-time consent, referral states, duplicate checks, protection period and disputes.
3. **Money:** yearly plans, country prices, free action, ledger, rewards, refunds and payouts, in provider test mode.
4. **Discovery:** search, location filters, saved searches, matching, AI assistant, reviews and scores.
5. **Admin and safety:** full superadmin panel, moderation, fraud, VPN and IP limits, and privacy requests.
6. **Partners:** REST API, webhooks, MCP server, OAuth and test access.
7. **Agents and promotions:** Mercur agent marketplace, A2A, spending rules and sponsored auctions.
8. **Production:** load tests, security test, backup restoration, monitoring and deployment files.

The public release occurs after step 8 and contains all of `mvp.txt`. Each step ends with an application that operates in a test environment.

## How the four agents work

- **Architect:** writes the interface, data model and security rules for each step in `docs/`.
- **Engineer:** subagents write tests first, then code. Two engineers work in parallel only if their files are separate.
- **Reviewer:** a new subagent examines each change against `mvp.txt`. The Engineer corrects each real problem.
- **Optimizer:** measures queries, page size and API speed, then corrects the slow parts.
- **Codex review:** `docs/` will contain the architecture, review results, and a list that connects each rule to its test.

## Checks for each step

- Unit tests, database integration tests and Playwright browser tests must pass.
- Critical tests: two simultaneous first referrals, repeated payment messages, removed consent, and access across organisations or countries.
- UI checks: WCAG 2.2 AA, mobile and desktop screens, light and dark themes, and empty, loading and error states.

## Your decisions

- **Core:** custom referral core, and Mercur for the agent marketplace.
- **First release:** all of `mvp.txt`.
- **Countries:** India with Razorpay and the USA with Stripe, together.
- **Success reward:** the requester pays at the start, and the platform holds the transfer.
- **Services:** Better Auth, host secret store and Vercel AI SDK. This replaces Keycloak, OpenBao and LiteLLM in section 18.
- **Hosting:** Vercel for the web, and managed containers and PostgreSQL in each country region.
- **Visitors:** short previews with title, category and city. This changes rule 21.1.1. Previews show no personal data.

## Open questions (I use the default if you do not answer)

1. **Look (approved):** a combination of Live threads and Iridescent glass. See `docs/design/look-preview.html`.
   - Threads from contacts enter a glass sphere and leave as colored light to each reward.
   - The light theme is pearl glass. The dark theme is wine red.
   - The superadmin panel uses the same style with compact tables. Old phones and reduced-motion settings get a simple version.
2. **Rewards longer than the hold limit:** decided on 2026-12-29. After 80 days without a result, the reward goes back to the requester. See `architecture/step-3-money.md`.
3. **Product name and languages:** default is a temporary name, and English with translation support.
4. **Commission and protection period:** default is 10% and 180 days. The superadmin can change both.
5. **Identity, phone, tax and VPN checks:** default is provider interfaces with test adapters. You select paid providers before release.

## Items only you can supply

- Legal entity, governing law, grievance officer and retention periods. The legal text needs a lawyer.
- Legal advice on held rewards and on paid job referrals in each country.
- Accounts and keys for payments, email, SMS, identity checks, AI and hosting.
- An independent security test before public release (rule 19.6).
