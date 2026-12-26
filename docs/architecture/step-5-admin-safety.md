# Step 5: Admin and safety

This file gives the design for reports, moderation, deletion, privacy requests and sign-up checks.
It covers `mvp.txt` sections 3.4 to 3.7, 15.10, 16, 17, 21.4 and rules 12.6, 21.5.6, 21.5.7 and 21.6.7.

## Decisions

1. One table, `removals`, records each hidden or deleted item. A database trigger applies the record to the item. Thus, no code path can hide an item without a record.
2. An item can have one active removal. A deletion replaces a hidden state.
3. A moderator can hide and restore needs and reviews. Only a superadmin can delete (rules 17.2 to 17.4).
4. A deleted item is hidden immediately. A superadmin can restore it for 30 days (rules 17.5 and 17.6).
5. After 30 days, the worker erases the item only if a second superadmin approved the erasure (rule 17.9). Without an approval, the item stays hidden and the panel shows it.
6. A privacy request or illegal content can cause an earlier erasure. It also needs the second approval (rule 17.7).
7. Erasure replaces personal data and text with fixed values. The row stays, because money and audit records refer to it (rule 17.8).
8. Nobody decides about their own item, their own appeal or their own request. A person who removed an item does not decide the appeal against it.
9. The sign-up check has one interface, `NetworkCheck`. This step has the adapters `none` and `test`. A true VPN service needs an account and a key from the user.
10. The platform keeps a keyed hash of the IP address, not the address, for the count of accounts.

## Tables

- `reports`: reporter, item, reason, text, state, decision and administrator. One open report for each person and item.
- `removals`: item, type (`hidden` or `deleted`), reason, person, time of erasure, end, request for erasure and approval.
- `appeals`: removal, person, reason, decision and administrator. Step 4 has `review_appeals` for reviews.
- `privacy_requests`: person, type (`correct` or `delete`), text, state and result. An export needs no request: the person downloads the data immediately.
- `sign_ups`: person, keyed hash of the IP address, result of the network check and state of the manual check. A row without a person is a reservation. It ends after 10 minutes.
- `network_exceptions`: keyed hash of the IP address, highest number of accounts, reason and administrator.

## Permissions

| Permission | Moderator | Admin | Country superadmin | Global superadmin |
|---|---|---|---|---|
| Read reports, hide and restore | yes | yes | in the country | yes |
| Decide appeals | no | yes | in the country | yes |
| Delete, and approve an erasure | no | no | in the country | yes |
| Privacy requests | no | no | in the country | yes |
| Sign-up checks and exceptions | no | yes | in the country | yes |

## Sign-up

- A maximum of five accounts can sign up from one IP address (rule 21.4.2). A deleted account counts for 30 days (rule 21.5.6).
- An exception changes the maximum for one address (rule 21.4.4).
- A detected VPN, proxy or Tor network stops the sign-up. The person can ask for a manual check (rules 21.4.1 and 21.4.3).
- If the check fails, the account waits for a later check (rule 21.5.12).

- Before the account exists, `app.reserve_sign_up` counts and reserves in one lock. A trigger on `users` connects the reservation.
- A trigger on `sessions` refuses a session for an account that waits or that is refused.
- An IPv6 address counts with its network of 64 bits.
- `AUTH_RATE_LIMIT=off` also stops the count. Production refuses that value.
- `NETWORK_CHECK=test` blocks `203.0.113.0/24` and does not answer for `198.51.100.0/24`. Production refuses it.

## Rewards on hold

- A reward goes on hold after a payment reversal, or if the payer and the referrer signed up from one address (rules 16.2 and 16.4). An address with an exception does not cause this.
- An administrator with `payments.manage` releases it on `/admin/rewards`. Nobody releases their own reward.

## Pages

- Members: a report button on needs, reviews and profiles, `/moderation` (removed items and appeals) and `/my-data`.
- Administrators: `/admin/reports`, `/admin/removals`, `/admin/appeals`, `/admin/sign-ups`, `/admin/privacy` and `/admin/rewards`.

## Tests that must exist

- A hidden need does not show in the search, also if the index contains it.
- A moderator cannot delete, and a country superadmin cannot act in a different country.
- One person cannot request and also approve an erasure.
- An erasure before 30 days needs a privacy request or illegal content.
- After an erasure, the ledger and the audit log stay.
- Six simultaneous sign-ups from one address make five accounts.

## Not in this step

- Reports about agents and promotions: step 7.
- Fraud checks of devices and payment methods: they need a true payment provider (task 13).
