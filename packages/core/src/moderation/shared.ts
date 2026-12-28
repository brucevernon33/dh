import type { schema } from '@dh/db';
import { type SQL, type SQLWrapper, sql } from 'drizzle-orm';

export type ItemType = (typeof schema.moderationTarget.enumValues)[number];
export type Item = { type: ItemType; id: string };

/** A short text that shows the item in a list. Row-level security applies to it. */
export const itemLabel = (type: SQLWrapper, id: SQLWrapper): SQL<string | null> =>
  sql<string | null>`case ${type}
    when 'need' then (select n.title from needs n where n.id = ${id})
    when 'review' then (select left(r.body, 200) from reviews r where r.id = ${id})
    when 'opportunity' then (select p.title from opportunities p where p.id = ${id})
    when 'agent' then app.agent_name(${id})
    when 'user' then (select u.name from users u where u.id = ${id})
    when 'organisation' then (select o.name from organisations o where o.id = ${id}) end`;
