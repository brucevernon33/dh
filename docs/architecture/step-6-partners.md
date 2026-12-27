# Step 6: Partners

This file gives the design for partner access: REST API, webhooks, MCP server, OAuth and test access.
It covers `mvp.txt` sections 10 and 21.1.3.

Sources: the MCP specification 2026-07-28 (changelog, authorization, Streamable HTTP) and the Better Auth 1.7 documents for `mcp` and `cimd`.

## Decisions

1. A partner acts only for a user who signed in and gave consent through OAuth. No partner has access without a user. Thus, all existing rules and row-level security apply (rules 10.4 and 21.1.3).
2. Better Auth is the authorization server: `@better-auth/mcp` with the `jwt` plugin. It uses the authorization code flow with PKCE.
3. An administrator approves each partner and its client (rule 10.7). Dynamic registration stays off. MCP 2026-07-28 deprecates it.
4. Client ID Metadata Documents (`@better-auth/cimd`) are off at first. They let an unknown client start without an approval. A later decision by the user can turn them on.
5. A token is for one resource. The REST API and the MCP server have different resource identifiers. The API refuses a token of the other resource.
6. A token never gives a strong factor. Thus, no admin route operates with a token, also for an administrator.
7. The MCP server uses `@modelcontextprotocol/server` version 2 without sessions. It refuses protocol versions before 2026-07-28.
8. Each MCP tool calls the same core function as the REST route.
9. Payment and consent stay with the person (rules 10.12 and 10.13). `respond_to_referral` can accept only without a payment. If a payment is necessary, the tool returns a link to the platform. Spending rules come in step 7.
10. A test partner can use only test users and test needs. It moves no money and sends no email to a true person (rule 10.17).

## Tables

- `partners`: name, website, country, owner, state (`waiting`, `active`, `stopped`), mode (`live`, `test`) and decision.
- `partner_shares`: the proposals and approvals of the commission share.
- The OAuth tables of Better Auth: clients, tokens, consents, resources and keys. Only the `identity` context can read them.
- `partner_clients`: OAuth client and partner.
- `webhooks`: partner, address, encrypted secret and state.
- `webhook_deliveries`: webhook, event, attempts, next attempt, status and result. It has no contact data.
- `idempotency_keys`: user, client, key, hash of the request, result and end.
- `partner_calls`: partner, user, tool or route, result and time (rule 10.14). It has no input text.
- `referrals.partner_id`: the partner that sent the referral (rule 10.9).

## Scopes

| Scope | Gives |
|---|---|
| `needs:read` | `search_needs`, `get_need` |
| `needs:write` | `create_need`, `publish_need` |
| `referrals:read` | `get_referral_status` |
| `referrals:write` | `create_referral`, `respond_to_referral`, `confirm_outcome`, `open_dispute` |
| `earnings:read` | `get_earnings` |

A token cannot open routes for sessions, security, privacy, plans, payouts or administration.

## Webhooks

- Events: each change of a referral status, for a referral that the partner sent (rule 10.16).
- The body has the event id, the referral id, the status and the time. It has no name, email address or phone number.
- The format is Standard Webhooks (standardwebhooks.com). Thus, a partner can use an existing library.
- The signature is HMAC-SHA256 over the id, the time and the body. The receiver refuses an old time.
- The worker tries eight times in 24 hours, with longer intervals. Then the panel shows the failure.
- The address must use HTTPS. The worker resolves the host one time, refuses private and special addresses, connects to that address and follows no redirect.

## Repeated requests

- `create_need`, `create_referral` and `open_dispute` accept a key. The same key and input give the first result. A different input gives an error (rule 10.15).
- The key and the change are in one transaction.

## Commission share

- An administrator sets the share of a partner from the platform commission, not from the reward of the referrer (rule 10.10).
- The ledger gets an entry for the partner share when the commission becomes income. A reversal makes the opposite entry.
- A second administrator approves a change of the share, as for a price.

## Limits

- 120 requests in one minute for each user and client, and 1,200 for each partner.
- A stopped partner loses access immediately: the API examines the state at each request, not only the token.

## Tests that must exist

- A partner cannot see the referrals, webhooks or calls of a different partner.
- A token without the scope, for a different resource, after its end, or of a stopped partner gets a refusal.
- An administrator with a token cannot open an admin route.
- Two simultaneous requests with one key make one referral.
- A webhook to `127.0.0.1`, `169.254.169.254`, `[::1]` or a host that resolves to them gets a refusal.
- An incorrect signature fails, and a repeated event has the same id.
- A test partner cannot see a live need, and causes no email.
- The MCP server gives `server/discover`, refuses an old version and gives the tools in a fixed sequence.

## Where the code is

- `packages/core/src/identity/oauth.ts`: the check of each token, the connected applications and the test users.
- `packages/core/src/partners/operations.ts`: the one list of the ten operations. REST and MCP use it.
- `packages/core/src/partners/webhooks.ts`: the messages and the address check. The worker sends them.
- `apps/api/src/partner-access.ts`: the REST API and the MCP server for tokens.
- `apps/api/src/partner-routes.ts`: the routes of the pages. They need a session.
- `docs/PARTNERS.md`: the guide for a partner.

## Test access

- The owner of an approved test partner adds a maximum of 20 test users. Their addresses end in `@test.invalid`.
- A candidate of a test need must have an address of a reserved domain, for example `name@example.com`.
- `get_referral_status` gives the address of the consent page to the referrer. The code is always `000000`.
- The database refuses a payment, a role and a live need for a test user.

## Not in this step

- Payment without the approval of the person, agents and A2A: step 7.
- Payout of the partner share: it needs a true payment provider (task 13).
