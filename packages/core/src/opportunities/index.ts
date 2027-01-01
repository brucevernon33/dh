import { type ActorIdentity, type Db, schema, type Tx, withActor, withContext } from '@dh/db';
import { and, desc, eq, inArray, lt, ne, or, type SQL, sql } from 'drizzle-orm';
import { z } from 'zod';
import { isUniqueViolation } from '../database-errors.ts';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../errors.ts';
import type { RequestMeta } from '../meta.ts';
import { requirePlan } from '../money/access.ts';
import { becomeSystem } from '../money/shared.ts';
import { isOpen, isRequester, readNeed } from '../needs/index.ts';
import { enqueue } from '../outbox/index.ts';
import { decodeCursor, type Page, type PageInput, pageLimit, toPage } from '../page.ts';
import { refuseDuplicate, sendIn } from '../referrals/index.ts';
import { consentKey } from '../referrals/shared.ts';
import { publicText } from '../text.ts';
import { isUuid, uuidv7 } from '../uuid.ts';
import { opportunityToken, stopRows } from './shared.ts';

export {
  decideOpportunityConsent,
  type OpportunityConsentView,
  requestOpportunityCode,
  viewOpportunityConsent,
} from './consent.ts';
export { opportunityToken } from './shared.ts';

const { needs, opportunities, opportunityCandidates, opportunityRequests, users } = schema;

const DAY = 86_400_000;
const MAX_DAYS = 90;
const MAX_EACH_DAY = 20;
/** The person has the same time as for a referral. */
const CONSENT_DAYS = 14;
const MAX_RELATED = 3;
const email = z.email().max(254);

export type OpportunityInput = {
  title: string;
  description: string;
  category: string;
  city?: string | null | undefined;
  endsAt: Date;
  /** The person that the opportunity is about. Without a person, no consent is necessary. */
  person?: { name: string; email: string } | null | undefined;
  /** The person permits this, and is 18 years or older (rules 5.8 and 27.3). */
  permissionConfirmed?: boolean | undefined;
};

const columns = {
  id: opportunities.id,
  authorId: opportunities.authorId,
  authorName: sql<string>`app.opportunity_author(${opportunities.id})`,
  countryCode: opportunities.countryCode,
  title: opportunities.title,
  description: opportunities.description,
  category: opportunities.category,
  city: opportunities.city,
  namesPerson: opportunities.namesPerson,
  status: opportunities.status,
  stoppedBy: opportunities.stoppedBy,
  endsAt: opportunities.endsAt,
  hiddenAt: opportunities.hiddenAt,
  createdAt: opportunities.createdAt,
};
type Row = Omit<typeof opportunities.$inferSelect, 'consentKey' | 'consentedAt' | 'stoppedAt'> & {
  authorName: string;
};

const isActive = (row: Row) =>
  row.status === 'public' && row.hiddenAt === null && row.endsAt.getTime() > Date.now();

function toOpportunity({ authorId, hiddenAt, ...row }: Row, userId: string) {
  const isAuthor = authorId === userId;
  const isPublic = isActive({ authorId, hiddenAt, ...row });
  return {
    ...row,
    author: { id: authorId, name: row.authorName },
    isAuthor,
    isHidden: hiddenAt !== null,
    permissions: { stop: isAuthor && row.status !== 'stopped', request: !isAuthor && isPublic },
  };
}
export type Opportunity = Omit<ReturnType<typeof toOpportunity>, 'authorName'>;

const view = (row: Row, userId: string): Opportunity => {
  const { authorName: _, ...rest } = toOpportunity(row, userId);
  return rest;
};

async function readRow(tx: Tx, id: string): Promise<Row> {
  const [row] = isUuid(id)
    ? await tx.select(columns).from(opportunities).where(eq(opportunities.id, id))
    : [];
  if (!row) throw new NotFoundError();
  return row;
}

async function readPage(tx: Tx, userId: string, page: PageInput, filter: SQL | undefined) {
  const before = decodeCursor(page.cursor);
  const limit = pageLimit(page.limit);
  const rows = await tx
    .select(columns)
    .from(opportunities)
    .where(and(filter, before ? lt(opportunities.id, before) : undefined))
    .orderBy(desc(opportunities.id))
    .limit(limit + 1);
  return toPage(
    rows.map((row) => view(row, userId)),
    limit,
  );
}

