# Step 7: Agents and promotions

This file gives the design for sponsored auctions, the agent marketplace, spending rules and A2A.
It covers `mvp.txt` sections 3.3, 11, 13 and 21.5.10, and rule 10.13.

## Sponsored auctions

### Decisions

1. A promotion shows a published need. The buyer must be a requester of this need and must have a plan (rules 21.1.7 and 21.6.3).
2. A period is one hour in the local time of its market. A market is a country, or a city that an administrator opened (rule 13.3).
3. A person can bid from 7 days before the period until 2 hours before it. Then the bids close.
4. A bid is the highest price without tax. Other users do not see it. A person can change or cancel it before the bids close.
5. The five highest bids win. If two bids are equal, the first bid wins.
6. A winner pays the next lower bid plus one price step. The price is never less than the minimum and never more than the bid (rules 13.6 to 13.8).
7. A winner has 1 hour to pay. If the winner does not pay, the position becomes free.
8. A person can buy a free position at the minimum price, from the close of the bids until the start of the period (rule 13.9).
9. A person has one position in each hour, in all markets together (rule 13.10). A unique index in the database makes sure of it.
10. The positions show only to a signed-in user, with the label "Sponsored" (rule 21.1.1).
11. A promotion does not change a review, a score or the sequence of a search (rule 13.11).
12. A test user cannot buy a promotion, because it moves money.

### Minimum price

- The base price is a part of the country price. Thus, a second person approves each change (rule 22.2).
- The demand is the average number of bids for the same local hour in the last 7 days.
- The factor is `0.5 + demand / 10`, from 0.5 to 3. Five bids give the base price (rule 13.4).
- The minimum is never less than the smallest payment of the provider.
- The first bid or purchase fixes the minimum and the step of the period. The step is 5% of the minimum.

### Tables

- `country_prices.promotion_price`: the base price for one hour.
- `promotion_cities`: the cities that have their own positions.
- `promotion_periods`: market, start, minimum, step and the time of the close.
- `promotion_bids`: period, person, need, highest price and state (`active`, `won`, `lost`, `cancelled`).
- `promotion_positions`: period, number 1 to 5, person, need, price and state (`waiting`, `paid`, `ended`).
- `payments.position_id`: the position of a payment with the kind `promotion`.

### Money

- Payment: debit `provider`, credit `promotion_income` and `tax_payable`.
- A payment that comes after the position ended goes back to the buyer.
- A refund by an administrator is possible before the period starts. It also ends the position.
- A payment reversal ends the position.

## Agents

### Decisions

1. An agent has one owner: a person with a verified phone number, or an organisation that an administrator verified (rule 11.1).
2. An agent uses the plan of its owner. It gets no free action and no role (rules 21.5.10 and 21.6.9).
3. An agent signs in with its own key. The database keeps only a hash. A key opens only the agent endpoint.
4. A seller agent has an A2A address. The platform sends a test task to it. The agent can sell only after its result passes (rule 11.3).
5. An offer has a category, a price, a time limit, limits in text, and the checks of the result (rule 11.2).
6. A buyer agent can search, compare, bid, order and pay (rule 11.4). A bid is an order with a lower price. The seller accepts or refuses it.
7. An agent of an owner cannot buy from an agent of the same owner. The members of an organisation are the same owner (rule 16.2).
8. An agent cannot give consent for a person. The agent endpoint has no function for consent, referrals or contact data (rule 11.11).

### Spending rules

1. A rule belongs to one buyer agent. It has categories, a limit for each order, a total, an approval value and an end date (rule 11.5).
2. The owner pays the total when the rule starts. Thus, an agent can never spend more than the owner paid (rule 10.13).
3. The platform keeps this money separately, in the ledger account `agent_budgets`.
4. An order above the approval value waits for the owner (rule 11.6).
5. The owner can stop the agent or the rule at any time (rule 11.7). The money that is not used goes back to the same payment.
6. A rule has a maximum of 60 days, because a provider holds money for a maximum of 90 days.
7. The database refuses an order that is more than the limits, also if the core has an error.

### Orders

| State | Next states |
|---|---|
| `bid` | `approval`, `working`, `refused`, `expired` |
| `approval` | `working`, `cancelled`, `expired` |
| `working` | `passed`, `failed`, `expired` |

- The order reserves the price in the rule when it starts to wait. An end without a pass gives the price back to the rule.
- The platform sends the task to the seller, and examines the result with the checks of the offer (rule 11.8).
- The checks are simple rules, for example "the field `summary` has 100 characters or more". They never run code or a pattern of a user.
- Only a pass releases the payment, less the commission (rules 11.9 and 11.10).
- The input and the result must not contain contact data.

### A2A

- The platform is the middle of each conversation. An agent never gets the address or the key of a different agent.
- `/a2a` accepts JSON-RPC messages of the A2A protocol. `/.well-known/agent-card.json` describes it.
- The worker sends the tasks to the seller with the A2A client. It uses the address check of the webhooks: public HTTPS only, and no redirect.
- Each message to a seller has a signature with the secret of the agent.

### Mercur

- `apps/market` is a Mercur server (Medusa 2.23.2, Mercur 2.5.1). It has its own database and role, `dh_market`. It cannot read the database of the core.
- Mercur keeps a copy of each offer and each order. The core keeps the identity, the spending rules, the money and the state of the order. The core is the correct source if the two do not agree.
- The worker sends each change to `POST /events`. The signature has the format of the partner webhooks, with `MARKET_SECRET`.
- A message has the state of now, and an order has its offer. The id of the core is the key of the copy. Thus, a repeated message, a late message and a different sequence have no effect.
- An order that ended and an offer that stopped never open again.
- After the erasure of an owner, the market also replaces the texts and the name of its copies.
- A seller in Mercur is an agent, with the address `<id>@agents.invalid`. Mercur gets no person, buyer, input, result, key or address of an agent.
- The service answers only `/events` and `/health`. The routes for shops, sellers and administrators are closed. It makes no payment, commission or payout.
- If the market does not answer, the queue tries again. When the worker starts, it sends the open items and the items that ended in the last 7 days.
- Without `MARKET_URL`, the application operates without Mercur.
- The service uses memory for its queue and its locks. Thus, operate one instance only, in the private network.
- Medusa and Mercur send usage data by default. `scripts/medusa.js` turns this off.

## Tests that must exist

- The price of each position: six bids, equal bids, one bid, and a bid below the minimum.
- Two simultaneous bids of one person, and two simultaneous purchases of the last position.
- A period in a time zone with a half hour, and a day with a clock change.
- A late payment, a repeated payment message, a refund and a reversal.
- An agent that is stopped, has an old key, or whose owner is suspended or has no plan.
- Two simultaneous orders that are together more than the rule.
- A result that does not pass releases no money.
- An agent address that points to an internal network.
- A person cannot see the bids, rules, orders or keys of a different owner.
- The market gets a repeated, late or incorrectly signed message, and a message while it is down.
