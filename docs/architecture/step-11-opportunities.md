# Opportunities before a need

Rules 2.3 and 5.4 to 5.6. The code is in `packages/core/src/opportunities`.

## Flow

1. A referrer with a plan sends an opportunity. It is about one person, or about no person.
2. If it is about a person, it stays hidden. The worker sends a consent link to this person.
3. The person reads the text on the page and confirms the decision with a code from an email.
4. After the consent, the opportunity is public. The public text has no name and no contact data.
5. A requester asks for it with a published need.
6. The referrer accepts or refuses. An accepted request makes a usual referral for that need.
7. The person gives a second consent, for this need. Only then can the requester get the data.

## Related opportunities

The page of an open need shows a maximum of three opportunities to its requester (`listRelated`). They are in the same country, and have the same category or almost the same title. The list does not contain:

- opportunities of the requester or of a member of the organisation of the need
- opportunities for which this need has a request that the actor can see

## Safety

- The database keeps the name and the email as encrypted text in `opportunity_candidates`. Only the author reads this row.
- A stop deletes this row. A stop occurs after a refusal, a removal of the consent, the last day, or 14 days without an answer.
- An accepted request locks the opportunity. Thus, a removal of the consent and a new referral cannot occur together.
- A person can send a maximum of 20 opportunities and 20 requests in one day.
- Members can report an opportunity. Moderators can hide, delete and restore it.
- An account of a test partner cannot send or see opportunities.