const isPublicOpportunity = () =>
  and(
    eq(opportunities.status, 'public'),
    sql`${opportunities.hiddenAt} is null and ${opportunities.endsAt} > now()`,
  );

/** The public opportunities, newest first. */
export const list = (
  db: Db,
  identity: ActorIdentity,
  input: PageInput & { countryCode?: string | undefined },
): Promise<Page<Opportunity>> =>
  withActor(db, identity, (tx) =>
    readPage(
      tx,
      identity.userId,
      input,
      and(
        isPublicOpportunity(),
        input.countryCode ? eq(opportunities.countryCode, input.countryCode) : undefined,
      ),
    ),
  );

/**
 * The public opportunities that the requester can use for this need: the same category or a title
 * that is almost the same. It uses no model. A member of the organisation cannot earn its reward.
 */
export const listRelated = (
  db: Db,
  identity: ActorIdentity,
  needId: string,
): Promise<Opportunity[]> =>
  withActor(db, identity, async (tx) => {
    const { userId } = identity;
    const need = await readNeed(tx, userId, needId);
    if (!isRequester(need)) throw new NotFoundError();
    if (!isOpen(need)) return [];
    const similarity = sql`similarity(${opportunities.title}, ${need.title})`;
    const rows = await tx
      .select(columns)
      .from(opportunities)
      .where(
        and(
          isPublicOpportunity(),
          eq(opportunities.countryCode, need.countryCode),
          ne(opportunities.authorId, userId),
          sql`(lower(${opportunities.category}) = lower(${need.category}) or ${similarity} >= 0.3)`,
          sql`not exists (select 1 from opportunity_requests r
            where r.opportunity_id = ${opportunities.id} and r.need_id = ${need.id})`,
          need.organisationId
            ? sql`not exists (select 1 from organisation_members m
                where m.organisation_id = ${need.organisationId}
                  and m.user_id = ${opportunities.authorId} and m.removed_at is null)`
            : undefined,
        ),
      )
      .orderBy(sql`${similarity} desc`, desc(opportunities.id))
      .limit(MAX_RELATED);
    return rows.map((row) => view(row, userId));
  });

export const listMine = (
  db: Db,
  identity: ActorIdentity,
  page: PageInput,
): Promise<Page<Opportunity>> =>
  withActor(db, identity, (tx) =>
    readPage(tx, identity.userId, page, eq(opportunities.authorId, identity.userId)),
  );

