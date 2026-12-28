# Step 11: Invoices, time zones and other additions

## Invoices (rule 7.6)

- A trigger adds a row in `invoices` for each paid payment. The number starts at 1 for each country and year, and has no gap.
- The invoice keeps the seller of its date. A superadmin writes the seller on the page "Prices" of the administration.
- `GET /api/v1/me/payments/:id` gives one invoice. Only its buyer can read it. The page prints without the menu.
- The seller text and the tax values need a check by an accountant in each country before release.

## Time zones (rule 6.7)

- `users.time_zone` is the choice of the user. Without a choice, the zone of the country applies.
- `formatDate` and `formatTime` use the zone of the request on the server. A client component gets the zone as a property.
