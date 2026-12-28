# Second comparison with `mvp.txt`

On 2026-12-28 the rules were compared with the code a second time. This page shows the corrections and the known differences.

## Corrections

- **Backups (15.9):** `BACKUP_KEY` encrypts each backup file with AES-256. A restore with a wrong key stops before it makes a database.
- **Transfer (15.1 and 15.2):** Caddy permits TLS 1.3 only. It uses the key exchange X25519MLKEM768 if the browser supports it.
- **Reports about agents (17.1):** a member can report an agent on the page of the offers. The report closes when a superadmin stops the agent.
- **Views of contact data (21.5.11):** the database records each requester who sees the contact data of a referral. The referrer and the referred person see the first time.
- **Opportunities (2.3):** if an opportunity stops, its open requests become `refused`. Each requester gets one message.
- **Moderation:** a moderator can hide an opportunity on the page of the reports.

A view of contact data has no name and no contact data. `app.save_contact_views` ignores a referral that the person cannot read.

## Known differences

| Rule | State |
|---|---|
| 18.4 to 18.6 | Better Auth, the secret store of the host and the Vercel AI SDK replace the named products. See `docs/PLAN.md`. |
| 20.11 | There are no read copies. The cache holds the public lists. Add a read copy when the measures show a high database load. |
| 20.14 | The large tables are not divided. They have indexes for the frequent searches. Divide them when their size makes a query slow. |
| 20.17 | One server does not add servers automatically. The API and the web keep no session in memory, so a host can add more of them. |
| 25.8 | One installation has one region. A country with a stricter law needs its own installation. |
| 28.12, 29.1, 29.8 | The user must supply the legal texts. |

## Load test with Meilisearch

This test used 20,000 needs, 40 persons, 10 clients and a temporary Meilisearch on the development computer.

| Request | 95% of the answers | Limit |
|---|---|---|
| One need | 180 ms | 200 ms |
| Newest needs | 264 ms | 500 ms |
| Search | 275 ms | 500 ms |

The search through the database needed 705 ms. Thus, use Meilisearch in production.
