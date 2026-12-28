# Step 11: Invoices, time zones and other additions

## Invoices (rule 7.6)

- A trigger adds a row in `invoices` for each paid payment. The number starts at 1 for each country and year, and has no gap.
- The invoice keeps the seller of its date. A superadmin writes the seller on the page "Prices" of the administration.
- `GET /api/v1/me/payments/:id` gives one invoice. Only its buyer can read it. The page prints without the menu.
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
