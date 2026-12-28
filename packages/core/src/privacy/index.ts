import { type ActorIdentity, type Db, schema, withActor } from '@dh/db';
import { desc, eq, or, sql } from 'drizzle-orm';
import { record } from '../audit/index.ts';
import { isUniqueViolation } from '../database-errors.ts';
import { ConflictError, UnauthenticatedError, ValidationError } from '../errors.ts';
import type { RequestMeta } from '../meta.ts';
import { publicText } from '../text.ts';
import { uuidv7 } from '../uuid.ts';

const {
  needs,
  organisationMembers,
  organisations,
  agentOrders,
  agentRules,
  agents,
  partnerCalls,
  partners,
  payments,
  payoutAccounts,
  payouts,
  planRenewals,
  privacyRequests,
  referrals,
  reports,
  reviews,
  rewards,
  savedSearches,
  users,
} = schema;

export type PrivacyKind = (typeof schema.privacyKind.enumValues)[number];

/** The data that the platform has about the actor (rule 29.9). It has no data of other persons. */
export const exportData = (db: Db, identity: ActorIdentity, meta: RequestMeta) =>
  withActor(db, identity, async (tx) => {
    const { userId } = identity;
    const [user] = await tx
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        phoneNumber: users.phoneNumber,
        countryCode: users.countryCode,
        createdAt: users.createdAt,
      })
      .from(users)
      .where(eq(users.id, userId));
    if (!user) throw new UnauthenticatedError();
    const data = {
      user,
      organisations: await tx
        .select({
          name: organisations.name,
          role: organisationMembers.role,
          joinedAt: organisationMembers.createdAt,
        })
        .from(organisationMembers)
        .innerJoin(organisations, eq(organisations.id, organisationMembers.organisationId))
        .where(eq(organisationMembers.userId, userId)),
      needs: await tx
        .select({
          id: needs.id,
          title: needs.title,
          description: needs.description,
          successConditions: needs.successConditions,
          city: needs.city,
          locality: needs.locality,
          status: needs.status,
          createdAt: needs.createdAt,
        })
        .from(needs)
        .where(eq(needs.authorId, userId)),
      opportunities: await tx
        .select({
          id: schema.opportunities.id,
          title: schema.opportunities.title,
          description: schema.opportunities.description,
          status: schema.opportunities.status,
          createdAt: schema.opportunities.createdAt,
        })
        .from(schema.opportunities)
        .where(eq(schema.opportunities.authorId, userId)),
      referrals: await tx
        .select({
          id: referrals.id,
          role: sql<
            'referrer' | 'candidate'
          >`case when ${referrals.referrerId} = ${userId} then 'referrer' else 'candidate' end`,
          note: sql<
            string | null
          >`case when ${referrals.referrerId} = ${userId} then ${referrals.note} end`,
          status: referrals.status,
          createdAt: referrals.createdAt,
        })
        .from(referrals)
        .where(or(eq(referrals.referrerId, userId), eq(referrals.candidateUserId, userId))),
      reviews: await tx
        .select({ stars: reviews.stars, body: reviews.body, createdAt: reviews.createdAt })
        .from(reviews)
        .where(eq(reviews.authorId, userId)),
      payments: await tx
        .select({
          id: payments.id,
          kind: payments.kind,
          amount: payments.amount,
          currency: payments.currency,
          status: payments.status,
          createdAt: payments.createdAt,
        })
        .from(payments)
        .where(eq(payments.userId, userId)),
      rewards: await tx
        .select({
          amount: rewards.amount,
          currency: rewards.currency,
          status: rewards.status,
          createdAt: rewards.createdAt,
        })
        .from(rewards)
        .where(eq(rewards.userId, userId)),
      payouts: await tx
        .select({
          amount: payouts.amount,
          currency: payouts.currency,
          status: payouts.status,
          createdAt: payouts.createdAt,
        })
        .from(payouts)
        .where(eq(payouts.userId, userId)),
      planRenewal: await tx
        .select({
          maxAmount: planRenewals.maxAmount,
          currency: planRenewals.currency,
          consentedAt: planRenewals.consentedAt,
          stoppedAt: planRenewals.stoppedAt,
        })
        .from(planRenewals)
        .where(eq(planRenewals.userId, userId)),
      payoutAccounts: await tx
        .select({
          provider: payoutAccounts.provider,
          isReady: payoutAccounts.isReady,
          createdAt: payoutAccounts.createdAt,
        })
        .from(payoutAccounts)
        .where(eq(payoutAccounts.userId, userId)),
      partners: await tx
        .select({
          name: partners.name,
          website: partners.website,
          mode: partners.mode,
          status: partners.status,
          createdAt: partners.createdAt,
        })
        .from(partners)
        .where(eq(partners.ownerId, userId)),
      agents: await tx
        .select({
          name: agents.name,
          description: agents.description,
          address: agents.endpointUrl,
          status: agents.status,
          createdAt: agents.createdAt,
        })
        .from(agents)
        .where(eq(agents.userId, userId)),
      agentSales: await tx
        .select({
          price: agentOrders.price,
          commission: agentOrders.commission,
          currency: agentOrders.currency,
          status: agentOrders.status,
          createdAt: agentOrders.createdAt,
        })
        .from(agentOrders)
        .where(eq(agentOrders.sellerUserId, userId)),
      agentRules: await tx
        .select({
          categories: agentRules.categories,
          total: agentRules.total,
          spent: agentRules.spent,
          currency: agentRules.currency,
          status: agentRules.status,
          endsAt: agentRules.endsAt,
        })
        .from(agentRules)
        .where(eq(agentRules.userId, userId)),
      partnerCalls: await tx
        .select({
          application: partnerCalls.clientId,
          operation: partnerCalls.operation,
          result: partnerCalls.result,
          createdAt: partnerCalls.createdAt,
        })
        .from(partnerCalls)
        .where(eq(partnerCalls.userId, userId)),
      savedSearches: await tx
        .select({
          name: savedSearches.name,
          filters: sql<Record<string, unknown>>`${savedSearches.filters}`,
          createdAt: savedSearches.createdAt,
        })
        .from(savedSearches)
        .where(eq(savedSearches.userId, userId)),
      reports: await tx
        .select({
          reason: reports.reason,
          details: reports.details,
          createdAt: reports.createdAt,
        })
        .from(reports)
        .where(eq(reports.reporterId, userId)),
    };
    await record(tx, {
      actorUserId: userId,
      action: 'privacy.exported',
      targetType: 'user',
      targetId: userId,
      countryCode: user.countryCode,
      requestId: meta.requestId,
    });
    return data;
  });
