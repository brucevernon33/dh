import { type ActorIdentity, type Db, schema, type Tx, withActor, withContext } from '@dh/db';
import { and, avg, count, desc, eq, isNull, lt, type SQL, sql } from 'drizzle-orm';
import { record } from '../audit/index.ts';
import { isUniqueViolation } from '../database-errors.ts';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../errors.ts';
import type { RequestMeta } from '../meta.ts';
import { enqueue } from '../outbox/index.ts';
import { decodeCursor, type Page, type PageInput, pageLimit, toPage } from '../page.ts';
import { readRow, roleOf } from '../referrals/shared.ts';
import { publicText } from '../text.ts';
import { isUuid, uuidv7 } from '../uuid.ts';
import { type Score, scoreColumns, toScore, wilsonLow } from './score.ts';

export type { Score } from './score.ts';

const { needs, referrals, reviewAppeals, reviews, scores } = schema;

/** One person or one organisation. Each has its own score (rule 12.2). */
export type Subject = { kind: 'person' | 'organisation'; id: string };
export type Profile = Subject & { name: string; score: Score };

/** After these events, the scores of the parties can change. */
export const SCORE_TOPICS: ReadonlySet<string> = new Set([
  'referral.succeeded',
  'referral.rejected',
  'dispute.opened',
  'dispute.resolved',
  'review.created',
  'review.changed',
]);

async function selectReviews(tx: Tx, userId: string, filter: SQL | undefined, limit = 2) {
  const rows = await tx
    .select({
      id: reviews.id,
      stars: reviews.stars,
      body: reviews.body,
      reply: reviews.reply,
      repliedAt: reviews.repliedAt,
      createdAt: reviews.createdAt,
      countryCode: reviews.countryCode,
      writtenBy: sql<
        'referrer' | 'requester'
      >`app.review_writer(${reviews.referralId}, ${reviews.authorId})`,
      isSubject: sql<boolean>`app.is_review_subject(${reviews.subjectUserId},
        ${reviews.subjectOrganisationId})`,
      appeal: reviewAppeals.status,
    })
    .from(reviews)
    // Only the person who made the appeal sees it here.
    .leftJoin(
      reviewAppeals,
      and(eq(reviewAppeals.reviewId, reviews.id), eq(reviewAppeals.userId, userId)),
    )
    .where(and(isNull(reviews.hiddenAt), filter))
    .orderBy(desc(reviews.id))
    .limit(limit);
  return rows;
}
type ReviewRow = Awaited<ReturnType<typeof selectReviews>>[number];

const toReview = ({ isSubject, countryCode: _, ...review }: ReviewRow) => ({
  ...review,
  permissions: {
    reply: isSubject && review.reply === null,
    appeal: isSubject && review.appeal === null,
  },
});
export type Review = ReturnType<typeof toReview>;

async function readReview(tx: Tx, userId: string, id: string): Promise<ReviewRow> {
  const [review] = isUuid(id) ? await selectReviews(tx, userId, eq(reviews.id, id)) : [];
  if (!review) throw new NotFoundError();
  return review;
}

type SubjectRow = {
  user_id: string | null;
  organisation_id: string | null;
  country_code: string;
};
/** The database applies rule 12.1: a party, a payment, a final result and no open dispute. */
async function findSubject(tx: Tx, referralId: string): Promise<SubjectRow | undefined> {
  const { rows } = await tx.execute<SubjectRow>(
    sql`select * from app.review_subject(${referralId})`,
  );
  return rows[0];
}

