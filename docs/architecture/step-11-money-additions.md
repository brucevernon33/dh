# Step 11: Invoices, time zones and other additions

## Invoices (rule 7.6)

- A trigger adds a row in `invoices` for each paid payment. The number starts at 1 for each country and year, and has no gap.
- The invoice keeps the seller of its date. A superadmin writes the seller on the page "Prices" of the administration.
- `GET /api/v1/me/payments/:id` gives one invoice. Only its buyer can read it. An owner and a finance member read the invoices of their organisation with `GET /api/v1/organisations/:id/payments/:paymentId`. The page prints without the menu.
- The seller text and the tax values need a check by an accountant in each country before release.

## Time zones (rule 6.7)

- `users.time_zone` is the choice of the user. Without a choice, the zone of the country applies.
- `formatDate` and `formatTime` use the zone of the request on the server. A client component gets the zone as a property.

## Warnings, credits and the free action (rules 3.4, 14.1 and 21.6)

- A moderator warns a user on the page "Users" of the administration. The user gets an email, and sees the reason on `/moderation`.
- A serious warning also removes the free action.
- The free action is one need or one referral. The specification calls the referral a "bid".
- If the requester closes the need, a free referral without a result comes back. `app.return_free_bids` does this.
- One credit is one more need or referral without a plan. An administrator gives credits. A user cannot transfer them.
- `app.spend_credit` locks the user. Thus, one credit has only one use.
- A shared link, a promotion and an agent always need a plan (rule 21.6.3).

## Country check (rules 21.3.5, 21.3.6 and 21.5.2)

- `countries.calling_code` gives the start of a phone number. After a phone verification, the database compares it with the country of the account.
- A paid message of Stripe has the country of the billing address. Razorpay tells only if a card is international (`ZZ`).
- A difference opens a row in `country_checks`. The person cannot buy a plan before the decision. A plan that is paid continues.
- An administrator keeps the country, or moves the account. The new price applies at the next renewal. An automatic renewal then stops, because its currency is different.
- To move to a new country, a person confirms a phone number of that country.
- A new country needs a calling code. Without it, there is no phone check.

## Payments of a partner (rule 24.4)

- A licensed partner can collect the money of a yearly plan. An administrator then records the payment on the page of the partner.
- The reference and the partner together are unique. The amount must be the plan price with tax.
- The ledger has the amount in `partner_payable`, because the partner owes it to the platform.
- The owner of the partner sends a list for each month. A new list replaces the old list.
- The administrator page compares the list with the records, and shows each difference.
- A refund stops the plan and reverses the ledger. The platform sends no money, because the partner gives it back.

## Income of two countries (rule 25.9)

- The commission of a referral between two countries goes to the country of the requester.
- A global superadmin can save the share of a contract in `country_shares`. Old rows stay.
- Each reward uses the share that was active when the person paid.
- The page "Income shares" is a report. The platform moves no money between countries.
