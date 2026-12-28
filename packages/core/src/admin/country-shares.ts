import { type ActorIdentity, type Db, schema } from '@dh/db';
import { sql } from 'drizzle-orm';
import { scopeOf } from '../access/index.ts';
import { record } from '../audit/index.ts';
import { ForbiddenError, NotFoundError, ValidationError } from '../errors.ts';
import type { RequestMeta } from '../meta.ts';
import { becomeSystem } from '../money/shared.ts';
import { uuidv7 } from '../uuid.ts';
import { asAdmin, checkReason } from './shared.ts';

const { countryShares } = schema;

export type CountryShare = {
  requesterCountry: string;
  referrerCountry: string;
  /** The part of the requester country, in basis points. */
  shareBps: number;
  /** The commission of the platform in the last 365 days, less the part of the partners. */
  totals: { currency: string; income: number; requesterPart: number }[];
};

/**
 * The income of referrals between two countries (rule 25.9). Each reward uses the share that was
 * active when the person paid. Without a contract, the requester country gets the full income.
 */
export const listCountryShares = (db: Db, identity: ActorIdentity): Promise<CountryShare[]> =>
  asAdmin(db, identity, 'prices.read', async (tx, actor) => {
    const scope = scopeOf(actor, 'prices.read');
    // The rewards and the referrers of the other country are not visible to a country role.
    await becomeSystem(tx);
    const { rows } = await tx.execute<{
      requester: string;
      referrer: string;
      share: number;
      currency: string | null;
      income: string | null;
      part: string | null;
    }>(sql`
      with income as (
        select r.country_code as requester, u.country_code as referrer, r.currency,
          r.commission - r.partner_share as amount,
          coalesce((select s.share_bps from country_shares s
            where s.requester_country = r.country_code and s.referrer_country = u.country_code
              and s.created_at <= r.created_at
            order by s.created_at desc, s.id desc limit 1), 10000) as share
        from rewards r join users u on u.id = r.user_id
        where r.status in ('available', 'paid') and u.country_code <> r.country_code
          and r.created_at > now() - interval '365 days'
      ), totals as (
        select requester, referrer, currency, sum(amount) as income,
          sum(floor(amount * share / 10000.0)) as part
        from income group by 1, 2, 3
      ), current as (
        select distinct on (requester_country, referrer_country)
          requester_country as requester, referrer_country as referrer, share_bps as share
        from country_shares
        order by requester_country, referrer_country, created_at desc, id desc
      )
      select coalesce(t.requester, c.requester) as requester,
        coalesce(t.referrer, c.referrer) as referrer, coalesce(c.share, 10000) as share,
        t.currency, t.income, t.part
      from totals t full join current c using (requester, referrer)
      order by 1, 2, 4`);
    const pairs = new Map<string, CountryShare>();
    for (const row of rows) {
      if (scope !== 'global' && !scope.includes(row.requester) && !scope.includes(row.referrer)) {
        continue;
      }
      const key = `${row.requester}:${row.referrer}`;
      const pair = pairs.get(key) ?? {
        requesterCountry: row.requester,
        referrerCountry: row.referrer,
        shareBps: Number(row.share),
        totals: [],
      };
      pairs.set(key, pair);
      if (row.currency) {
        pair.totals.push({
          currency: row.currency,
          income: Number(row.income),
          requesterPart: Number(row.part),
        });
      }
    }
    return [...pairs.values()];
  });

/** Saves the share of a contract. It applies to the payments after this time. */
export const setCountryShare = (
  db: Db,
  identity: ActorIdentity,
  input: { requesterCountry: string; referrerCountry: string; shareBps: number; reason: string },
  meta: RequestMeta,
): Promise<{ id: string }> =>
  asAdmin(db, identity, 'prices.update', async (tx, actor) => {
    const reason = checkReason(input.reason);
    const { requesterCountry, referrerCountry, shareBps } = input;
    if (scopeOf(actor, 'prices.update') !== 'global') {
      throw new ForbiddenError('Only a global superadmin can change a contract of two countries.');
    }
    if (requesterCountry === referrerCountry) {
      throw new ValidationError('Select two different countries.');
    }
    if (!Number.isInteger(shareBps) || shareBps < 0 || shareBps > 10_000) {
      throw new ValidationError('The share must be from 0% to 100%.');
    }
    const { rows } = await tx.execute<{ found: number }>(
      sql`select count(*)::int as found from countries
        where code in (${requesterCountry}, ${referrerCountry})`,
    );
    if (rows[0]?.found !== 2) throw new NotFoundError();
    await record(tx, {
      actorUserId: actor.userId,
      action: 'country.share_changed',
      targetType: 'country',
      targetId: requesterCountry,
      countryCode: requesterCountry,
      requestId: meta.requestId,
      metadata: { referrerCountry, shareBps, reason },
    });
    await becomeSystem(tx);
    const id = uuidv7();
    await tx.insert(countryShares).values({
      id,
      requesterCountry,
      referrerCountry,
      shareBps,
      reason,
      createdBy: actor.userId,
    });
    return { id };
  });