export async function create(
  db: Db,
  identity: ActorIdentity,
  input: { referralId: string; stars: number; body: string },
  meta: RequestMeta,
): Promise<Review> {
  const { userId } = identity;
  if (!Number.isInteger(input.stars) || input.stars < 1 || input.stars > 5) {
    throw new ValidationError('Give 1 to 5 stars.');
  }
  const body = publicText('review', input.body, { min: 5, max: 2000 });
  return withActor(db, identity, async (tx) => {
    const referral = await readRow(tx, userId, input.referralId);
    const subject = await findSubject(tx, referral.id);
    if (!subject) throw new ConflictError('A review is not possible for this referral now.');
    const id = uuidv7();
    await tx.insert(reviews).values({
      id,
      referralId: referral.id,
      authorId: userId,
      subjectUserId: subject.user_id,
      subjectOrganisationId: subject.organisation_id,
      countryCode: subject.country_code,
      stars: input.stars,
      body,
    });
    await record(tx, {
      actorUserId: userId,
      action: 'review.created',
      targetType: 'review',
      targetId: id,
      countryCode: subject.country_code,
      requestId: meta.requestId,
    });
    const review = await readReview(tx, userId, id);
    await enqueue(tx, {
      topic: 'review.created',
      payload: { referralId: referral.id, writtenBy: review.writtenBy },
      idempotencyKey: `review.created:${id}`,
    });
    return toReview(review);
  }).catch((error) => {
    if (isUniqueViolation(error, 'reviews_referral_subject_idx')) {
      throw new ConflictError('This referral has your review.');
    }
    throw error;
  });
}

/** The reviews of one referral, for its parties. */
export const forReferral = (db: Db, identity: ActorIdentity, referralId: string) =>
  withActor(db, identity, async (tx) => {
    const referral = await readRow(tx, identity.userId, referralId);
    const items = (
      await selectReviews(tx, identity.userId, eq(reviews.referralId, referral.id))
    ).map(toReview);
    const role = roleOf(referral, identity.userId);
    const isWritten = items.some((item) => item.writtenBy === role);
    const [score] = await tx
      .select(scoreColumns)
      .from(scores)
      .where(eq(scores.userId, referral.referrerId));
    return {
      items,
      canReview: !isWritten && (await findSubject(tx, referral.id)) !== undefined,
      referrer: { kind: 'person' as const, id: referral.referrerId, score: toScore(score ?? null) },
    };
  });
export type ReferralReviews = Awaited<ReturnType<typeof forReferral>>;

const column = (kind: Subject['kind']) =>
  kind === 'person' ? reviews.subjectUserId : reviews.subjectOrganisationId;

/** The public reviews about a person or an organisation. */
export const list = (
  db: Db,
  identity: ActorIdentity,
  { kind, id }: Subject,
  page: PageInput,
): Promise<Page<Review>> =>
  withActor(db, identity, async (tx) => {
    if (!isUuid(id)) throw new NotFoundError();
    const before = decodeCursor(page.cursor);
    const limit = pageLimit(page.limit);
    const rows = await selectReviews(
      tx,
      identity.userId,
      and(eq(column(kind), id), before ? lt(reviews.id, before) : undefined),
      limit + 1,
    );
    return toPage(rows.map(toReview), limit);
  });

export const getProfile = (
  db: Db,
  identity: ActorIdentity,
  { kind, id }: Subject,
): Promise<Profile> =>
  withActor(db, identity, async (tx) => {
    if (!isUuid(id)) throw new NotFoundError();
    const [user, organisation] = kind === 'person' ? [id, null] : [null, id];
    const { rows } = await tx.execute<{ name: string | null }>(
      sql`select app.profile_name(${user}::uuid, ${organisation}::uuid) as name`,
    );
    const name = rows[0]?.name;
    if (!name) throw new NotFoundError();
    const [row] = await tx
      .select(scoreColumns)
      .from(scores)
      .where(eq(kind === 'person' ? scores.userId : scores.organisationId, id));
    return { kind, id, name, score: toScore(row ?? null) };
  });

export async function reply(
  db: Db,
  identity: ActorIdentity,
  input: { reviewId: string; reply: string },
): Promise<Review> {
  const text = publicText('reply', input.reply, { min: 2, max: 2000 });
  return withActor(db, identity, async (tx) => {
    const review = await readReview(tx, identity.userId, input.reviewId);
    if (!review.isSubject) throw new ForbiddenError('You cannot reply to this review.');
    const changed = await tx
      .update(reviews)
      .set({ reply: text, repliedAt: new Date() })
      .where(and(eq(reviews.id, review.id), isNull(reviews.reply)))
      .returning({ id: reviews.id });
    if (changed.length === 0) throw new ConflictError('This review has a reply.');
    return toReview(await readReview(tx, identity.userId, review.id));
  });
}

