# Step 3: Money

This file gives the data model, rules and interfaces for prices, plans, payments, rewards, refunds and payouts.
It covers `mvp.txt` sections 7, 8, 21.1 to 21.3, 21.5.3 to 21.5.5, 21.6, 22, 24 and rules 2.13, 2.14, 2.17 and 19.3.

## Decisions

1. The core uses one `PaymentProvider` interface. The `test` adapter moves no money, and production refuses it. `stripe.ts` and `razorpay.ts` are the true adapters. `providers.ts` selects one for each country (rule 24.1).
2. The requester pays when they accept a referral: the fee for acceptance and the fee for success together. The platform holds the money. Thus, "pays at the start" is the time of acceptance.
3. Only a paid payment can change a referral to `accepted`. The database applies this rule. Thus, the contact data stays hidden until the payment arrives (rules 7.2 and 7.3).
4. Only the `system` context can write money tables. A function of the core first examines the actor, then changes the context in the same transaction.
5. Each money movement is a balanced set of ledger entries. The database refuses a set that does not add to zero, and refuses each change of an entry.
6. A plan belongs to one person. Thus, each member of an organisation who posts or refers needs a plan (rule 21.5.9).
7. A plan renews automatically only if the person permits it at a payment (rule 24.2). If not, the person gets a reminder and pays again.

## Tables

- `country_prices`: plan price, commission, tax, start time, state, reason, person who proposed it and person who approved it. The current price is the newest approved price that started.
- `countries` gets the lowest and highest plan price, the provider minimum and the switch for the free action.
- `subscriptions`: person, start, end, payment and the time of a stop.
- `free_actions`: one row for each person. It has a keyed hash of the email address and phone number, so a new account does not get a second free action.
- `payments`: payer, type (`plan` or `reward`), amount, tax, currency, state, provider and provider reference.
- `provider_events`: the events that the core completed. A repeated event has no effect (rule 19.3).
- `rewards`: referral, type (`accepted` or `success`), amount, commission, state and hold.
- `refunds` and `payouts`: amount, state and provider reference.
- `plan_renewals`: the consent of a person, the charge that saved the payment method, the highest amount and the next attempt.
- `payout_accounts`: the account of a person at a provider. The bank data stay at the provider.
- `ledger_entries`: transaction, account, person, amount and currency. A positive amount is a debit.

All amounts are whole numbers in the smallest unit of the currency. Commission and tax are in basis points. The core rounds down.

## Plans and the free action

- A plan operates for one year. A renewal starts at the end of the current year. It is possible in the last 30 days.
- After the end, the person has 3 more days (rule 21.5.3).
- A plan is necessary to send a need to other people, to send a referral and to get a referral link. A candidate needs no plan.
- The free action is one need. A returned need can go again without a second action (rule 21.6.5).
- The price does not change during a paid year, because the payment is complete.

## Automatic renewal

- The person selects it before the payment. The page shows the highest amount for each year.
- The worker charges one day before the end, then one time each day until 3 days after the end (rule 21.5.3).
- The payment row comes before the call. After an error, the next call has the same idempotency key for 20 hours.
- A higher price, a different provider or a different currency ends the consent. The person gets an email, and pays nothing.
- The person can stop the renewal at any time (rule 24.3). A refund or a reversal of the plan stops it too.
- Stripe in India needs a mandate of the bank, which is not built. Razorpay has no renewal. There, the page does not offer it.

## Payout accounts

- With Stripe, the person makes an Express account on the page of Stripe. The worker then sends a transfer to it.
- The core asks Stripe for the state when the person opens the earnings page. A payout request needs an account that is ready.
- Stripe in India and Razorpay cannot pay a person yet. The rewards stay available.
- Stripe permits a transfer only between some regions. A refused transfer stays `pending` and causes an error in the log.
- The erasure of a person removes both rows. An administrator must remove the data at the provider.

## Payment states

`pending` → `paid`, `failed` or `expired`. `paid` → `refunded` or `reversed`. `refunded` → `reversed`.

- A checkout is valid for one hour. A second request for the same subject gives the same checkout.
- If money arrives after the end of the checkout, the core still uses it if this is possible.
- If the core cannot use the money, it refunds the full amount. Examples: a duplicate, removed consent, or a referral that expired.
- An event with a different amount or currency has no effect and causes an error in the log.
- A reversal before the paid event causes an error, and the provider sends it again.
- A reversal stops each refund that did not go out, because the person already has the money.
- A reversal stops the plan, and puts a hold on the rewards and the payouts of the payment.

## Stripe and Razorpay

