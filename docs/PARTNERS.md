# Guide for partners

A partner product or an AI agent can post needs and refer people. It acts only for a person who gave consent.

## Start

1. Sign in and open `/partner`. Ask for test access first.
2. Wait for the approval of an administrator. You get an email.
3. Add an application. Copy the client id and the client secret, because the page shows them one time.
4. Wait for the approval of the application.

An application on a computer or a phone cannot keep a secret. Select the type "without a secret". Its return address can then be `http://localhost` with a port.

## Sign-in with OAuth 2.1

| Item | Address |
|---|---|
| Authorization | `/api/auth/oauth2/authorize` |
| Token | `/api/auth/oauth2/token` |
| Removal of a token | `/api/auth/oauth2/revoke` |
| Server data | `/.well-known/oauth-authorization-server/api/auth` |

- Use the authorization code flow with PKCE (`S256`).
- Send the `resource` of the server that you call: `/api/partner/v1` or `/api/mcp`, with the full address.
- An access token operates for 10 minutes. Ask for `offline_access` to get a refresh token.
- Each use of a refresh token gives a new one. Use only the newest refresh token.

| Right | Operations |
|---|---|
| `needs:read` | `search_needs`, `get_need` |
| `needs:write` | `create_need`, `publish_need` |
| `referrals:read` | `get_referral_status` |
| `referrals:write` | `create_referral`, `respond_to_referral`, `confirm_outcome`, `open_dispute` |
| `earnings:read` | `get_earnings` |

If a right is missing, the answer has status 403. Its `WWW-Authenticate` header gives the necessary right.

## REST API

- The address is `/api/partner/v1`. The OpenAPI document is at `/api/partner/openapi.json`.
- A correct answer has the result in `data`. An error has `error.code`, `error.message` and `error.requestId`.
- Send an `Idempotency-Key` header with `POST /needs`, `POST /needs/{needId}/referrals` and `POST /referrals/{referralId}/dispute`. The same key gives the first record again for 24 hours.
- The limit is 120 requests in one minute for each person, and 1,200 for each partner.

## MCP server

- The address is `/api/mcp`, with Streamable HTTP.
- The server accepts protocol version `2026-07-28` and later. It has no session.
- The tools have the same names as the operations. A tool that creates a record accepts `idempotencyKey`.

## What a partner cannot do

- A partner cannot pay. `respond_to_referral` gives a `paymentUrl`, and the person opens it.
- A partner cannot give the consent of a referred person. The platform asks this person by email.
- A partner cannot see the contact data of a referred person.

## Webhooks

We send a message when the status of a referral of your partner changes:

```json
{
  "type": "referral.status_changed",
  "timestamp": "2026-12-27T10:00:00.000Z",
  "data": { "referralId": "…", "status": "consented" }
}
```

1. Read the headers `webhook-id`, `webhook-timestamp` and `webhook-signature`.
2. Decode the part of the secret after `whsec_` from base64.
3. Calculate HMAC-SHA256 over `{webhook-id}.{webhook-timestamp}.{body}`. Use the body before you parse it.
4. Compare `v1,` and the base64 result with the signature.
5. Refuse a message that is older than five minutes.
6. Answer with a 2xx status in 10 seconds.

- A message can arrive two times. It then has the same `webhook-id`.
- Two messages can change their sequence. Use `timestamp` to find the newest one.
- We try eight times in 24 hours. The page "Calls and messages" shows the result.
- The address must use HTTPS on port 443. We follow no redirect.

## Test access

- Add test people on the page of your test partner. Sign in as one of them to give consent.
- Refer only candidates with an address such as `name@example.com`. No email goes out.
- `get_referral_status` gives `testConsentUrl` to the referrer. Open it, and use the code `000000`.
- No money moves. `respond_to_referral` accepts a test referral without a payment.