/** Asks an administrator to examine a review (rule 12.6). Step 5 adds the decision. */
export async function appeal(
  db: Db,
  identity: ActorIdentity,
  input: { reviewId: string; reason: string },
  meta: RequestMeta,
): Promise<Review> {
  const { userId } = identity;
  const reason = publicText('reason', input.reason, { min: 5, max: 1000 });
  return withActor(db, identity, async (tx) => {
    const review = await readReview(tx, userId, input.reviewId);
    if (!review.isSubject) throw new ForbiddenError('You cannot appeal against this review.');
    const { countryCode } = review;
    await tx
      .insert(reviewAppeals)
      .values({ id: uuidv7(), reviewId: review.id, userId, countryCode, reason });
    await record(tx, {
      actorUserId: userId,
      action: 'review.appealed',
      targetType: 'review',
      targetId: review.id,
      countryCode,
      requestId: meta.requestId,
    });
    return toReview(await readReview(tx, userId, review.id));
  }).catch((error) => {
    if (isUniqueViolation(error, 'review_appeals_review_id_unique')) {
      throw new ConflictError('This review has an appeal.');
    }
    throw error;
  });
}

async function recalculateOne(tx: Tx, { kind, id }: Subject): Promise<void> {
  // Two events of one subject occur in sequence. Thus, an old count cannot replace a new count.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`dh.score:${id}`}, 0))`);
  const isPerson = kind === 'person';
  const isParty = isPerson
    ? sql`(${referrals.referrerId} = ${id}
        or (${needs.organisationId} is null and ${needs.authorId} = ${id}))`
    : eq(needs.organisationId, id);
  const [results] = await tx
    .select({
      completed: count(),
      successful: sql<number>`count(*) filter (where ${referrals.status} = 'successful')`.mapWith(
        Number,
      ),
    })
    .from(referrals)
    .innerJoin(needs, eq(needs.id, referrals.needId))
    // The conditions are the same as in `app.review_subject`.
    .where(
      and(
        isParty,
        sql`${referrals.status} in ('successful', 'rejected') and ${referrals.acceptedAt} is not null
          and exists (select 1 from payments p where p.referral_id = ${referrals.id}
            and p.kind = 'reward' and p.status in ('paid', 'refunded'))
          and not exists (select 1 from disputes d where d.referral_id = ${referrals.id}
            and d.status = 'open')`,
      ),
    );
  const [given] = await tx
    .select({ reviews: count(), stars: avg(reviews.stars).mapWith(Number) })
    .from(reviews)
    .where(and(eq(column(kind), id), isNull(reviews.hiddenAt)));
  const { completed = 0, successful = 0 } = results ?? {};
  const values = {
    completed,
    successful,
    reviews: given?.reviews ?? 0,
    stars: given?.stars ?? null,
    rank: wilsonLow(successful, completed),
    updatedAt: new Date(),
  };
  await tx
    .insert(scores)
    .values({ id: uuidv7(), ...(isPerson ? { userId: id } : { organisationId: id }), ...values })
    .onConflictDoUpdate({
      target: isPerson ? scores.userId : scores.organisationId,
      set: values,
    });
}

/** Calculates the scores of the two parties again. The worker calls this function. */
export async function recalculate(db: Db, referralId: string): Promise<void> {
  if (!isUuid(referralId)) return;
  const [row] = await withContext(db, 'system', (tx) =>
    tx
      .select({
        referrerId: referrals.referrerId,
        authorId: needs.authorId,
        organisationId: needs.organisationId,
      })
      .from(referrals)
      .innerJoin(needs, eq(needs.id, referrals.needId))
      .where(eq(referrals.id, referralId)),
  );
  if (!row) return;
  const requester: Subject =
    row.organisationId === null
      ? { kind: 'person', id: row.authorId }
      : { kind: 'organisation', id: row.organisationId };
  // One transaction for each subject. Thus, two locks cannot wait for each other.
  for (const subject of [{ kind: 'person', id: row.referrerId } as const, requester]) {
    await withContext(db, 'system', (tx) => recalculateOne(tx, subject));
  }
}
