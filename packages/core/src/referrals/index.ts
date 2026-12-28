import { randomBytes } from 'node:crypto';
import {
  type ActorIdentity,
  contactData,
  type Db,
  schema,
  type Tx,
  withActor,
  withContext,
} from '@dh/db';
import { and, desc, eq, gt, inArray, lt, or, type SQL, sql } from 'drizzle-orm';
import { z } from 'zod';
import { record } from '../audit/index.ts';
import { isUniqueViolation } from '../database-errors.ts';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../errors.ts';
import type { RequestMeta } from '../meta.ts';
import { requirePlan, requireReferralRight } from '../money/access.ts';
import { get as getNeed, isOpen, isRequester, type NeedRow, readNeed } from '../needs/index.ts';
import { enqueue } from '../outbox/index.ts';
import { decodeCursor, type Page, type PageInput, pageLimit, toPage } from '../page.ts';
import { optionalPublicText, publicText } from '../text.ts';
import { uuidv7 } from '../uuid.ts';
import {
  CONSENT_DAYS,
  canDispute,
  candidateKey,
  changeRow,
  consentKey,
  consentRemoval,
  consentToken,
  DECISION_DAYS,
  inDays,
  lockReferral,
  type Referral,
  type ReferralRow,
  type RequesterAction,
  readForDecision,
  readRow,
  roleOf,
  saveEvent,
  selectReferrals,
  toReferral,
} from './shared.ts';

export {
  type ConsentDecision,
  type ConsentView,
  decideConsent,
  requestConsentCode,
  viewConsent,
} from './consent.ts';
export type { Referral, ReferralAction, ReferralParty, ReferralStatus } from './shared.ts';

const { disputes, referralCandidates, referralLinks, referrals, users } = schema;

/** One error for all cases. Thus, a referrer cannot learn who referred a person. */
const CANNOT_REFER = 'This person cannot be referred for this need.';
/** Each sent referral sends an email to a person who did not ask for it. */
const MAX_SENT_EACH_DAY = 20;
const email = z.email().max(254);
/** Nobody can own an address in these domains (RFC 2606). Thus, test data shows no person. */
const TEST_EMAIL = /[.@](test|invalid|example)$|@example\.(com|net|org)$/;
const E164 = /^\+[1-9]\d{7,14}$/;

export type SendInput = {
  name: string;
  email: string;
  phoneNumber?: string | null | undefined;
  note?: string | null | undefined;
  /** The referrer states that the person permits this referral (rule 27.3). */
  permissionConfirmed: boolean;
};

/** Reads a need for which the actor can refer a person. */
async function readOpenNeed(tx: Tx, userId: string, needId: string): Promise<NeedRow> {
  const need = await readNeed(tx, userId, needId);
  if (need.role !== null) throw new ForbiddenError('You cannot refer a person to your own need.');
  if (!isOpen(need)) throw new ConflictError('This need does not accept referrals.');
  return need;
}

type NewReferral = Pick<
  typeof referrals.$inferInsert,
  | 'referrerId'
  | 'status'
  | 'source'
  | 'note'
  | 'linkId'
  | 'candidateUserId'
  | 'consentedAt'
  | 'partnerId'
> & { expiresAt: Date };
type Candidate = { name: string; email: string; phoneNumber: string | null };

async function insertReferral(
  tx: Tx,
  need: NeedRow,
  values: NewReferral,
  candidate: Candidate,
): Promise<{ id: string; countryCode: string }> {
  const key = candidateKey(candidate.email);
  // Two first referrals of one person occur in sequence, also for two needs of one requester.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`dh.candidate:${key}`}, 0))`,
  );
  const encrypted = contactData.encryptForLookup('users.email', candidate.email.toLowerCase());
  const { rows } = await tx.execute<{ taken: boolean; author: boolean }>(
    sql`select app.candidate_is_protected(${need.id}, ${key}, ${values.referrerId}) as taken,
      app.author_has_email(${need.id}, ${encrypted}) as author`,
  );
  if (rows[0]?.author) throw new ValidationError(CANNOT_REFER);
  if (rows[0]?.taken) throw new ConflictError(CANNOT_REFER);

  const id = uuidv7();
  const { countryCode } = need;
  await tx.insert(referrals).values({
    ...values,
    id,
    needId: need.id,
    countryCode,
    candidateKey: key,
    consentKey: values.source === 'direct' ? consentKey(consentToken(id)) : null,
    protectedUntil: inDays(need.protectionDays),
  });
  await tx.insert(referralCandidates).values({ referralId: id, ...candidate });
  return { id, countryCode };
}

