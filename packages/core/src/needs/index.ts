import { type ActorIdentity, type Db, schema, type Tx, withActor } from '@dh/db';
import { and, desc, eq, gt, inArray, isNull, lt, or, type SQL, sql } from 'drizzle-orm';
import { type AuditAction, type AuditMetadata, record } from '../audit/index.ts';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../errors.ts';
import type { RequestMeta } from '../meta.ts';
import { requirePublishRight } from '../money/access.ts';
import { enqueue, type OutboxTopic } from '../outbox/index.ts';
import { decodeCursor, type Page, type PageInput, pageLimit, toPage } from '../page.ts';
import { scoreColumns, toScore } from '../reviews/score.ts';
import { optionalPublicText, publicText } from '../text.ts';
import { isUuid, uuidv7 } from '../uuid.ts';

const { countries, needs, organisationMembers, places, scores } = schema;

export type NeedType = (typeof schema.needType.enumValues)[number];
export type RewardType = (typeof schema.rewardType.enumValues)[number];
export type NeedStatus = (typeof schema.needStatus.enumValues)[number];
type OrganisationRole = (typeof schema.organisationRole.enumValues)[number];

export type NeedInput = {
  organisationId?: string | null | undefined;
  type: NeedType;
  title: string;
  description: string;
  category: string;
  countryCode: string;
  /** A place gives the city and the state. Without a place, `city` is free text. */
  placeId?: string | null | undefined;
  city?: string | null | undefined;
  locality?: string | null | undefined;
  remote: boolean;
  rewardType: RewardType;
  /** Fees are in the smallest unit of the currency of the country. */
  acceptedFee?: number | null | undefined;
  successFee?: number | null | undefined;
  successConditions: string;
  protectionDays?: number | undefined;
  endsAt: Date;
};

const WRITERS: readonly OrganisationRole[] = ['owner', 'admin', 'poster'];
const APPROVERS: readonly OrganisationRole[] = ['owner', 'admin', 'approver'];
/** Keep these roles equal to `app.is_requester` in `0004_referral_security.sql`. */
const REQUESTERS: readonly OrganisationRole[] = ['owner', 'admin', 'poster', 'approver', 'buyer'];
const CLOSERS: readonly OrganisationRole[] = ['owner', 'admin', 'poster', 'approver'];

const MAX_DAYS = 366;
const MAX_FEE = 100_000_000_000;
const DEFAULT_PROTECTION_DAYS = 180;

const columns = {
  id: needs.id,
  organisationId: needs.organisationId,
  type: needs.type,
  title: needs.title,
  description: needs.description,
  category: needs.category,
  countryCode: needs.countryCode,
  placeId: needs.placeId,
  state: places.state,
  city: needs.city,
  locality: needs.locality,
  remote: needs.remote,
  rewardType: needs.rewardType,
  acceptedFee: needs.acceptedFee,
  successFee: needs.successFee,
  currency: needs.currency,
  successConditions: needs.successConditions,
  protectionDays: needs.protectionDays,
  endsAt: needs.endsAt,
  status: needs.status,
  returnReason: needs.returnReason,
  publishedAt: needs.publishedAt,
  hiddenAt: needs.hiddenAt,
  createdAt: needs.createdAt,
  authorId: needs.authorId,
  /** Only for test data (rule 10.17). */
  testPartnerId: needs.testPartnerId,
  score: scoreColumns,
};

/** Reads needs with the role of the actor. The author of an individual need is its `owner`. */
export function selectNeeds(tx: Tx, userId: string) {
  return (
    tx
      .select({
        ...columns,
        requesterName: sql<string>`app.requester_name(${needs.id})`,
        role: sql<OrganisationRole | null>`case when ${needs.organisationId} is null
        then case when ${needs.authorId} = ${userId} then 'owner' end
        else ${organisationMembers.role}::text end`,
      })
      .from(needs)
      .leftJoin(places, eq(places.id, needs.placeId))
      // The score of the requester.
      .leftJoin(
        scores,
        sql`case when ${needs.organisationId} is null then ${scores.userId} = ${needs.authorId}
        else ${scores.organisationId} = ${needs.organisationId} end`,
      )
      .leftJoin(
        organisationMembers,
        and(
          eq(organisationMembers.organisationId, needs.organisationId),
          eq(organisationMembers.userId, userId),
          isNull(organisationMembers.removedAt),
        ),
      )
      .$dynamic()
  );
}
export type NeedRow = Awaited<ReturnType<typeof selectNeeds>>[number];

