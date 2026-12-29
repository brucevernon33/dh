# Step 2: Referral core

This file gives the data model, rules and interfaces for needs, referral links, consent, referral states and disputes.
It covers `mvp.txt` sections 2, 5 and 7, and rules 4.6, 10.12, 21.1.5, 21.2.3 and 21.5.8.

## Decisions

1. The candidate data is in its own table. The requester can read it only after consent and acceptance (rules 2.5 and 7.4). Row-level security applies this rule, not only the code.
2. Only the candidate can give consent. The database refuses `consented` from all other contexts (rule 10.12).
3. A person who opens a consent link must confirm a code from their email. The link has an end date (rule 21.5.8).
4. The worker sends the messages from the outbox events. The API sends only the consent code.
5. The same error answers a duplicate and a protected person. Thus, a referrer cannot learn who referred a person.
6. Step 3 adds payment. Until then, the requester confirms the payment duty with a statement, and `payment_confirmed_at` keeps the time.
7. Step 3 adds the paid plan and the free action (rules 21.1.7 and 21.6). Until then, each verified user can post and refer.

## Tables

- `needs`: author, optional organisation, type, title, description, category, country, city, remote, reward type, fees in minor units, currency, success conditions, end date, protection days, status.
- `referral_links`: one row for each referrer and need, with a random code of 128 bits.
- `referrals`: need, referrer, status, source (`direct` or `link`), keyed hash of the candidate email, keyed hash of the consent token, end dates, reason.
- `referral_candidates`: name, email and phone number, encrypted with AES-256-GCM.
- `consent_codes`: keyed hash of the code, end date and number of attempts.
- `disputes`: referral, person who opened it, reason, result and decision text.
- `event_deliveries`: the outbox events that a consumer completed.

## Need states

`draft` → `published` for an individual. `draft` → `pending_approval` → `published` for an organisation (rule 4.6).
An approver can return a need to `draft` with a reason. The requester can move each state to `closed`.

- Owner, admin, poster and approver of the organisation can see its needs. Owner, admin and poster can write them. Owner, admin and approver can approve them.
- Title, description, category, city and conditions must not contain contact data (rule 5.7).
- A need accepts referrals only while it is `published` and before its end date.

## Referral states

| From | To | Who |
|---|---|---|
| (new) | `sent` | Referrer |
| (new) | `consented` | Candidate, through a referral link after sign-in |
| `sent` | `consented`, `rejected` | Candidate, with the code |
| `sent`, `consented` | `expired` | System, after 14 days without an answer of the candidate, or 30 days without an answer of the requester |
| `consented` | `accepted`, `rejected` | Requester |
| `accepted` | `in_progress`, `successful`, `rejected` | Requester |
| `in_progress` | `successful`, `rejected` | Requester |
| `consented`, `accepted`, `in_progress` | `rejected` | Candidate, who removes consent |
| `accepted`, `in_progress`, `rejected`, `successful` | `successful`, `rejected` | Administrator, who decides a dispute |

- A database trigger refuses all other changes.
- A rejection by the requester needs a reason (rule 2.10).
- After the candidate removes consent, the requester cannot read the candidate data, also if the referral is `successful`.
- An open dispute stops all changes by the requester.

## Duplicate, self and protection rules

- One candidate has one referral for each need. An expired referral does not count. A unique index applies this rule to simultaneous requests.
- The protection period starts when the referral is sent. The default is 180 days. During this time, a different referrer cannot refer the same person to the same requester.
- A referral that the person refused gives no protection.
- A referrer can send 20 referrals in 24 hours, because each one sends an email.
- A lock on the hash of the candidate puts simultaneous first referrals in sequence.
- The referrer cannot be the author, a member of the organisation of the need, or the candidate. The candidate cannot be the author.

## Disputes

- The referrer or the requester can open one dispute for each referral, after the decision of the requester. The time limit is 30 days after the last state change.
- While an accepted referral has no result, a dispute is possible for 80 days after the acceptance. Then the hold of the money ends.
- An administrator with `disputes.resolve` in the country of the need decides for the requester or the referrer. The decision changes the referral to `rejected` or `successful`.

## HTTP API

All endpoints need a session, except the consent endpoints.

- `GET /api/v1/needs?type&country&remote&cursor&limit`, `GET /api/v1/needs/:id`, `GET /api/v1/me/needs`.
- `POST /api/v1/needs`, `PUT /api/v1/needs/:id`.
- `POST /api/v1/needs/:id/submit`, `/approve`, `/return`, `/close`, `/link`.
- `POST|GET /api/v1/needs/:id/referrals`, `GET /api/v1/me/referrals`, `GET /api/v1/referrals/:id`.
- `POST /api/v1/referrals/:id/accept`, `/start`, `/succeed`, `/reject`, `/dispute`, `/remove-consent`.
- `GET /api/v1/links/:code`, `POST /api/v1/links/:code/respond`.
- `GET /api/v1/consent/:token`, `POST /api/v1/consent/:token/code`, `POST /api/v1/consent/:token`. No session.
- `GET /api/v1/admin/disputes`, `POST /api/v1/admin/disputes/:id/resolve`.

## Not in this step

- Matching (2.8) and search with words: step 4.
- An opportunity without a need (2.3): step 4, with leads in search.
- Payments, plans, free action and earnings (2.14, 2.17): step 3.
- Invitations for organisation members: step 8. The first member is the owner.

## Worker

- The worker moves the outbox events to the `domain-events` queue, and reads that queue. `notifications.deliver` sends the emails of an event one time for each recipient.
- If the mail server fails, the queue tries the event again. The log contains no address.
- The worker closes old referrals one time each minute.
- The worker needs `CONTACT_DATA_KEY`, `SMTP_URL`, `MAIL_FROM` and `APP_URL`.
- The API log replaces the consent token and the link code with `[token]`.