async function lockSender(tx: Tx, userId: string) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`dh.opportunity:${userId}`}, 0))`,
  );
}

/** Saves an opportunity. If it is about a person, the worker asks this person for consent. */
export async function create(
  db: Db,
  identity: ActorIdentity,
  input: OpportunityInput,
): Promise<Opportunity> {
  const { userId } = identity;
  const values = {
    title: publicText('title', input.title, { min: 5, max: 120 }),
    description: publicText('description', input.description, { min: 10, max: 5000 }),
    category: publicText('category', input.category, { min: 2, max: 60 }),
    city: input.city?.trim() ? publicText('city', input.city, { max: 100 }) : null,
    endsAt: input.endsAt,
  };
  const days = (input.endsAt.getTime() - Date.now()) / DAY;
  // The last day ends in UTC. In Asia, a day starts earlier than in UTC. Thus, the end of day 90 can
  // be almost 92 times 24 hours from now.
  if (!(days > 0 && days < MAX_DAYS + 2)) {
    throw new ValidationError(`The last day must be in the next ${MAX_DAYS} days.`);
  }
  let person: { name: string; email: string } | null = null;
  if (input.person) {
    const address = email.safeParse(input.person.email.trim().toLowerCase());
    if (!address.success) throw new ValidationError('The email address is not correct.');
    person = { name: publicText('name', input.person.name, { max: 100 }), email: address.data };
    if (!input.permissionConfirmed) {
      throw new ValidationError('Confirm that the person permits this and is 18 or older.');
    }
    const text = `${values.title} ${values.description}`.toLowerCase();
    if (text.includes(person.name.toLowerCase())) {
      throw new ValidationError('The public text must not contain the name of the person.');
    }
  }
  return withActor(db, identity, async (tx) => {
    await lockSender(tx, userId);
    const [own] = await tx
      .select({
        email: users.email,
        countryCode: users.countryCode,
        testPartnerId: users.testPartnerId,
      })
      .from(users)
      .where(eq(users.id, userId));
    if (!own || own.testPartnerId) throw new ForbiddenError();
    if (person?.email === own.email) {
      throw new ValidationError('You cannot offer yourself. Write the text without a person.');
    }
    await requirePlan(tx, userId);
    const recent = await tx.$count(
      opportunities,
      and(
        eq(opportunities.authorId, userId),
        sql`${opportunities.createdAt} > now() - interval '1 day'`,
      ),
    );
    if (recent >= MAX_EACH_DAY) {
      throw new ConflictError('You sent too many opportunities today. Try again tomorrow.');
    }
    const id = uuidv7();
    await becomeSystem(tx);
    await tx.insert(opportunities).values({
      ...values,
      id,
      authorId: userId,
      countryCode: own.countryCode,
      namesPerson: person !== null,
      status: person ? 'waiting' : 'public',
      consentKey: person ? consentKey(opportunityToken(id)) : null,
    });
    if (person) {
      await tx.insert(opportunityCandidates).values({ opportunityId: id, ...person });
      await enqueue(tx, {
        topic: 'opportunity.created',
        payload: { opportunityId: id },
        idempotencyKey: `opportunity.created:${id}`,
      });
    }
    return view(await readRow(tx, id), userId);
  });
}

/** One opportunity. The author also gets the requests, and a requester gets their own ones. */
export const get = (db: Db, identity: ActorIdentity, id: string) =>
  withActor(db, identity, async (tx) => {
    const row = await readRow(tx, id);
    const requests = await tx
      .select({
        id: opportunityRequests.id,
        needId: opportunityRequests.needId,
        needTitle: sql<string | null>`(select n.title from needs n
          where n.id = ${opportunityRequests.needId})`,
        status: opportunityRequests.status,
        referralId: opportunityRequests.referralId,
        createdAt: opportunityRequests.createdAt,
      })
      .from(opportunityRequests)
      .where(eq(opportunityRequests.opportunityId, id))
      .orderBy(desc(opportunityRequests.id))
      .limit(100);
    return { ...view(row, identity.userId), requests };
  });
export type OpportunityDetails = Awaited<ReturnType<typeof get>>;

export const stop = (db: Db, identity: ActorIdentity, id: string): Promise<{ id: string }> =>
  withActor(db, identity, async (tx) => {
    const row = await readRow(tx, id);
    if (row.authorId !== identity.userId) throw new ForbiddenError();
    await becomeSystem(tx);
    const stopped = await stopRows(tx, eq(opportunities.id, id), 'author');
    if (stopped.length === 0) throw new ConflictError('This opportunity is stopped.');
    return { id };
  });

/** A requester asks for the opportunity with a published need. */
export const request = (
  db: Db,
  identity: ActorIdentity,
  input: { id: string; needId: string },
): Promise<{ id: string }> =>
  withActor(db, identity, async (tx) => {
    const { userId } = identity;
    const row = await readRow(tx, input.id);
    if (row.authorId === userId) throw new ForbiddenError('This is your own opportunity.');
    if (!isActive(row)) throw new ConflictError('This opportunity accepts no requests.');
    const need = await readNeed(tx, userId, input.needId);
    if (!isRequester(need)) throw new NotFoundError();
    if (!isOpen(need)) throw new ConflictError('Select a need that is published.');
    await lockSender(tx, userId);
    const recent = await tx.$count(
      opportunityRequests,
      and(
        eq(opportunityRequests.createdBy, userId),
        sql`${opportunityRequests.createdAt} > now() - interval '1 day'`,
      ),
    );
    if (recent >= MAX_EACH_DAY) {
      throw new ConflictError('You sent too many requests today. Try again tomorrow.');
    }
    await becomeSystem(tx);
    // A stop at the same time waits for this lock. Then it also refuses this request.
    const [open] = await tx
      .select({ id: opportunities.id })
      .from(opportunities)
      .where(and(eq(opportunities.id, row.id), eq(opportunities.status, 'public')))
      .for('share');
    if (!open) throw new ConflictError('This opportunity accepts no requests.');
    const id = uuidv7();
    await tx
      .insert(opportunityRequests)
      .values({ id, opportunityId: row.id, needId: need.id, createdBy: userId });
    await enqueue(tx, {
      topic: 'opportunity.requested',
      payload: { userId: row.authorId, opportunityId: row.id },
      idempotencyKey: `opportunity.requested:${id}`,
    });
    return { id };
  }).catch((error) => {
    if (isUniqueViolation(error, 'opportunity_requests_need_idx')) {
      throw new ConflictError('You asked for this opportunity with this need.');
    }
    throw error;
  });

export type RequestAnswer = {
  accept: boolean;
  /** Necessary if the opportunity has no person. */
  person?: { name: string; email: string } | null | undefined;
  note?: string | null | undefined;
  permissionConfirmed?: boolean | undefined;
};

/**
 * The author accepts or refuses a request. An accepted request makes a usual referral. Thus, the
 * person gives a second consent, for this need (rule 21.1.5).
 */
export const answer = (
  db: Db,
  identity: ActorIdentity,
  input: { id: string; requestId: string } & RequestAnswer,
  meta: RequestMeta,
): Promise<{ referralId: string | null }> =>
  withActor(db, identity, async (tx) => {
    const { userId } = identity;
    const row = await readRow(tx, input.id);
    if (row.authorId !== userId) throw new ForbiddenError();
    const [found] = isUuid(input.requestId)
      ? await tx
          .select()
          .from(opportunityRequests)
          .where(
            and(
              eq(opportunityRequests.id, input.requestId),
              eq(opportunityRequests.opportunityId, row.id),
            ),
          )
      : [];
    if (!found) throw new NotFoundError();
    if (found.status !== 'waiting') throw new ConflictError('This request has an answer.');
    let referralId: string | null = null;
    if (input.accept) {
      if (!isActive(row)) throw new ConflictError('This opportunity is not public now.');
      // The author reads this row only here. The lock stops a removal of the consent.
      const { rows } = await tx.execute<{ locked: boolean }>(
        sql`select app.lock_opportunity(${row.id}) as locked`,
      );
      if (!rows[0]?.locked) throw new ConflictError('This opportunity is not public now.');
      const [person] = await tx
        .select({ name: opportunityCandidates.name, email: opportunityCandidates.email })
        .from(opportunityCandidates)
        .where(eq(opportunityCandidates.opportunityId, row.id));
      const candidate = person ?? input.person;
      if (!candidate) throw new ValidationError('Write the name and the email of the person.');
      const referral = await sendIn(
        tx,
        identity,
        found.needId,
        {
          name: candidate.name,
          email: candidate.email,
          note: input.note,
          permissionConfirmed: input.permissionConfirmed ?? false,
        },
        meta,
      );
      referralId = referral.id;
    }
    await becomeSystem(tx);
    const saved = await tx
      .update(opportunityRequests)
      .set({ status: input.accept ? 'accepted' : 'refused', referralId, decidedAt: new Date() })
      .where(and(eq(opportunityRequests.id, found.id), eq(opportunityRequests.status, 'waiting')))
      .returning({ id: opportunityRequests.id });
    if (saved.length === 0) throw new ConflictError('This request has an answer.');
    await enqueue(tx, {
      topic: input.accept ? 'opportunity.accepted' : 'opportunity.refused',
      payload: { userId: found.createdBy, opportunityId: row.id },
      idempotencyKey: `opportunity.answered:${found.id}`,
    });
    return { referralId };
  }).catch(refuseDuplicate);

/** The published needs with which the actor can ask for an opportunity. */
export const listOpenNeeds = (db: Db, identity: ActorIdentity) =>
  withActor(db, identity, (tx) =>
    tx
      .select({ id: needs.id, title: needs.title })
      .from(needs)
      .where(
        and(
          eq(needs.status, 'published'),
          sql`${needs.hiddenAt} is null and ${needs.endsAt} > now() and app.is_requester(${needs.id})`,
        ),
      )
      .orderBy(desc(needs.id))
      .limit(100),
  );

/** Stops old opportunities, and removes the data of their persons. The worker calls it. */
export const closeOld = (db: Db, limit = 200): Promise<number> =>
  withContext(db, 'system', async (tx) => {
    const old = tx
      .select({ id: opportunities.id })
      .from(opportunities)
      .where(
        and(
          inArray(opportunities.status, ['waiting', 'public']),
          or(
            sql`${opportunities.endsAt} <= now()`,
            and(
              eq(opportunities.status, 'waiting'),
              sql`${opportunities.createdAt} <= now() - make_interval(days => ${CONSENT_DAYS})`,
            ),
          ),
        ),
      )
      .limit(limit)
      .for('update', { skipLocked: true });
    return (await stopRows(tx, inArray(opportunities.id, old), 'system')).length;
  });