export const refuseDuplicate = (error: unknown): never => {
  if (isUniqueViolation(error, 'referrals_candidate_idx')) throw new ConflictError(CANNOT_REFER);
  throw error;
};

const readOwnUser = async (tx: Tx, userId: string) => {
  const [user] = await tx
    .select({
      name: users.name,
      email: users.email,
      phoneNumber: users.phoneNumber,
      phoneNumberVerified: users.phoneNumberVerified,
    })
    .from(users)
    .where(eq(users.id, userId));
  if (!user) throw new NotFoundError();
  return user;
};

async function checkDailyLimit(tx: Tx, userId: string): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`dh.sender:${userId}`}, 0))`,
  );
  const sent = await tx.$count(
    referrals,
    and(
      eq(referrals.referrerId, userId),
      eq(referrals.source, 'direct'),
      gt(referrals.createdAt, sql`now() - interval '1 day'`),
    ),
  );
  if (sent >= MAX_SENT_EACH_DAY) {
    throw new ConflictError('You sent too many referrals today. Try again tomorrow.');
  }
}

function checkCandidate(input: SendInput) {
  const address = email.safeParse(input.email.trim().toLowerCase());
  if (!address.success) throw new ValidationError('The email address is not correct.');
  const phoneNumber = input.phoneNumber?.trim() || null;
  if (phoneNumber !== null && !E164.test(phoneNumber)) {
    throw new ValidationError('The phone number is not correct.');
  }
  if (!input.permissionConfirmed) {
    throw new ValidationError('Confirm that the person permits this referral.');
  }
  return {
    candidate: {
      name: publicText('name', input.name, { max: 100 }),
      email: address.data,
      phoneNumber,
    },
    note: optionalPublicText('note', input.note, 1000),
  };
}

/** Sends a referral in the transaction of the caller. The caller uses `refuseDuplicate`. */
export async function sendIn(
  tx: Tx,
  identity: ActorIdentity,
  needId: string,
  input: SendInput,
  meta: RequestMeta,
): Promise<Referral> {
  const { userId } = identity;
  const { candidate, note } = checkCandidate(input);
  const need = await readOpenNeed(tx, userId, needId);
  if (need.testPartnerId !== null && !TEST_EMAIL.test(candidate.email)) {
    throw new ValidationError('Test access permits only addresses such as name@example.com.');
  }
  const own = await readOwnUser(tx, userId);
  const { phoneNumber } = candidate;
  if (own.email === candidate.email || (phoneNumber && own.phoneNumber === phoneNumber)) {
    throw new ValidationError('You cannot refer yourself.');
  }
  await checkDailyLimit(tx, userId);
  // The lock of the daily limit is active. Thus, two referrals cannot use one free action.
  await requireReferralRight(tx, userId, need.id);
  const referral = await insertReferral(
    tx,
    need,
    {
      referrerId: userId,
      status: 'sent',
      source: 'direct',
      partnerId: identity.partnerId ?? null,
      note,
      expiresAt: inDays(CONSENT_DAYS),
    },
    candidate,
  );
  await saveEvent(tx, 'referral.sent', referral, identity, meta);
  return toReferral(await readRow(tx, userId, referral.id), userId);
}

/** Sends a referral. The worker then asks the person for consent. */
export async function send(
  db: Db,
  identity: ActorIdentity,
  needId: string,
  input: SendInput,
  meta: RequestMeta,
): Promise<Referral> {
  // An input error needs no transaction.
  checkCandidate(input);
  return withActor(db, identity, (tx) => sendIn(tx, identity, needId, input, meta)).catch(
    refuseDuplicate,
  );
}

export type ReferralLink = { code: string; needId: string };

/** Gives the link of the actor for this need. The first call makes it. */
export function getLink(db: Db, identity: ActorIdentity, needId: string): Promise<ReferralLink> {
  const { userId } = identity;
  return withActor(db, identity, async (tx) => {
    const need = await readOpenNeed(tx, userId, needId);
    await requirePlan(tx, userId);
    await tx
      .insert(referralLinks)
      .values({
        id: uuidv7(),
        needId: need.id,
        referrerId: userId,
        code: randomBytes(16).toString('base64url'),
      })
      .onConflictDoNothing();
    const [link] = await tx
      .select({ code: referralLinks.code, needId: referralLinks.needId })
      .from(referralLinks)
      .where(and(eq(referralLinks.needId, need.id), eq(referralLinks.referrerId, userId)));
    return link as ReferralLink;
  });
}

type FoundLink = { id: string; need_id: string; referrer_id: string; referrer_name: string };

async function findLink(tx: Tx, code: string): Promise<FoundLink> {
  const { rows } = await tx.execute<FoundLink>(sql`select * from app.find_link(${code})`);
  if (!rows[0]) throw new NotFoundError('This link does not operate.');
  return rows[0];
}

/** Shows the need of a link. A shared link operates only after sign-in (rule 21.2.3). */
export async function openLink(db: Db, identity: ActorIdentity, code: string) {
  const link = await withActor(db, identity, (tx) => findLink(tx, code));
  const need = await getNeed(db, identity, link.need_id);
  return {
    need,
    referrerName: link.referrer_name,
    canRespond: need.permissions.refer && link.referrer_id !== identity.userId,
  };
}

export type RespondInput = {
  consent: boolean;
  sharePhone?: boolean | undefined;
  note?: string | null | undefined;
};

/** The signed-in person answers a link for themselves. This answer is the consent. */
export async function respondToLink(
  db: Db,
  identity: ActorIdentity,
  code: string,
  input: RespondInput,
  meta: RequestMeta,
): Promise<Referral> {
  const { userId } = identity;
  const note = optionalPublicText('note', input.note, 1000);
  if (!input.consent) throw new ValidationError('Your consent is necessary.');
  return withActor(db, identity, async (tx) => {
    const link = await findLink(tx, code);
    const need = await readOpenNeed(tx, userId, link.need_id);
    if (link.referrer_id === userId) throw new ForbiddenError('You cannot refer yourself.');
    const own = await readOwnUser(tx, userId);
    if (input.sharePhone && !own.phoneNumberVerified) {
      throw new ValidationError('Confirm your phone number first.');
    }
    const referral = await insertReferral(
      tx,
      need,
      {
        referrerId: link.referrer_id,
        linkId: link.id,
        candidateUserId: userId,
        status: 'consented',
        source: 'link',
        note,
        consentedAt: new Date(),
        expiresAt: inDays(DECISION_DAYS),
      },
      {
        name: own.name,
        email: own.email,
        phoneNumber: input.sharePhone ? own.phoneNumber : null,
      },
    );
    await saveEvent(tx, 'referral.consented', referral, identity, meta);
    return toReferral(await readRow(tx, userId, referral.id), userId);
  }).catch(refuseDuplicate);
}

export const get = (db: Db, identity: ActorIdentity, id: string): Promise<Referral> =>
  withActor(db, identity, async (tx) =>
    toReferral(await readRow(tx, identity.userId, id), identity.userId),
  );

async function readPage(
  tx: Tx,
  userId: string,
  page: PageInput,
  filter: SQL | undefined,
): Promise<Page<Referral>> {
  const before = decodeCursor(page.cursor);
  const limit = pageLimit(page.limit);
  const rows = await selectReferrals(tx, userId)
    .where(and(filter, before ? lt(referrals.id, before) : undefined))
    .orderBy(desc(referrals.id))
    .limit(limit + 1);
  return toPage(
    rows.map((row) => toReferral(row, userId)),
    limit,
  );
}

/** The referrals that the actor sent, and those in which the actor is the candidate. */
export const listMine = (db: Db, identity: ActorIdentity, page: PageInput) =>
  withActor(db, identity, (tx) =>
    readPage(
      tx,
      identity.userId,
      page,
      or(eq(referrals.referrerId, identity.userId), eq(referrals.candidateUserId, identity.userId)),
    ),
  );

export const listForNeed = (db: Db, identity: ActorIdentity, needId: string, page: PageInput) =>
  withActor(db, identity, async (tx) => {
    const need = await readNeed(tx, identity.userId, needId);
    if (!isRequester(need)) throw new ForbiddenError('You cannot see these referrals.');
    return readPage(tx, identity.userId, page, eq(referrals.needId, need.id));
  });

type Decision = { referralId: string };

function decide(
  db: Db,
  identity: ActorIdentity,
  referralId: string,
  action: RequesterAction,
  apply: (tx: Tx, row: ReferralRow) => Promise<void>,
): Promise<Referral> {
  const { userId } = identity;
  return withActor(db, identity, async (tx) => {
    await lockReferral(tx, referralId);
    const row = await readForDecision(tx, userId, referralId, action);
    await apply(tx, row);
    return toReferral(await readRow(tx, userId, referralId), userId);
  });
}

export const start = (db: Db, identity: ActorIdentity, input: Decision, meta: RequestMeta) =>
  decide(db, identity, input.referralId, 'start', async (tx, row) => {
    await changeRow(tx, row, { status: 'in_progress' });
    await saveEvent(tx, 'referral.started', row, identity, meta);
  });

export const succeed = (db: Db, identity: ActorIdentity, input: Decision, meta: RequestMeta) =>
  decide(db, identity, input.referralId, 'succeed', async (tx, row) => {
    await changeRow(tx, row, { status: 'successful' });
    await saveEvent(tx, 'referral.succeeded', row, identity, meta);
  });

export async function reject(
  db: Db,
  identity: ActorIdentity,
  input: Decision & { reason: string },
  meta: RequestMeta,
): Promise<Referral> {
  const reason = publicText('reason', input.reason, { min: 5, max: 500 });
  return decide(db, identity, input.referralId, 'reject', async (tx, row) => {
    await changeRow(tx, row, { status: 'rejected', closedBy: 'requester', reason });
    await saveEvent(tx, 'referral.rejected', row, identity, meta, { reason });
  });
}

/** For a candidate with an account. A person without an account uses the consent link. */
export function removeOwnConsent(
  db: Db,
  identity: ActorIdentity,
  id: string,
  meta: RequestMeta,
): Promise<Referral> {
  const { userId } = identity;
  return withActor(db, identity, async (tx) => {
    await lockReferral(tx, id);
    const row = await readRow(tx, userId, id);
    if (roleOf(row, userId) !== 'candidate') {
      throw new ForbiddenError('Only the referred person can do this.');
    }
    if (!toReferral(row, userId).actions.includes('remove_consent')) {
      throw new ConflictError('There is no consent to remove.');
    }
    await changeRow(tx, row, consentRemoval(row.status));
    await saveEvent(tx, 'referral.consent_removed', row, identity, meta);
    return toReferral(await readRow(tx, userId, id), userId);
  });
}

export async function openDispute(
  db: Db,
  identity: ActorIdentity,
  input: Decision & { reason: string },
  meta: RequestMeta,
): Promise<Referral> {
  const { userId } = identity;
  const reason = publicText('reason', input.reason, { min: 5, max: 1000 });
  return withActor(db, identity, async (tx) => {
    await lockReferral(tx, input.referralId);
    const row = await readRow(tx, userId, input.referralId);
    if (!canDispute(row, userId)) {
      throw new ConflictError('A dispute is not possible for this referral.');
    }
    const openedAs = roleOf(row, userId) === 'referrer' ? 'referrer' : 'requester';
    const id = uuidv7();
    await tx.insert(disputes).values({
      id,
      referralId: row.id,
      openedBy: userId,
      openedAs,
      countryCode: row.countryCode,
      reason,
    });
    await record(tx, {
      actorUserId: userId,
      action: 'dispute.opened',
      targetType: 'referral',
      targetId: row.id,
      countryCode: row.countryCode,
      requestId: meta.requestId,
      metadata: { reason },
    });
    await enqueue(tx, {
      topic: 'dispute.opened',
      payload: { referralId: row.id, openedAs },
      idempotencyKey: `dispute.opened:${id}`,
    });
    return toReferral(await readRow(tx, userId, row.id), userId);
  });
}

/** Closes the referrals that got no answer in time. The worker calls this function. */
export function expireOverdue(db: Db, limit = 200): Promise<number> {
  return withContext(db, 'system', async (tx) => {
    const overdue = tx
      .select({ id: referrals.id })
      .from(referrals)
      .where(
        and(inArray(referrals.status, ['sent', 'consented']), sql`${referrals.expiresAt} <= now()`),
      )
      .limit(limit)
      .for('update', { skipLocked: true });
    const expired = await tx
      .update(referrals)
      .set({ status: 'expired', closedBy: 'system', statusChangedAt: new Date() })
      .where(inArray(referrals.id, overdue))
      .returning({ id: referrals.id, countryCode: referrals.countryCode });
    for (const referral of expired) {
      await saveEvent(tx, 'referral.expired', referral, 'system', null);
    }
    return expired.length;
  });
}
