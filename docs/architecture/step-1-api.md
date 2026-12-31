# Step 1: HTTP API contract

The browser calls `http://localhost:3000/api/*`. Next.js sends these requests to the API on port 4000.

- Import the client and all types from `@dh/api/client`. This module has no imports and no server code.
- In the browser: `createApiClient()`.
- In a server component: `createApiClient({ baseUrl: process.env.API_URL, headers: { cookie } })`.
- Each client method returns `{ data, nextCursor? }`, or throws `ApiError` with `status`, `code`, `message` and `requestId`.

## General rules

- Success: `{ "data": ..., "nextCursor": "..." }`. The last page has no `nextCursor`.
- Error: `{ "error": { "code": "NOT_FOUND", "message": "...", "requestId": "..." } }`.
- Each response has the header `x-request-id`.
- Lists accept `cursor` and `limit` (default 25, maximum 100). A cursor is opaque.
- `POST`, `PATCH` and `DELETE` need a trusted `Origin` header. A browser sends it automatically.
- Unknown keys in a body or a query cause `VALIDATION_FAILED`.
- A `reason` has 5 to 500 characters. It must not contain an email address or a phone number.

| Status | Code | Meaning |
|---|---|---|
| 400 | `VALIDATION_FAILED` | The input is not correct. |
| 401 | `UNAUTHENTICATED` | There is no active session. |
| 403 | `STRONG_FACTOR_REQUIRED` | The session has only a password. Show the page that explains the setup. |
| 403 | `FORBIDDEN` | The role does not permit this action. |
| 403 | `UNTRUSTED_ORIGIN` | The `Origin` header is not trusted. |
| 404 | `NOT_FOUND` | The record does not exist, or it is outside the scope of the user. |
| 409 | `CONFLICT` | The record is already in this state. |
| 409 | `LAST_SUPERADMIN` | The change removes the last global superadmin. |
| 413 | `PAYLOAD_TOO_LARGE` | The body is larger than 100 KB. |
| 500 | `INTERNAL_ERROR` | An unexpected error. Show the `requestId`. |

## Public endpoints

`GET /api/health/live` → `200 { "status": "ok" }`

`GET /api/health/ready` → `200 { "status": "ok" }` or `503 { "status": "unavailable" }`

`GET /api/openapi.json` → the OpenAPI 3.1 document.

`GET /api/v1/countries` (`client.countries()`)

```json
{ "data": [{ "code": "IN", "name": "India", "currency": "INR", "defaultLocale": "en-IN", "timeZone": "Asia/Kolkata" }] }
```

## Signed-in endpoints

`GET /api/v1/me` (`client.me()`)

```json
{
  "data": {
    "user": {
      "id": "0199...", "name": "Asha Rao", "email": "asha@example.com", "emailVerified": true,
      "phoneNumber": null, "phoneNumberVerified": false, "countryCode": "IN", "status": "active",
      "twoFactorEnabled": true, "createdAt": "2026-12-24T10:00:00.000Z"
    },
    "roles": [{ "id": "0199...", "role": "country_superadmin", "countryCode": "IN" }],
    "permissions": [{ "permission": "users.read", "countryCode": "IN" }],
    "authStrength": "mfa",
    "session": {
      "id": "0199...", "createdAt": "2026-12-24T10:00:00.000Z",
      "expiresAt": "2026-12-31T10:00:00.000Z", "freshUntil": "2026-12-24T10:15:00.000Z"
    }
  }
}
```

`permissions` lists what the roles permit. The admin endpoints also need `authStrength` `mfa` or `passkey`.
A `countryCode` of `null` means all countries.

`GET /api/v1/me/sessions` (`client.sessions.list()`)

```json
{ "data": [{ "id": "0199...", "current": true, "authStrength": "mfa", "ipAddress": "203.0.113.7", "userAgent": "Mozilla/5.0", "createdAt": "2026-12-24T10:00:00.000Z", "expiresAt": "2026-12-31T10:00:00.000Z" }] }
```

`DELETE /api/v1/me/sessions/:id` (`client.sessions.revoke(id)`) → `{ "data": { "id": "0199..." } }`

`GET /api/v1/organisations?cursor&limit` (`client.organisations.list()`) → the organisations of the user.

`GET /api/v1/organisations/:id` (`client.organisations.get(id)`) → one item. It is 404 for a person who is not a member.

`POST /api/v1/organisations` (`client.organisations.create(body)`) → `201`

```json
{ "name": "Rao Trading", "countryCode": "IN", "registrationNumber": "U12345", "taxNumber": "29ABCDE1234F1Z5" }
```

