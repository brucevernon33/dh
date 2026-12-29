# Deployment

All services operate on one Linux server with Docker. The images are also usable on a different container host.

## What you need

1. A server with 4 CPU cores, 8 GB of memory and 80 GB of disk.
2. A domain name. Its DNS record must have the address of the server.
3. Open ports 80 and 443. Close all other ports, but keep SSH for your own address.
4. An SMTP service.

## Start from a release package

A release package contains the finished images. The server needs Docker with Compose, but not the source code. The package operates only on the processor type in its name (`amd64` or `arm64`).

1. Copy `dh-<version>-amd64.tar` and its `.sha256` file to the server.
2. Run `sha256sum -c dh-<version>-amd64.tar.sha256`, then `tar -xf dh-<version>-amd64.tar` and `cd dh`.
3. Run `bash deploy.sh <domain>`. It makes `.env.production` with a new value for each secret.
4. Save a copy of `CONTACT_DATA_KEY` and `BACKUP_KEY` in a different safe place.
5. Set `SMTP_URL`, `MAIL_FROM` and the other keys that you have in `.env.production`.
6. Run `bash deploy.sh` again. It loads the images, tests the keys and starts the application.
7. Do steps 6 to 8 of "First start".

For an update, extract the new package in the same place, then run `bash deploy.sh`. It saves the databases first. The archive does not change `.env.production` or `backups/`.

To make a package, commit the changes and run `bash docker/make-release.sh`. The result is in `release/`. The build needs approximately 15 GB of free disk.

The `dhc` commands in this guide need the alias of "First start". With a package, do not use `dhc build`.

## First start

1. Get the code: `git clone <repository>`.
2. Run `bash docker/setup-production.sh <domain>`. It makes `.env.production` with a new value for each secret.
3. Save a copy of `CONTACT_DATA_KEY` and `BACKUP_KEY` in a different safe place. Without the first key, nobody can sign in and nobody can read the contact data.
4. Put `SMTP_URL`, `MAIL_FROM` and the other keys that you have in `.env.production`.
5. Build, test the keys, and start:

   ```sh
   alias dhc='docker compose -f docker-compose.production.yml --env-file .env.production'
   dhc build
   dhc run --rm --no-deps api node dist/cli/check-keys.js
   dhc up -d --wait
   ```

6. Open the domain and sign up.
7. Make the first superadmin: `dhc exec api node dist/cli/bootstrap.js --email <email>`.
8. Do the steps of "Settings of each country".

The migrations operate before each start of the API. Caddy gets the TLS certificate automatically.

## Test the keys

`dhc run --rm --no-deps api node dist/cli/check-keys.js` tests the keys of `.env.production`. It sends no message and moves no money.

- `ERROR`: the app cannot use this service. Correct the value or the webhook, then do the test again.
- `WARNING`: the service is off, uses a test key, or needs an examination by you.
- The test cannot compare `STRIPE_WEBHOOK_SECRET` and `RAZORPAY_WEBHOOK_SECRET` with the provider. Make one payment to test them.
- Run `dhc up -d --wait` after each change of `.env.production`.

## Legal texts

1. Let a lawyer examine the pages `/terms`, `/privacy` and `/rules`. The text is in `apps/web/src/app/(public)`.
2. Set the `LEGAL_*` values in `.env.production`. They replace the text in [BRACKETS].
3. Set `LEGAL_APPROVED=yes` after the approval. Then the pages do not show "Draft".

## Update

1. Make a backup: `dhc exec backup bash /scripts/backup.sh`.
2. Get the new code, then run `dhc build` and `dhc up -d --wait`.

If the update fails, start the images of the old version. A migration does not go back. Thus, restore the backup if the old version cannot use the new tables.

## Backup and restoration

- The service `backup` saves the databases each day in `backups/`, and keeps the files for 14 days.
- `BACKUP_KEY` encrypts each file with AES-256. Keep a copy of the key away from the server. Without it, nobody can restore a backup.
- If you change this key, keep the old key until you delete its files. Give it to a restore with `dhc exec -e BACKUP_KEY=<old key> backup ...`.
- Copy this folder to a different place each day. A backup on the same server does not help if the server is lost.
- Restore to a new database, and examine it before you use it:

  ```sh
  dhc exec backup bash /scripts/restore.sh /backups/<file> dh_restored
  ```

- Do this test each month.