const has = (roles: readonly OrganisationRole[], need: NeedRow) =>
  need.role !== null && roles.includes(need.role);

/** The person can accept or reject a referral for this need. */
export const canDecide = (need: NeedRow) => has(APPROVERS, need);
export const isRequester = (need: NeedRow) => has(REQUESTERS, need);
export const isOpen = (need: NeedRow) =>
  need.status === 'published' && need.hiddenAt === null && need.endsAt.getTime() > Date.now();

export function toNeed({ role, authorId, score, hiddenAt, testPartnerId, ...need }: NeedRow) {
  const row = { ...need, role, authorId, score, hiddenAt, testPartnerId };
  const isDraft = need.status === 'draft';
  const isWriter = has(WRITERS, row);
  return {
    ...need,
    requester: {
      kind: need.organisationId === null ? ('person' as const) : ('organisation' as const),
      id: need.organisationId ?? authorId,
      score: toScore(score),
    },
    // Only the requester sees why an approver returned the need.
    returnReason: isRequester(row) ? need.returnReason : null,
    isRequester: isRequester(row),
    /** An administrator hid or deleted the need. */
    isHidden: hiddenAt !== null,
    permissions: {
      edit: isWriter && isDraft,
      submit: isWriter && isDraft,
      approve: canDecide(row) && need.status === 'pending_approval',
      close: has(CLOSERS, row) && need.status !== 'closed',
      // A member of the organisation cannot earn its reward.
      refer: role === null && isOpen(row),
      // Test data has no promotion. The purchase examines the plan and the country.
      promote: isRequester(row) && isOpen(row) && testPartnerId === null,
    },
  };
}
export type Need = ReturnType<typeof toNeed>;

/** Reads one need that the actor can see. */
export async function readNeed(tx: Tx, userId: string, id: string): Promise<NeedRow> {
  if (!isUuid(id)) throw new NotFoundError();
  const [need] = await selectNeeds(tx, userId).where(eq(needs.id, id));
  if (!need) throw new NotFoundError();
  return need;
}

export const get = (db: Db, identity: ActorIdentity, id: string): Promise<Need> =>
  withActor(db, identity, async (tx) => toNeed(await readNeed(tx, identity.userId, id)));

async function readPage(
  tx: Tx,
  userId: string,
  page: PageInput,
  filter: SQL | undefined,
): Promise<Page<Need>> {
  const before = decodeCursor(page.cursor);
  const limit = pageLimit(page.limit);
  const rows = await selectNeeds(tx, userId)
    .where(and(filter, before ? lt(needs.id, before) : undefined))
    .orderBy(desc(needs.id))
    .limit(limit + 1);
  return toPage(rows.map(toNeed), limit);
}

/** A person can find these needs: published, before their end date. */
export const isPublicNeed = () =>
  and(eq(needs.status, 'published'), isNull(needs.hiddenAt), gt(needs.endsAt, new Date())) as SQL;

/** The needs of the actor and of the organisations where the actor has a function for needs. */
export const listMine = (db: Db, identity: ActorIdentity, page: PageInput): Promise<Page<Need>> =>
  withActor(db, identity, (tx) =>
    readPage(
      tx,
      identity.userId,
      page,
      or(
        and(isNull(needs.organisationId), eq(needs.authorId, identity.userId)),
        inArray(organisationMembers.role, [...REQUESTERS]),
      ),
    ),
  );

function checkFee(name: string, value: number | null | undefined, isUsed: boolean): number | null {
  if (!isUsed) {
    if (value != null) throw new ValidationError(`This reward type has no ${name}.`);
    return null;
  }
  if (value == null || !Number.isSafeInteger(value) || value <= 0 || value > MAX_FEE) {
    throw new ValidationError(`The ${name} is not correct.`);
  }
  return value;
}

