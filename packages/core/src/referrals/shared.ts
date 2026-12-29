import { contactData, schema, type Tx } from '@dh/db';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { type AuditAction, type AuditMetadata, record } from '../audit/index.ts';
import { ConflictError, ForbiddenError, NotFoundError } from '../errors.ts';
import type { RequestMeta } from '../meta.ts';
import { enqueue } from '../outbox/index.ts';
import { isUuid } from '../uuid.ts';

const { disputes, needs, organisationMembers, referralCandidates, referrals } = schema;

export type ReferralStatus = (typeof schema.referralStatus.enumValues)[number];
export type ReferralParty = (typeof schema.referralParty.enumValues)[number];

const DAY = 86_400_000;
/** The candidate must answer in this time. */
export const CONSENT_DAYS = 14;
/** The requester must answer in this time after the consent. */
export const DECISION_DAYS = 30;
export const DISPUTE_DAYS = 30;
/** After this time, the referrer gets the reward for success. */
const SUCCESS_DISPUTE_DAYS = 7;
/**
 * The platform holds a reward for success for this time after the acceptance. The payment
 * providers limit the time of held money, in most countries to 90 days.
 */
export const HOLD_DAYS = 80;
export const inDays = (days: number) => new Date(Date.now() + days * DAY);

export const candidateKey = (email: string) =>
  contactData.hash(`candidate:${email.trim().toLowerCase()}`);
/** The key gives the token, so the database never contains it. */
export const consentToken = (referralId: string) => contactData.hash(`consent-token:${referralId}`);
export const consentKey = (token: string) => contactData.hash(`consent-key:${token}`);