```json
{
  "data": {
    "id": "0199...", "name": "Rao Trading", "countryCode": "IN", "registrationNumber": "U12345",
    "taxNumber": "29ABCDE1234F1Z5", "verificationStatus": "unverified", "status": "active",
    "memberRole": "owner", "createdAt": "2026-12-24T10:00:00.000Z"
  }
}
```

### Members, invitations and the check of an organisation (step 8)

| Path under `/api/v1` | Who | Function |
|---|---|---|
| `POST /organisations/:id/verification` | Owner | Sends the registration and the tax number for a check (rule 4.3). The status becomes `pending`. |
| `GET /organisations/:id/members` | Member | The members, with their names and roles |
| `PATCH /organisations/:id/members/:memberId` | Owner | Changes the role |
| `PUT /organisations/:id/members/:memberId/budget` | Owner | `{ "monthlyBudget": 500000 }` sets the budget of a buyer (rule 4.7). `null` removes it. |
| `GET /organisations/:id/agents` | Owner, admin, buyer | The active agents, with the spending limits that are open |
| `GET /organisations/:id/payments?cursor&limit` | Owner, finance | The completed payments of all members for the organisation, with the name of the buyer |
| `GET /organisations/:id/payments/:paymentId` | Owner, finance | One invoice of the organisation |
| `DELETE /organisations/:id/members/:memberId` | Owner, or the member | Removes the member. The records stay with the organisation (rule 4.8). |
| `GET`, `POST /organisations/:id/invitations` | Owner | The open invitations, and a new one for an email address and a role |
| `DELETE /organisations/:id/invitations/:invitationId` | Owner | Cancels an open invitation |
| `GET /me/invitations` | User | The open invitations for the verified email address of the user |
| `POST /me/invitations/:id/answer` | User | `{ "accept": true }` makes the user a member |
| `GET /admin/organisations?status` | `organisations.verify` | The organisations in the scope |
| `POST /admin/organisations/:id/resolve` | `organisations.verify` | Accepts or rejects a `pending` check, with a reason |

- The last owner cannot go and cannot get a different role.
- A buyer pays for referrals, promotions and agent limits of the organisation. A buyer does not write, close or reject.
- A buyer without a budget cannot spend. The other roles have no budget.
- The budget starts again each month, in the time zone and the currency of the organisation. An open checkout counts, and a refund gives the amount back.
- The trigger `payments_check_budget` refuses a payment above the budget. Thus, simultaneous payments cannot be more than the budget.
- An invitation ends after 14 days. An organisation can send 50 invitations in one day.
- An administrator who is a member of the organisation cannot decide its check.

## Admin endpoints

All admin endpoints need a session with a strong factor.

`GET /api/v1/admin/overview` (`client.admin.overview()`). A section is `null` if the actor has no permission for it.

```json
{ "data": { "users": { "total": 12, "active": 11, "suspended": 1 }, "organisations": { "total": 3, "verified": 0 }, "roles": { "active": 2 }, "countries": { "total": 1, "active": 1 } } }
```

`GET /api/v1/admin/users?query&country&status&cursor&limit` (`client.admin.users.list(query)`). `query` finds a part of the name, or one full email address. The email is encrypted, so a part of it finds nothing.

```json
{ "data": [{ "id": "0199...", "name": "Asha Rao", "email": "asha@example.com", "emailVerified": true, "phoneNumberVerified": false, "countryCode": "IN", "status": "active", "twoFactorEnabled": false, "roles": [], "createdAt": "2026-12-24T10:00:00.000Z" }], "nextCursor": "MDE5OS4uLg" }
```

`POST /api/v1/admin/users/:id/suspend` and `/restore`, body `{ "reason": "Repeated spam" }` → the changed user.

- The actor cannot change their own account (`FORBIDDEN`).
- The actor cannot change a person with an equal or higher rank (`FORBIDDEN`).
- The second suspension of the same user is `CONFLICT`.

`GET /api/v1/admin/roles?cursor&limit` (`client.admin.roles.list()`)

```json
{ "data": [{ "id": "0199...", "user": { "id": "0199...", "name": "Asha Rao", "email": "asha@example.com" }, "role": "moderator", "countryCode": "IN", "grantedBy": "0199...", "createdAt": "2026-12-24T10:00:00.000Z" }] }
```

`POST /api/v1/admin/roles` (`client.admin.roles.grant(body)`) → `201` and one item of the same type.

```json
{ "userId": "0199...", "role": "moderator", "countryCode": "IN", "reason": "New team member" }
```

- `country_superadmin` and `country_developer` need a country. `global_superadmin` must have `null`.
- The target must be an active user with a verified email address.

`DELETE /api/v1/admin/roles/:id`, body `{ "reason": "Left the team" }` → `{ "data": { "id": "0199..." } }`

