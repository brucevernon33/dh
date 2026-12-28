# Step 4: Discovery

This file gives the design for search, places, saved searches, the assistant, reviews and scores.
It covers `mvp.txt` sections 6, 9 and 12, and rules 20.4, 20.7, 20.8, 20.10 and 20.15.

## Decisions

1. PostgreSQL stays the true record. The index gives only the identifiers of needs (rule 20.7).
2. The API reads each found need again with row-level security. Thus, a closed or hidden need cannot show from an old index (rule 20.10).
3. One interface `SearchIndex` has two adapters: `database` and `meilisearch`. `database` is the default for local work and tests.
4. A place comes from the table `places`. A need keeps its city and locality, but no home address (rule 6.6).
5. The distance uses the center of the city. The page tells this to the user.
6. The assistant proposes text. Only a person can save or publish it (rule 9.5).
7. A filter removes email addresses and phone numbers before each call to a model (rule 9.6). No code path gives candidate data to the assistant.
8. The administrator selects the AI provider and model. The keys stay in the environment, and the database does not contain them.
9. A review needs a paid referral with a final result. The database applies this rule (rule 12.1).

## Tables

- `places`: country, state, city, point and time zone. The seed contains large cities of India and the USA.
- `needs`: new columns `place_id` and `locality`. An index for text search uses the title, category and description.
- `saved_searches`: person, name, filters, alert setting and time of the last alert.
- `reviews`: referral, writer, subject (person or organisation), stars, text, reply and state.
- `review_appeals`: review, person, reason, decision and administrator.
- `scores`: subject, completed results, successful results, mean stars and rank value.
- `ai_settings`: country or global, provider, model, endpoint and state.

## Search

- Filters: words, type, category, reward, date, success score, country, state, city, distance and remote.
- The order is relevance, then the newest. Without words, the order is the newest.
- The worker updates the index from the events `need.published` and `need.closed`. The target is less than 10 seconds (rule 20.8).
- A normal question goes to the assistant, which changes it into filters. If no AI provider is set, the question operates as words.
- If the index does not answer, the API uses the `database` adapter.
- Each person can do 60 searches in one minute (rule 16.3).

## Saved searches

- A person can keep 20 saved searches.
- At `need.published`, the worker compares the need with the saved searches and sends one alert for each need and person.
- A person gets no alert for their own need, or for a need of their organisation. A maximum of 10 alerts go to one person in one day.

## Scores

- The platform keeps separate scores for individuals and organisations (rule 12.2). Step 7 adds agents.
- The rank value is the lower limit of the Wilson interval of the success rate. Thus, one or two good results cannot give a top rank (rule 12.4).
- A profile with less than five completed results shows "New" (rule 12.5).
- A referral counts when it is `successful`, or `rejected` after a paid acceptance. An open dispute stops the count.

## Tests that must exist

- A closed need does not show, also if the index still contains it.
- The distance, state, city, remote and score filters.
- One alert for each need, also if the event repeats.
- Contact data in a text does not go to the model.
- A person who is not a party, or an unpaid referral, cannot have a review.
- Four results show "New", and two perfect results rank below twenty good results.

## Not in this step

- Deletion and moderation of reviews: step 5.
- Embeddings for matching: they need an AI provider. Text similarity finds duplicates until then.
- Scores and matches for agents: step 7.