/** Reads the city of a place. The place must be in the country of the need. */
async function readCity(tx: Tx, placeId: string, countryCode: string): Promise<string> {
  const [place] = isUuid(placeId)
    ? await tx
        .select({ city: places.city })
        .from(places)
        .where(and(eq(places.id, placeId), eq(places.countryCode, countryCode)))
    : [];
  if (!place) throw new ValidationError('This place is not in the country.');
  return place.city;
}

/** Examines the input. The country gives the currency. */
async function checkInput(tx: Tx, input: NeedInput) {
  const [country] = await tx
    .select({
      status: countries.status,
      currency: countries.currency,
      providerMinimum: countries.providerMinimum,
    })
    .from(countries)
    .where(eq(countries.code, input.countryCode));
  if (country?.status !== 'active') throw new ValidationError('This country is not available.');

  const days = (input.endsAt.getTime() - Date.now()) / 86_400_000;
  if (!(days > 0 && days <= MAX_DAYS)) {
    throw new ValidationError('The end date must be in the next 12 months.');
  }
  const protectionDays = input.protectionDays ?? DEFAULT_PROTECTION_DAYS;
  if (!Number.isInteger(protectionDays) || protectionDays < 30 || protectionDays > 730) {
    throw new ValidationError('The protection period must be 30 to 730 days.');
  }
  const placeId = input.placeId ?? null;
  const { rewardType } = input;
  const acceptedFee = checkFee(
    'fee for an accepted referral',
    input.acceptedFee,
    rewardType !== 'success',
  );
  const successFee = checkFee('fee for success', input.successFee, rewardType !== 'accepted');
  // The requester pays both fees in one payment.
  if ((acceptedFee ?? 0) + (successFee ?? 0) < country.providerMinimum) {
    throw new ValidationError('The reward is less than the smallest possible payment.');
  }
  return {
    type: input.type,
    title: publicText('title', input.title, { min: 5, max: 120 }),
    description: publicText('description', input.description, { min: 10, max: 5000 }),
    category: publicText('category', input.category, { min: 2, max: 60 }),
    countryCode: input.countryCode,
    placeId,
    city: placeId
      ? await readCity(tx, placeId, input.countryCode)
      : optionalPublicText('city', input.city, 100),
    locality: optionalPublicText('locality', input.locality, 100),
    remote: input.remote,
    rewardType,
    acceptedFee,
    successFee,
    currency: country.currency,
    successConditions: publicText('success conditions', input.successConditions, {
      min: 5,
      max: 2000,
    }),
    protectionDays,
    endsAt: input.endsAt,
  };
}

export function create(
  db: Db,
  identity: ActorIdentity,
  input: NeedInput,
  _meta: RequestMeta,
): Promise<Need> {
  return withActor(db, identity, async (tx) => {
    const organisationId = input.organisationId ?? null;
    if (organisationId !== null) {
      const [member] = isUuid(organisationId)
        ? await tx
            .select({ role: organisationMembers.role })
            .from(organisationMembers)
            .where(
              and(
                eq(organisationMembers.organisationId, organisationId),
                eq(organisationMembers.userId, identity.userId),
                isNull(organisationMembers.removedAt),
              ),
            )
        : [];
      if (!member || !WRITERS.includes(member.role)) {
        throw new ForbiddenError('You cannot post for this organisation.');
      }
    }
    const values = await checkInput(tx, input);
    const id = uuidv7();
    await tx.insert(needs).values({ ...values, id, authorId: identity.userId, organisationId });
    return toNeed(await readNeed(tx, identity.userId, id));
  });
}