## Change the keys of the contact data

`CONTACT_DATA_KEY` is the master key. It opens the data key, which is in the database. The data key encrypts the contact data. Make a backup before each change. Define this first:

```sh
key() { dhc run --rm "${@:2}" migrate node node_modules/@dh/db/dist/cli/contact-key.js "$1"; }
```

To change the master key, for example each year or when a person with access leaves:

1. Make a new key: `NEW=$(openssl rand -base64 32)`. Save it in a safe place.
2. Run `key change-master -e CONTACT_DATA_NEW_KEY="$NEW"`.
3. Put the new key in `.env.production`, then run `dhc up -d --wait`.

If a person possibly got the master key and also a copy of the database, change the data key too:

1. Run `dhc stop api worker`. The application is not available during the change.
2. Run `key change-data`. It changes all values in one transaction. If it fails, nothing changes.
3. Change the master key with the steps above.

- An old backup needs the master key of its date. Keep the old key until you delete that backup.
- A data key change does not replace the secret for keyed hashes. Then also replace client secrets and agent keys.
- When you select a host, keep the master key in its secret store and not in a file.

## Payments

Without a provider, a person sees that payments are not available. To turn payments on:

1. Put the keys of the provider in `.env.production`. `docker/production.env.example` shows the names.
2. Set `PAYMENT_PROVIDER` for all countries. Set `PAYMENT_COUNTRIES` for a country with a different provider.
3. Add a webhook in the dashboard of the provider, with these data:

| Provider | Address | Events |
|---|---|---|
| Stripe | `https://<domain>/api/v1/webhooks/payments/stripe` | `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `charge.dispute.funds_withdrawn`, `payment_intent.succeeded`, `payment_intent.payment_failed` |
| Razorpay | `https://<domain>/api/v1/webhooks/payments/razorpay` | `payment_link.paid`, `payment.dispute.lost` |

- Use test keys first. After each change of the keys, test them (see "Test the keys").
- Do not remove a provider while it has refunds that are not sent.
- For payouts with Stripe, turn on Connect in its dashboard. Payouts in India and with Razorpay do not operate yet. The money stays in the account of the person.
- A dispute about a part of a payment causes an error in the log. An administrator must examine it.
- If a bank gives money back after a dispute, no message changes the payment. An administrator must examine it.

## Phone checks

1. Make an API key in the console of Twilio. Put its values in `.env.production` with `SMS_ADAPTER=twilio`.
2. Set `TWILIO_SENDER` to a phone number, a sender name or a messaging service.
3. Permit only the countries that you use, in the settings of Twilio. This prevents false costs.

For India, an own sender name needs a registration of your company in a DLT portal. Without it, Twilio uses a random number as the sender.

## Monitoring

| Check | Meaning |
|---|---|
| `https://<domain>/api/health/ready` | The API and its database operate |
| `dhc ps` | The state of each service |
| `dhc logs --since 1h api worker` | The logs, as JSON without contact data |

- Use an external service to call the first address each minute, and to send you an alert.
- For measures, set `METRICS_TOKEN` (`openssl rand -hex 32`). A Prometheus tool then reads `https://<domain>/api/metrics` with this bearer token.
- Set an alert if `dh_queue_age_seconds` of `events` is more than 300, or if `dh_refused_requests_total` increases.
- Set an alert for a disk that is more than 80% full.
- This query shows events that failed many times. The answer must be 0:

  ```sh
  dhc exec postgres psql -U postgres -d dh -c "select count(*) from pgboss.job where name = 'domain-events-failed'"
  ```

## Settings of each country

A global superadmin does these steps on the administrator pages before the first payment:

1. Set the price, the tax and the lowest and highest price of the country.
2. Write the seller text of the invoices: company name, address and tax number.
3. Examine the calling code. Without it, the platform does not compare the phone number with the country.
4. Set the refund rules.
5. Look at "Country checks" each day. A person with an open check cannot buy a plan.

## Limits of this release

- The load test ran only on a development computer, with and without Meilisearch. Do it again on the server before a public release.
- Payments are off until you set a provider. Thus, nobody can buy a plan, a promotion or a spending rule.
- Phone checks are off until you set an SMS service. Thus, nobody can add an agent.
- The check for a VPN is off until you select a service.
- One server has no reserve. For more users, move PostgreSQL to a managed service first.
- Operate one `market` instance only.