`GET /api/v1/admin/audit?action&actor&cursor&limit` (`client.admin.audit.list(query)`). `actor` is a user id.

```json
{ "data": [{ "id": "0199...", "occurredAt": "2026-12-24T10:00:00.000Z", "actorType": "user", "actorUserId": "0199...", "actorName": "Asha Rao", "action": "role.granted", "targetType": "user", "targetId": "0199...", "countryCode": "IN", "requestId": "0199...", "metadata": { "role": "moderator", "reason": "New team member" } }] }
```

`GET /api/v1/admin/countries` (`client.admin.countries.list()`)

```json
{ "data": [{ "code": "IN", "name": "India", "currency": "INR", "defaultLocale": "en-IN", "timeZone": "Asia/Kolkata", "status": "active", "createdAt": "2026-12-24T10:00:00.000Z" }] }
```

`PATCH /api/v1/admin/countries/:code`, body `{ "status": "stopped", "reason": "Contract ended" }` → the changed country.

## Login endpoints (`/api/auth/*`, Better Auth)

Use `createAuthClient` of `better-auth/react` with the plugins `twoFactorClient`, `passkeyClient` and `phoneNumberClient`.
Errors here have the Better Auth shape: `{ "code": "INVALID_EMAIL_OR_PASSWORD", "message": "..." }`.
Status 429 means too many requests. The header `x-retry-after` gives the number of seconds.

| Request | Body | Result |
|---|---|---|
| `POST /sign-up/email` | `name`, `email`, `password`, `countryCode`, `ageConfirmed: true`, `callbackURL?` | 200. It is the same if the address exists. No session starts. |
| `GET /verify-email?token&callbackURL` | | Goes to `callbackURL`, or to `callbackURL?error=...`. No session starts. |
| `POST /send-verification-email` | `email`, `callbackURL?` | 200 for each address, without a session. With a session: 400 for a different address or a verified address. |
| `POST /sign-in/email` | `email`, `password`, `rememberMe?` | A session, or `{ "twoFactorRedirect": true, "twoFactorMethods": ["totp"] }`. |
| `POST /two-factor/verify-totp` | `code` | Completes sign-in (`mfa`), or completes the setup. |
| `POST /two-factor/verify-backup-code` | `code` | Completes sign-in (`mfa`). |
| `POST /request-password-reset` | `email`, `redirectTo` | 200 for each address. The link opens `redirectTo?token=...`. |
| `POST /reset-password` | `token`, `newPassword` | 200. All sessions of the user end. |
| `POST /change-password` | `currentPassword`, `newPassword`, `revokeOtherSessions?` | 200. |
| `POST /two-factor/enable` | `password` | `{ "method": "totp", "totpURI": "otpauth://...", "backupCodes": [] }` |
| `POST /two-factor/disable` | `password` | `{ "status": true }` |
| `POST /two-factor/generate-backup-codes` | `password` | `{ "status": true, "backupCodes": [] }` |
| `GET /passkey/generate-register-options`, `POST /passkey/verify-registration` | (client: `passkey.addPasskey`) | The new passkey. |
| `GET /passkey/generate-authenticate-options`, `POST /passkey/verify-authentication` | (client: `signIn.passkey`) | A session (`passkey`). |
| `GET /passkey/list-user-passkeys` | | The passkeys of the user. |
| `POST /passkey/delete-passkey`, `POST /passkey/update-passkey` | `id`, `name` | |
| `POST /phone-number/send-otp` | `phoneNumber` (E.164) | 200. It needs a session. |
| `POST /phone-number/verify` | `phoneNumber`, `code`, `updatePhoneNumber: true` | 200. It needs a session. |
| `POST /update-user` | `name` only | `{ "status": true }` |
| `POST /sign-out`, `GET /get-session` | | |

All other Better Auth endpoints give 404.

Codes that the user interface must know:

- `EMAIL_NOT_VERIFIED` (403): offer to send the verification email again.
- `ACCOUNT_UNAVAILABLE` (403): the account is suspended. It occurs only after a correct password, code or passkey.
- `SESSION_NOT_FRESH` (403): the last sign-in was more than 15 minutes ago. Ask the user to sign in again.
- `STRONG_FACTOR_REQUIRED` (403): the account has a strong factor, but this session used only a password.
  The user must sign in with the present factor before a factor changes.
- `COUNTRY_NOT_AVAILABLE` (400), `AGE_CONFIRMATION_REQUIRED` (400), `INVALID_INPUT` (400): sign-up errors.

**Setup of two-factor does not make the present session strong.** After the setup of a first factor, the user must
sign out and sign in with the new factor. Then the admin pages open. The server decides this value.
