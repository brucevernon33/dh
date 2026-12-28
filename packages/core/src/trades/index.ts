import { type ActorIdentity, type Db, withActor } from '@dh/db';
import { sql } from 'drizzle-orm';
import { decodeCursor, type Page, type PageInput, pageLimit, toPage } from '../page.ts';

export type Trade = {
  /** Only for the cursor. Do not show it. */
  id: string;
  kind: 'referral' | 'agent_sale';
  category: string;
  countryCode: string;
  currency: string;
  lowest: number;
  highest: number;
  completedOn: string;
};

/** The completed trades of all users (rule 21.1.6). They have a price range and no names. */
export function list(
  db: Db,
  identity: ActorIdentity,
  input: PageInput & { countryCode?: string | undefined },
): Promise<Page<Trade>> {
  const before = decodeCursor(input.cursor) ?? null;
  const limit = pageLimit(input.limit);
  return withActor(db, identity, async (tx) => {
    const { rows } = await tx.execute<Omit<Trade, 'lowest' | 'highest'> & Record<string, string>>(
      sql`select id, kind, category, country_code as "countryCode", currency, lowest, highest,
          completed_on::text as "completedOn"
        from app.completed_trades(${input.countryCode ?? null}, ${before}::uuid, ${limit + 1})`,
    );
    return toPage(
      rows.map((row) => ({
        ...row,
        lowest: Number(row.lowest),
        highest: Number(row.highest),
      })) as Trade[],
      limit,
    );
  });
}