- Stripe uses a Checkout Session, and Razorpay uses a payment link. The platform never gets card data.
- The id of the payment is the idempotency key. Razorpay refuses a second link for one payment, so the adapter then looks for the first link.
- Only a message with a correct signature changes a payment. Stripe messages older than 5 minutes are refused.
- `payments.charge_ref` is the charge at the provider. A refund uses it, and a dispute message has only this value.
- A checkout at the provider stays open for one hour, also if the payment ends earlier. The core gives late money back.
- The tests use simulated answers. A test with true test accounts is necessary before release. It must also confirm the search of a payment link by `reference_id`.

## Reward states

`held` → `available` or `refunded`. `available` → `paid`.

| Reward | Released | Refunded |
|---|---|---|
| `accepted` | 7 days after acceptance | A dispute in these 7 days has a decision for the requester |
| `success` | 7 days after success | 30 days after a rejection without a dispute, or 80 days after acceptance without a result |

- Stripe documents a limit for held money: 2 years in the USA, 10 days in Thailand and 90 days in most other countries. Razorpay publishes no limit. Each provider must still confirm its limit.
- The user selected the rule of 80 days on 2026-12-29. Both parties get an email after 60 days and after 75 days.
- A success after the refund gives no reward.
- A dispute, or a success or a rejection near day 80, can hold the money for longer than 80 days. Decide the disputes quickly.

- An open dispute or a hold stops each change. After a decision, the reward changes immediately.
- For a successful referral, a dispute is possible for 7 days.
- The referrer gets the amount less the commission. The commission is the value at the time of payment.
- The referrer asks for a payout of all available rewards in one currency. An administrator can hold it (rule 16.4).
- The worker sends refunds and payouts to the provider. The id of the row is the idempotency key.

## Ledger accounts

| Movement | Debit | Credit |
|---|---|---|
| Plan payment | `provider` | `plan_income`, `tax_payable` |
| Reward payment, or money that the core cannot use | `provider` | `held_rewards` |
| Release | `held_rewards` | `referrer_payable`, `commission_income` |
| Refund of a reward | `held_rewards` | `refund_payable` |
| Refund of a plan | `plan_income`, `tax_payable` | `refund_payable` |
| Refund sent | `refund_payable` | `provider` |
| Payout asked | `referrer_payable` | `payout_payable` |
| Payout sent | `payout_payable` | `provider` |
| Reversal | `reversals` | `provider` |

## Prices

- A superadmin proposes a price with a start time and a reason. A second superadmin approves it.
- The price must be between the limits of the country and not less than the minimum of the provider.
- Only a global superadmin changes the limits.
- A person can cancel a price before it starts. To reverse a price, propose the old one.

- A price level has a number of paid users and a price. When a country reaches it, the worker proposes the price one time (rules 23.1 to 23.4).
- A renewal keeps the old price for 34 days after a higher price starts (rule 23.6). Thus, the reminder comes 30 days before a higher price.
- The administrators change the refund rules, the free action and the limits in the settings of a country (rules 21.6.10, 22.6 and 24.5).

## Completed trades

- `app.completed_trades` gives paid referrals with success and passed agent sales (rule 21.1.6).
- It gives the category, country, date and a price range. The steps are 1, 2, 5 and 10. It gives no names and no title (rule 21.1.9).

## HTTP API

- `GET /api/v1/trades`, `GET /api/v1/admin/prices/overview`.
- `PUT /api/v1/admin/countries/:code/price-levels`, `/settings`.

- `GET /api/v1/prices`: public.
- `GET /api/v1/me/plan`, `POST /api/v1/me/plan/checkout` (`renews`: consent to renewal), `POST /api/v1/me/plan/stop-renewal`.
- `GET /api/v1/me/payout-accounts`, `POST /api/v1/me/payout-accounts/:provider/open`.
- `POST /api/v1/referrals/:id/accept` gives a checkout.
- `GET /api/v1/me/payments`, `GET /api/v1/me/rewards`, `GET /api/v1/me/earnings`, `GET|POST /api/v1/me/payouts`.
- `POST /api/v1/webhooks/payments/:provider`: no session and no origin check. The signature is necessary.
- `GET|POST /api/v1/test-checkout/:id`: only with the test adapter.
- `GET|POST /api/v1/admin/prices`, `POST /api/v1/admin/prices/:id/approve`, `/cancel`.
- `GET /api/v1/admin/payments`, `POST /api/v1/admin/payments/:id/refund`.
- `GET /api/v1/admin/payouts`, `POST /api/v1/admin/payouts/:id/hold`, `/release`.

## Known limit

A requester can reject a referral before the payment. Then the platform holds no money.
If a dispute supports the referrer, the state changes to `successful`, but there is no reward.

## Not in this step

- Payouts and automatic renewal in India: they need Razorpay Route or a mandate of the bank (task 13).
- Different countries of phone number and payment method (rule 21.3.6): task 25.
- The tax values are examples. An accountant must confirm them for each country before release.
