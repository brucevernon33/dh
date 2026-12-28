# Step 1: Database security

The file `packages/db/migrations/0001_security.sql` contains the rules. If this file and the migration do not agree, the migration is correct.
The tests are in `packages/db/test/security.int.test.ts`.

## Purpose

The rules in `packages/core` are the first protection. The database is the second. If a query in the code has no filter, row-level security still hides the rows of other countries and organisations.

## Roles

| Role | Use | Limits |
|---|---|---|
| `dh_owner` | Migrations and seed | Not a superuser. The API and the worker must not have its password. |
| `dh_app` | API, worker and bootstrap command | Owns no table. `NOBYPASSRLS`. Cannot change tables. |

Row-level security is enabled and forced on all tables. The policy `owner_all` lets `dh_owner` operate.

## Contexts

Each transaction of `dh_app` has one context. The setting `app.context` contains it.

| Context | How it starts | Access |
|---|---|---|
| (none) | No action | Sees no protected row. It can read `countries`. |
| `actor` | `withActor`, which calls `app.begin_actor` | The rows of one user, plus the administrator scope of that user. |
| `identity` | A connection setting, only for Better Auth | Users, sessions and sign-in data. |
| `system` | `withContext(db, 'system', ...)` | The outbox and the bootstrap command. |

`app.begin_actor` receives only the user id and the strength of the session. It reads the roles from `role_assignments`. Thus, a caller cannot supply a false role.

- A session with only a password gets no administrator scope.
- `country_developer` gets no scope, because this role must not see personal data (rule 25.6).
- A user who is not active gets no scope, and `withActor` stops with an error.
- The settings are local to the transaction. They cannot stay on a connection in the pool.

**Limit of this protection:** `dh_app` selects its own context. A person who can run any SQL as `dh_app` can select `identity` or `system`. Thus, row-level security protects against an incorrect query. It does not replace the protection against SQL injection.

**The identity pool:** `app.context` is a setting of the connection there. Do not put a transaction pooler, such as PgBouncer, between this pool and PostgreSQL.

## Access in the `actor` context

| Table | Read | Change |
|---|---|---|
| `users` | Own row, and users in the administrator scope | Administrators, in their scope, but not their own row |
| `role_assignments` | Own rows, and roles in the scope | Administrators, in their scope, but not their own roles |
| `organisations` | Members, and administrators in the scope | A new organisation starts as `unverified`. An owner asks for a check. An administrator in the scope who is not a member decides |
| `organisation_members` | Own rows, and the members of organisations that the actor can read | The person who makes an organisation becomes its owner. An owner changes and removes members. A member can only go |
| `organisation_invitations` | Owners, and the person with the verified email address | An owner adds and cancels. `app.answer_invitation` ends an invitation |
| `audit_events` | Administrators in the scope | Insert only, with the actor as the author |
| `outbox_events` | Nobody | Insert only |
| Identity tables | Nobody | Nobody |

A policy checks the scope of the country, not the exact role. For example, it does not know the difference between `moderator` and `admin`. `packages/core/access` makes that decision.

## Functions with more rights

These functions use `SECURITY DEFINER`, because they must see more than the actor. Each one has a fixed `search_path` and gives one small fact.

- `app.is_member`: the actor is a member of the organisation.
- `app.answer_invitation`: ends an open invitation for the actor, and can make the actor a member.
- `app.organisation_has_members`: prevents a claim on an old organisation.
- `app.user_rank`: the highest rank of a user. A country administrator cannot read a global role, but must not suspend that person.

## Triggers

- `audit_events` refuses update, delete and truncate for all roles.
- Only an active user can get a session. The trigger locks the user row, so a simultaneous suspension cannot leave a session.
- The owner and the strength of a session never change.
- A user who becomes inactive loses all sessions in the same transaction.
- Sign-up and strong sign-in write their audit events in the same transaction.

## Encryption of contact data (rule 15.3)

The file `packages/db/src/contact-data.ts` encrypts these columns with AES-256-GCM. The database never gets the key or the plain text.

| Column | Lookup | Reason |
|---|---|---|
| `users.email` | Equal value | Sign-in, unique address, exact search |
| `users.phone_number` | Equal value | Unique number |
| `verifications.identifier` | Equal value | Contains the phone number during a phone check |
| `verifications.value` | None | Contains the email address during a passkey registration |

Later steps added more columns. `ENCRYPTED` in `packages/db/src/contact-key.ts` is the full list.

- **Data key:** it has two random secrets. HKDF makes the cipher key and the nonce key from the first one, and the hash key from the second one.
- **Master key:** `CONTACT_DATA_KEY` has 32 bytes. It encrypts the data key (envelope encryption). The table `contact_data_keys` keeps the result. The API, the worker and the bootstrap command need the master key.
- **No data key:** then the master key encrypts the data directly. This is usual in development. The command `contact-key init` changes such a database to a wrapped key, without a change of the data. Production runs it before each start.
- **Lookup:** the nonce is a keyed hash of the column name and the text. Thus, the same text gives the same value, and `=` and unique constraints operate. A column without a lookup gets a random nonce.
- **Column name:** it is part of the authentication tag. A value from one column is not valid in a different column.
- **Checks:** the database refuses a value that does not start with `v1.`.
- **Request limits:** the key in `rate_limits` contains a keyed hash of the email address.

Limits:

- `ILIKE`, sorting and a search for a part of the text do not operate on these columns. Search and matching in step 4 must not need them.
- A person who can read the database can see the length of a value, and that two values in one column are equal.
- A person who can change the database can move a value to a different row of the same column.
- If the key is lost, nobody can read the contact data or sign in with an email address. Keep a safe copy of the key, separate from the database backups.
- `docs/DEPLOY.md` has the procedures for a key change. A new data key does not replace the hash secret, because nobody can calculate the hashes again.
- The master key comes from the environment. A key service of the host can replace it after the user selects a host.

## Rules for a new table

1. Enable and force row-level security. Add the policy `owner_all`.
2. Give `dh_app` only the necessary grants. Name the columns for an update.
3. Write one policy for each context that needs access.
4. Add the table to the `PROTECTED` list in `security.int.test.ts`.
5. Test access across countries and across organisations with direct SQL.
6. Encrypt each column that can contain contact data.