/** Locks the need. Thus, two changes of its state occur in sequence. */
async function lockNeed(tx: Tx, userId: string, id: string): Promise<NeedRow> {
  if (!isUuid(id)) throw new NotFoundError();
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`dh.need:${id}`}, 0))`);
  return readNeed(tx, userId, id);
}

export function update(
  db: Db,
  identity: ActorIdentity,
  id: string,
  input: NeedInput,
  _meta: RequestMeta,
): Promise<Need> {
  return withActor(db, identity, async (tx) => {
    const need = await lockNeed(tx, identity.userId, id);
    if (!has(WRITERS, need)) throw new ForbiddenError('You cannot change this need.');
    if (need.status !== 'draft') throw new ConflictError('You can change only a draft.');
    if ((input.organisationId ?? null) !== need.organisationId) {
      throw new ValidationError('The organisation of a need cannot change.');
    }
    const values = await checkInput(tx, input);
    await tx
      .update(needs)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(needs.id, id));
    return toNeed(await readNeed(tx, identity.userId, id));
  });
}

type NeedValues = Partial<typeof needs.$inferInsert>;
type Change = {
  /** Examines the rights and the state. Returns the new values. */
  apply: (need: NeedRow, tx: Tx) => NeedValues | Promise<NeedValues>;
  action: Extract<AuditAction & OutboxTopic, `need.${string}`> | ((need: NeedRow) => NeedAction);
  metadata?: AuditMetadata<'need.returned'>;
};
type NeedAction = Extract<AuditAction & OutboxTopic, `need.${string}`>;

function changeNeed(
  db: Db,
  identity: ActorIdentity,
  id: string,
  meta: RequestMeta,
  change: Change,
): Promise<Need> {
  return withActor(db, identity, async (tx) => {
    const need = await lockNeed(tx, identity.userId, id);
    const values = await change.apply(need, tx);
    await tx
      .update(needs)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(needs.id, id));
    const action = typeof change.action === 'function' ? change.action(need) : change.action;
    const auditId = await record<AuditAction>(tx, {
      actorUserId: identity.userId,
      action,
      targetType: 'need',
      targetId: id,
      countryCode: need.countryCode,
      requestId: meta.requestId,
      ...(change.metadata && { metadata: change.metadata }),
    });
    await enqueue(tx, {
      topic: action,
      payload: { needId: id },
      idempotencyKey: `${action}:${auditId}`,
    });
    return toNeed(await readNeed(tx, identity.userId, id));
  });
}

/** Publishes the need of an individual, or sends the need of an organisation for approval. */
export function submit(
  db: Db,
  identity: ActorIdentity,
  input: { needId: string; paymentConfirmed: boolean },
  meta: RequestMeta,
): Promise<Need> {
  return changeNeed(db, identity, input.needId, meta, {
    action: (need) => (need.organisationId === null ? 'need.published' : 'need.submitted'),
    apply: async (need, tx) => {
      if (!has(WRITERS, need)) throw new ForbiddenError('You cannot publish this need.');
      if (need.status !== 'draft') throw new ConflictError('This need is not a draft.');
      if (!input.paymentConfirmed) {
        throw new ValidationError('Confirm that you will pay the reward.');
      }
      if (need.endsAt.getTime() <= Date.now()) {
        throw new ValidationError('The end date must be in the next 12 months.');
      }
      await requirePublishRight(tx, identity.userId, need);
      const now = new Date();
      return need.organisationId === null
        ? { status: 'published', paymentConfirmedAt: now, publishedAt: now, returnReason: null }
        : { status: 'pending_approval', paymentConfirmedAt: now, returnReason: null };
    },
  });
}

function requirePending(need: NeedRow): void {
  if (!canDecide(need)) throw new ForbiddenError('Only an approver can do this.');
  if (need.status !== 'pending_approval') {
    throw new ConflictError('This need does not wait for an approval.');
  }
}

export const approve = (db: Db, identity: ActorIdentity, id: string, meta: RequestMeta) =>
  changeNeed(db, identity, id, meta, {
    action: 'need.published',
    apply: (need) => {
      requirePending(need);
      return { status: 'published', approvedBy: identity.userId, publishedAt: new Date() };
    },
  });

export async function returnToDraft(
  db: Db,
  identity: ActorIdentity,
  input: { needId: string; reason: string },
  meta: RequestMeta,
): Promise<Need> {
  const reason = publicText('reason', input.reason, { min: 5, max: 500 });
  return changeNeed(db, identity, input.needId, meta, {
    action: 'need.returned',
    metadata: { reason },
    apply: (need) => {
      requirePending(need);
      return { status: 'draft', returnReason: reason };
    },
  });
}

/** Stops new referrals. The referrals that exist continue. */
export const close = (db: Db, identity: ActorIdentity, id: string, meta: RequestMeta) =>
  changeNeed(db, identity, id, meta, {
    action: 'need.closed',
    apply: (need) => {
      if (!has(CLOSERS, need)) throw new ForbiddenError('You cannot close this need.');
      if (need.status === 'closed') throw new ConflictError('This need is closed.');
      return { status: 'closed' };
    },
  });
