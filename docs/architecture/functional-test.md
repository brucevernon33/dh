# Test of the core functions

On 2027-01-01 all checks operated on `main` (`5ce4cb4`). All passed, and no code changed.

| Check | Passed |
|---|---|
| Lint, type checks and web production build | all |
| Unit tests | 286 of 286 |
| Hook tests | 9 of 9 |
| Integration tests (PostgreSQL and Meilisearch) | 825 of 825 |
| Browser tests (desktop and phone size) | 30 of 30 |
| `docker/test-production.sh` | in CI, for PR 21 |

## Core functions

"Operates" means that the integration tests and the browser tests of the function passed. The table shows each exception.

| Function | Result | Browser test |
|---|---|---|
| Sign-up, sign-in, password, profile and photo | Operates | `account.spec.ts` |
| Needs, referrals, consent and shared links | Operates | `referral.spec.ts` |
| Reviews, replies and appeals | Operates | `referral.spec.ts` |
| Disputes and refunds | Operates with the test provider only | `admin.spec.ts` |
| Opportunities | Operates | `opportunity.spec.ts` |
| Search, saved searches and email alerts | Operates | `search.spec.ts` |
| Organisations, members, roles and approval | Operates | `organisation.spec.ts` |
| Plans, renewal, rewards and invoices | Operates with the test provider only | `account.spec.ts`, `referral.spec.ts`, `organisation.spec.ts` |
| Payouts | Operates with the test provider only | No payout. `admin.spec.ts` only opens the page. |
| Agents, orders and spending limits | Operates | `agent.spec.ts` |
| Promotions and bids | Operates | `promotion.spec.ts` |
| Partners, OAuth and webhooks | Operates | `partner.spec.ts` |
| Reports, appeals, privacy and network check | Operates with the test network check only | `safety.spec.ts` |
| Administration and roles | Operates | `admin.spec.ts`, `safety.spec.ts` |
| Assistant | Operates with a simulated AI provider only | `admin.spec.ts` |

## Not tested

- True payments, refunds, payouts and renewals with Stripe and Razorpay (tasks 13.6 and 17).
- True phone messages with Twilio.
- A true AI provider and a true VPN check.
- A true SMTP service. The tests use Mailpit.
- The load on the production server.

Thus, all core functions operate locally. The live start needs the tests in this list for each service that it uses.