/** Two changes of one referral occur in sequence. */
export async function lockReferral(tx: Tx, id: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`dh.referral:${id}`}, 0))`);
}

export function selectReferrals(tx: Tx, userId: string) {
  return tx
    .select({
      id: referrals.id,
      needId: referrals.needId,
      needTitle: needs.title,
      isTest: sql<boolean>`${needs.testPartnerId} is not null`,
      requesterName: sql<string>`app.requester_name(${referrals.needId})`,
      referrerId: referrals.referrerId,
      referrerName: sql<string>`app.referrer_name(${referrals.id})`,
      candidateUserId: referrals.candidateUserId,
      countryCode: referrals.countryCode,
      status: referrals.status,
      source: referrals.source,
      note: referrals.note,
      reason: referrals.reason,
      closedBy: referrals.closedBy,
      expiresAt: referrals.expiresAt,
      protectedUntil: referrals.protectedUntil,
      consentedAt: referrals.consentedAt,
      consentRemovedAt: referrals.consentRemovedAt,
      acceptedAt: referrals.acceptedAt,
      statusChangedAt: referrals.statusChangedAt,
      createdAt: referrals.createdAt,
      contactSeenAt: sql<Date | null>`app.contact_seen_at(${referrals.id})`.mapWith(
        referrals.createdAt,
      ),
      // Row-level security gives NULL if the actor must not read the candidate.
      candidateName: referralCandidates.name,
      candidateEmail: referralCandidates.email,
      candidatePhone: referralCandidates.phoneNumber,
      dispute: {
        id: disputes.id,
        status: disputes.status,
        openedAs: disputes.openedAs,
        reason: disputes.reason,
        decidedFor: disputes.decidedFor,
        decision: disputes.decision,
        createdAt: disputes.createdAt,
        decidedAt: disputes.decidedAt,
      },
      needRole: sql<string | null>`case when ${needs.organisationId} is null
        then case when ${needs.authorId} = ${userId} then 'owner' end
        else ${organisationMembers.role}::text end`,
    })
    .from(referrals)
    .innerJoin(needs, eq(needs.id, referrals.needId))
    .leftJoin(referralCandidates, eq(referralCandidates.referralId, referrals.id))
    .leftJoin(disputes, eq(disputes.referralId, referrals.id))
    .leftJoin(
      organisationMembers,
      and(
        eq(organisationMembers.organisationId, needs.organisationId),
        eq(organisationMembers.userId, userId),
        isNull(organisationMembers.removedAt),
      ),
    )
    .$dynamic();
}
export type ReferralRow = Awaited<ReturnType<typeof selectReferrals>>[number];
export type ReferralRole = 'candidate' | 'referrer' | 'requester';

const VIEW_ROLES = ['owner', 'admin', 'poster', 'approver', 'buyer'];
const DECISION_ROLES = ['owner', 'admin', 'approver'];

/** Returns `null` for an administrator who is not a party. */
export function roleOf(row: ReferralRow, userId: string): ReferralRole | null {
  if (row.candidateUserId === userId) return 'candidate';
  if (row.referrerId === userId) return 'referrer';
  return VIEW_ROLES.includes(row.needRole ?? '') ? 'requester' : null;
}
export const canDecide = (row: ReferralRow, userId: string) =>
  roleOf(row, userId) === 'requester' && DECISION_ROLES.includes(row.needRole ?? '');
/** A buyer can accept, because an acceptance is a payment. The other decisions are not for it. */
const canDo = (row: ReferralRow, userId: string, action: string) =>
  canDecide(row, userId) ||
  (action === 'accept' && row.needRole === 'buyer' && roleOf(row, userId) === 'requester');

export type ReferralAction =
  'accept' | 'start' | 'succeed' | 'reject' | 'dispute' | 'remove_consent';

/** The end of the hold while the requester did not report a result. */
const holdEnd = (row: Pick<ReferralRow, 'status' | 'acceptedAt'>): Date | null =>
  (row.status === 'accepted' || row.status === 'in_progress') && row.acceptedAt
    ? new Date(row.acceptedAt.getTime() + HOLD_DAYS * DAY)
    : null;

export function canDispute(row: ReferralRow, userId: string): boolean {
  const role = roleOf(row, userId);
  const isParty = role === 'referrer' || canDecide(row, userId);
  const isDecided =
    row.status === 'accepted' ||
    row.status === 'in_progress' ||
    row.status === 'successful' ||
    (row.status === 'rejected' && row.consentedAt !== null);
  const days = row.status === 'successful' ? SUCCESS_DISPUTE_DAYS : DISPUTE_DAYS;
  // Before the hold ends, the referrer can always ask for a decision.
  const isInTime =
    row.statusChangedAt.getTime() > Date.now() - days * DAY ||
    (holdEnd(row)?.getTime() ?? 0) > Date.now();
  return isParty && isDecided && isInTime && row.dispute === null;
}

/** The state before each action of the requester. */
export const REQUESTER_ACTIONS = {
  accept: ['consented'],
  start: ['accepted'],
  succeed: ['accepted', 'in_progress'],
  reject: ['consented', 'accepted', 'in_progress'],
} as const satisfies Record<string, readonly ReferralStatus[]>;
export type RequesterAction = keyof typeof REQUESTER_ACTIONS;

export const isActive = (status: ReferralStatus) =>
  status === 'consented' || status === 'accepted' || status === 'in_progress';
export const isLate = (row: Pick<ReferralRow, 'status' | 'expiresAt'>) =>
  (row.status === 'sent' || row.status === 'consented') && row.expiresAt.getTime() <= Date.now();

function actionsOf(row: ReferralRow, userId: string): ReferralAction[] {
  const actions: ReferralAction[] = [];
  if (row.dispute?.status !== 'open' && !isLate(row)) {
    for (const [action, states] of Object.entries(REQUESTER_ACTIONS)) {
      if (canDo(row, userId, action) && (states as readonly string[]).includes(row.status)) {
        actions.push(action as RequesterAction);
      }
    }
  }
  if (canDispute(row, userId)) actions.push('dispute');
  const hasConsent = isActive(row.status) || row.status === 'successful';
  if (roleOf(row, userId) === 'candidate' && hasConsent && row.consentRemovedAt === null) {
    actions.push('remove_consent');
  }
  return actions;
}

export function toReferral(row: ReferralRow, userId: string) {
  const role = roleOf(row, userId);
  if (role === null) throw new NotFoundError();
  return {
    id: row.id,
    role,
    isTest: row.isTest,
    need: { id: row.needId, title: row.needTitle, requesterName: row.requesterName },
    referrerName: row.referrerName,
    status: row.status,
    source: row.source,
    // The note can describe the person. Thus, the requester gets it only after consent (rule 2.5).
    note: role === 'requester' && row.consentedAt === null ? null : row.note,
    reason: row.reason,
    closedBy: row.closedBy,
    candidate:
      row.candidateName !== null && row.candidateEmail !== null
        ? {
            name: row.candidateName,
            email: row.candidateEmail,
            phoneNumber: row.candidatePhone,
          }
        : null,
    dispute: row.dispute,
    expiresAt: row.expiresAt,
    protectedUntil: row.protectedUntil,
    consentedAt: row.consentedAt,
    consentRemovedAt: row.consentRemovedAt,
    acceptedAt: row.acceptedAt,
    /** Without a result at this time, a reward for success goes back to the requester. */
    holdEndsAt: holdEnd(row),
    statusChangedAt: row.statusChangedAt,
    createdAt: row.createdAt,
    /** The first time that the requester saw the contact data. The requester does not get it. */
    contactSeenAt: role === 'requester' ? null : row.contactSeenAt,
    actions: actionsOf(row, userId),
  };
}
export type Referral = ReturnType<typeof toReferral>;

export async function readRow(tx: Tx, userId: string, id: string): Promise<ReferralRow> {
  if (!isUuid(id)) throw new NotFoundError();
  const [row] = await selectReferrals(tx, userId).where(eq(referrals.id, id));
  if (!row || roleOf(row, userId) === null) throw new NotFoundError();
  return row;
}

/** Gives referrals to a person, and records each view of contact data by a requester (rule 21.5.11). */
export async function show(tx: Tx, userId: string, rows: ReferralRow[]): Promise<Referral[]> {
  const shown = rows.map((row) => toReferral(row, userId));
  const seen = shown.filter(({ role, candidate }) => role === 'requester' && candidate !== null);
  if (seen.length > 0) {
    const ids = `{${seen.map(({ id }) => id).join(',')}}`;
    await tx.execute(sql`select app.save_contact_views(${ids}::uuid[])`);
  }
  return shown;
}
export const showOne = async (tx: Tx, userId: string, id: string): Promise<Referral> =>
  (await show(tx, userId, [await readRow(tx, userId, id)]))[0] as Referral;

/** Reads a referral for an action of its requester. The caller holds the lock. */
export async function readForDecision(
  tx: Tx,
  userId: string,
  id: string,
  action: RequesterAction,
): Promise<ReferralRow> {
  const row = await readRow(tx, userId, id);
  if (!canDo(row, userId, action)) throw new ForbiddenError('Only the requester can do this.');
  if (row.dispute?.status === 'open') throw new ConflictError('This referral has a dispute.');
  if (isLate(row)) throw new ConflictError('The time for an answer is over.');
  if (!(REQUESTER_ACTIONS[action] as readonly string[]).includes(row.status)) {
    throw new ConflictError(`The state of this referral is ${row.status}.`);
  }
  return row;
}

type ReferralEvent =
  | 'referral.sent'
  | 'referral.consented'
  | 'referral.consent_removed'
  | 'referral.accepted'
  | 'referral.started'
  | 'referral.succeeded'
  | 'referral.rejected'
  | 'referral.expired';

/** Saves the audit event and the outbox event of one change. */
export async function saveEvent(
  tx: Tx,
  action: ReferralEvent,
  referral: { id: string; countryCode: string },
  actor: { userId: string } | 'candidate' | 'system',
  meta: RequestMeta | null,
  metadata?: AuditMetadata<'referral.rejected'>,
): Promise<void> {
  const auditId = await record<AuditAction>(tx, {
    actorUserId: typeof actor === 'string' ? null : actor.userId,
    ...(actor === 'candidate' && { actorType: actor }),
    action,
    targetType: 'referral',
    targetId: referral.id,
    countryCode: referral.countryCode,
    requestId: meta?.requestId ?? null,
    ...(metadata && { metadata }),
  });
  await enqueue(tx, {
    topic: action,
    payload: { referralId: referral.id },
    idempotencyKey: `${action}:${auditId}`,
  });
}

/** Changes the row only if its state is still `from`. */
export async function changeRow(
  tx: Tx,
  row: { id: string; status: ReferralStatus },
  values: Partial<typeof referrals.$inferInsert>,
): Promise<void> {
  const changed = await tx
    .update(referrals)
    .set({ ...values, ...(values.status && { statusChangedAt: new Date() }) })
    .where(and(eq(referrals.id, row.id), eq(referrals.status, row.status)))
    .returning({ id: referrals.id });
  if (changed.length === 0) throw new ConflictError('The state of this referral changed.');
}

/** The new values if the candidate removes consent. A success stays, but the data is hidden. */
export const consentRemoval = (status: ReferralStatus) => ({
  consentRemovedAt: new Date(),
  ...(isActive(status) && { status: 'rejected' as const, closedBy: 'candidate' as const }),
});
