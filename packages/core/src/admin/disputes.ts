import { type ActorIdentity, type Db, schema, type Tx } from '@dh/db';
import { and, desc, eq, lt, sql } from 'drizzle-orm';
import { can } from '../access/index.ts';
import { record } from '../audit/index.ts';
import { ConflictError, ForbiddenError, NotFoundError } from '../errors.ts';
import type { RequestMeta } from '../meta.ts';
import { enqueue } from '../outbox/index.ts';
import { decodeCursor, type Page, type PageInput, pageLimit, toPage } from '../page.ts';
import { changeRow, lockReferral } from '../referrals/shared.ts';
import { isUuid } from '../uuid.ts';
import { asAdmin, checkReason, inScope } from './shared.ts';

const { disputes, needs, referrals } = schema;

export type ListDisputesInput = PageInput & {
  status?: (typeof schema.disputeStatus.enumValues)[number] | undefined;
};

const selectDisputes = (tx: Tx) =>
  tx
    .select({
      id: disputes.id,
      referralId: disputes.referralId,
      referralStatus: referrals.status,
      needTitle: needs.title,
      successConditions: needs.successConditions,
      requesterName: sql<string>`app.requester_name(${referrals.needId})`,
      referrerName: sql<string>`app.referrer_name(${referrals.id})`,
      rejectionReason: referrals.reason,
      countryCode: disputes.countryCode,
      openedAs: disputes.openedAs,
      reason: disputes.reason,
      status: disputes.status,
      decidedFor: disputes.decidedFor,
      decision: disputes.decision,
      decidedAt: disputes.decidedAt,
      createdAt: disputes.createdAt,
    })
    .from(disputes)
    .innerJoin(referrals, eq(referrals.id, disputes.referralId))
    .innerJoin(needs, eq(needs.id, referrals.needId))
    .$dynamic();
export type AdminDispute = Awaited<ReturnType<typeof selectDisputes>>[number];

export function listDisputes(
  db: Db,
  identity: ActorIdentity,
  input: ListDisputesInput,
): Promise<Page<AdminDispute>> {
  return asAdmin(db, identity, 'disputes.read', async (tx, actor) => {
    const before = decodeCursor(input.cursor);
    const limit = pageLimit(input.limit);
    const rows = await selectDisputes(tx)
      .where(
        and(
          inScope(actor, 'disputes.read', disputes.countryCode),
          input.status ? eq(disputes.status, input.status) : undefined,
          before ? lt(disputes.id, before) : undefined,
        ),
      )
      .orderBy(desc(disputes.id))
      .limit(limit + 1);
    return toPage(rows, limit);
  });
}

/** Decides for one party. The decision also sets the final state of the referral. */
export function resolveDispute(
  db: Db,
  identity: ActorIdentity,
  input: { disputeId: string; decidedFor: 'requester' | 'referrer'; reason: string },
  meta: RequestMeta,
): Promise<AdminDispute> {
  return asAdmin(db, identity, 'disputes.resolve', async (tx, actor) => {
    const reason = checkReason(input.reason);
    if (!isUuid(input.disputeId)) throw new NotFoundError();
    const read = async () =>
      (await selectDisputes(tx).where(eq(disputes.id, input.disputeId)))[0] as
        | AdminDispute
        | undefined;
    const first = await read();
    if (!first) throw new NotFoundError();
    await lockReferral(tx, first.referralId);
    const dispute = (await read()) as AdminDispute;
    if (!can(actor, 'disputes.resolve', { countryCode: dispute.countryCode })) {
      throw new ForbiddenError();
    }
    const { rows } = await tx.execute<{ party: boolean }>(
      sql`select app.is_dispute_party(${dispute.referralId}, 'referrer')
        or app.is_dispute_party(${dispute.referralId}, 'requester') as party`,
    );
    if (rows[0]?.party) throw new ForbiddenError('You cannot decide your own dispute.');
    if (dispute.status !== 'open') throw new ConflictError('This dispute has a decision.');

    await tx
      .update(disputes)
      .set({
        status: 'resolved',
        decidedFor: input.decidedFor,
        decision: reason,
        decidedBy: actor.userId,
        decidedAt: new Date(),
      })
      .where(eq(disputes.id, dispute.id));
    const status = input.decidedFor === 'referrer' ? 'successful' : 'rejected';
    if (dispute.referralStatus !== status) {
      await changeRow(
        tx,
        { id: dispute.referralId, status: dispute.referralStatus },
        { status, closedBy: 'administrator' },
      );
    }
    await record(tx, {
      actorUserId: actor.userId,
      action: 'dispute.resolved',
      targetType: 'dispute',
      targetId: dispute.id,
      countryCode: dispute.countryCode,
      requestId: meta.requestId,
      metadata: { decidedFor: input.decidedFor, reason },
    });
    await enqueue(tx, {
      topic: 'dispute.resolved',
      payload: { referralId: dispute.referralId, decidedFor: input.decidedFor },
      idempotencyKey: `dispute.resolved:${dispute.id}`,
    });
    return (await read()) as AdminDispute;
  });
}