export type PersonalData = Awaited<ReturnType<typeof exportData>>;

export const list = (db: Db, identity: ActorIdentity) =>
  withActor(db, identity, (tx) =>
    tx
      .select({
        id: privacyRequests.id,
        kind: privacyRequests.kind,
        details: privacyRequests.details,
        status: privacyRequests.status,
        isAccepted: privacyRequests.isAccepted,
        decision: privacyRequests.decision,
        createdAt: privacyRequests.createdAt,
      })
      .from(privacyRequests)
      .where(eq(privacyRequests.userId, identity.userId))
      .orderBy(desc(privacyRequests.id))
      .limit(50),
  );
export type PrivacyRequest = Awaited<ReturnType<typeof list>>[number];

export async function request(
  db: Db,
  identity: ActorIdentity,
  input: { kind: PrivacyKind; details?: string | null | undefined },
  meta: RequestMeta,
): Promise<PrivacyRequest> {
  const { userId } = identity;
  const { kind } = input;
  const text = input.details?.trim() || null;
  if (kind === 'correct' && !text) throw new ValidationError('Tell us what is not correct.');
  const details = text && publicText('details', text, { min: 5, max: 1000 });
  return withActor(db, identity, async (tx) => {
    const { rows } = await tx.execute<{ country: string; busy: boolean }>(
      sql`select app.user_country(${userId}) as country,
        app.has_open_business('user', ${userId}) as busy`,
    );
    const { country = '', busy } = rows[0] ?? {};
    // A person without an account cannot ask for a payout.
    if (kind === 'delete' && busy) {
      throw new ConflictError(
        'You have open rewards, payouts, refunds or referrals. Complete them first.',
      );
    }
    const id = uuidv7();
    const [added] = await tx
      .insert(privacyRequests)
      .values({ id, userId, countryCode: country, kind, details })
      .returning({
        id: privacyRequests.id,
        kind: privacyRequests.kind,
        details: privacyRequests.details,
        status: privacyRequests.status,
        isAccepted: privacyRequests.isAccepted,
        decision: privacyRequests.decision,
        createdAt: privacyRequests.createdAt,
      });
    await record(tx, {
      actorUserId: userId,
      action: 'privacy.requested',
      targetType: 'privacy_request',
      targetId: id,
      countryCode: country,
      requestId: meta.requestId,
      metadata: { kind },
    });
    return added as PrivacyRequest;
  }).catch((error) => {
    if (isUniqueViolation(error, 'privacy_requests_open_idx')) {
      throw new ConflictError('You have an open request of this type.');
    }
    throw error;
  });
}
