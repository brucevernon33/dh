import { type ActorIdentity, type Db, schema } from '@dh/db';
import { and, desc, eq, inArray, isNotNull, lt, sql } from 'drizzle-orm';
import { can } from '../access/index.ts';
import { endRule } from '../agents/shared.ts';
import { record } from '../audit/index.ts';
import { ConflictError, ForbiddenError, NotFoundError } from '../errors.ts';
import type { RequestMeta } from '../meta.ts';
import { PARTNER_PROVIDER } from '../money/partner-payments.ts';
import { lockPayment, paymentColumns } from '../money/payments.ts';
import { payoutColumns } from '../money/payouts.ts';
import { stopPlan } from '../money/plans.ts';
import { refundReward } from '../money/rewards.ts';
import { addRefund, becomeSystem, post } from '../money/shared.ts';
import { decodeCursor, type PageInput, pageLimit, toPage } from '../page.ts';
import { lockPosition, refundPromotion } from '../promotions/shared.ts';
import { isUuid } from '../uuid.ts';
import { asAdmin, checkReason, inScope } from './shared.ts';

const { disputes, needs, payments, payouts, referrals, rewards, users } = schema;

export function listPayments(db: Db, identity: ActorIdentity, input: PageInput) {
  return asAdmin(db, identity, 'payments.read', async (tx, actor) => {
    const before = decodeCursor(input.cursor);
    const limit = pageLimit(input.limit);
    const rows = await tx
      .select({ ...paymentColumns, userName: users.name })
      .from(payments)
      .leftJoin(users, eq(users.id, payments.userId))
      .where(
        and(
          inScope(actor, 'payments.read', payments.countryCode),
          isNotNull(payments.paidAt),
          before ? lt(payments.id, before) : undefined,
        ),
      )
      .orderBy(desc(payments.id))
      .limit(limit + 1);
    return toPage(rows, limit);
  });
}

/** Gives back a plan or promotion payment, or all rewards of a payment that the platform still holds. */
export function refundPayment(
  db: Db,
  identity: ActorIdentity,
  input: { id: string; reason: string },
  meta: RequestMeta,
): Promise<{ id: string }> {
  return asAdmin(db, identity, 'payments.manage', async (tx, actor) => {
    const reason = checkReason(input.reason);
    const [found] = isUuid(input.id)
      ? await tx.select().from(payments).where(eq(payments.id, input.id))
      : [];
    if (!found || !can(actor, 'payments.read', found)) throw new NotFoundError();
    if (!can(actor, 'payments.manage', found)) throw new ForbiddenError();
    if (found.userId === actor.userId) {
      throw new ForbiddenError('You cannot refund your own payment.');
    }
    await record(tx, {
      actorUserId: actor.userId,
      action: 'payment.refunded',
      targetType: 'payment',
      targetId: found.id,
      countryCode: found.countryCode,
      requestId: meta.requestId,
      metadata: { reason },
    });
    // An error after this line also removes the audit event.
    await becomeSystem(tx);
    const payment = await lockPayment(tx, found.id);
    if (payment.status !== 'paid') {
      throw new ConflictError(`The state of this payment is ${payment.status}.`);
    }
    if (payment.kind === 'plan') {
      const { amount, tax } = payment;
      await tx.update(payments).set({ status: 'refunded' }).where(eq(payments.id, payment.id));
      await stopPlan(tx, payment.id);
      if (payment.provider === PARTNER_PROVIDER) {
        // The partner has the money and gives it back. The platform sends nothing (rule 24.4).
        const { countryCode, currency, providerRef } = payment;
        const partnerId = (providerRef as string).slice(0, 36);
        await post(tx, { countryCode, currency, paymentId: payment.id, partnerId }, [
          ['partner_payable', -amount],
          ['plan_income', amount - tax],
          ['tax_payable', tax],
        ]);
        return { id: payment.id };
      }
      await addRefund(tx, {
        payment,
        amount,
        reason,
        from: [
          ['plan_income', amount - tax],
          ['tax_payable', tax],
        ],
      });
      return { id: payment.id };
    }
    if (payment.positionId) {
      const { position } = await lockPosition(tx, payment.positionId);
      if (position.startsAt.getTime() <= Date.now()) {
        throw new ConflictError('This promotion started. A refund is not possible.');
      }
      await refundPromotion(tx, payment, reason);
      return { id: payment.id };
    }
    if (payment.ruleId) {
      // The money that the agent did not use goes back. A seller that works gets its result first.
      await endRule(tx, payment.ruleId);
      return { id: payment.id };
    }
    const openDisputes = await tx.$count(
      disputes,
      and(eq(disputes.referralId, payment.referralId as string), eq(disputes.status, 'open')),
    );
    if (openDisputes > 0) throw new ConflictError('Decide the dispute of this referral first.');
    const held = await tx
      .select()
      .from(rewards)
      .where(and(eq(rewards.paymentId, payment.id), eq(rewards.status, 'held')));
    if (held.length === 0) throw new ConflictError('The platform holds no money of this payment.');
    for (const reward of held) await refundReward(tx, payment, reward, reason);
    return { id: payment.id };
  });
}

export function listPayouts(db: Db, identity: ActorIdentity, input: PageInput) {
  return asAdmin(db, identity, 'payments.read', async (tx, actor) => {
    const before = decodeCursor(input.cursor);
    const limit = pageLimit(input.limit);
    const rows = await tx
      .select({ ...payoutColumns, userName: users.name })
      .from(payouts)
      .leftJoin(users, eq(users.id, payouts.userId))
      .where(
        and(
          inScope(actor, 'payments.read', payouts.countryCode),
          before ? lt(payouts.id, before) : undefined,
        ),
      )
      .orderBy(desc(payouts.id))
      .limit(limit + 1);
    return toPage(rows, limit);
  });
}

/** Stops a payout for an examination, or lets it continue (rule 16.4). */
export function holdPayout(
  db: Db,
  identity: ActorIdentity,
  input: { id: string; isHeld: boolean; reason: string },
  meta: RequestMeta,
): Promise<{ id: string }> {
  return asAdmin(db, identity, 'payments.manage', async (tx, actor) => {
    const reason = checkReason(input.reason);
    const [found] = isUuid(input.id)
      ? await tx.select().from(payouts).where(eq(payouts.id, input.id))
      : [];
    if (!found || !can(actor, 'payments.read', found)) throw new NotFoundError();
    if (!can(actor, 'payments.manage', found)) throw new ForbiddenError();
    if (found.userId === actor.userId) {
      throw new ForbiddenError('You cannot change your own payout.');
    }
    await record(tx, {
      actorUserId: actor.userId,
      action: input.isHeld ? 'payout.held' : 'payout.released',
      targetType: 'payout',
      targetId: found.id,
      countryCode: found.countryCode,
      requestId: meta.requestId,
      metadata: { reason },
    });
    await becomeSystem(tx);
    const changed = await tx
      .update(payouts)
      .set({ onHold: input.isHeld })
      .where(
        and(
          eq(payouts.id, found.id),
          eq(payouts.status, 'pending'),
          sql`${payouts.onHold} <> ${input.isHeld}`,
        ),
      )
      .returning({ id: payouts.id });
    if (changed.length === 0) throw new ConflictError('This change is not possible now.');
    return { id: found.id };
  });
}

/** The rewards that wait for an administrator, for example after a payment reversal. */
export const listHeldRewards = (db: Db, identity: ActorIdentity, input: PageInput) =>
  asAdmin(db, identity, 'payments.read', async (tx, actor) => {
    const before = decodeCursor(input.cursor);
    const limit = pageLimit(input.limit);
    const rows = await tx
      .select({
        id: rewards.id,
        userName: users.name,
        needTitle: needs.title,
        kind: rewards.kind,
        countryCode: rewards.countryCode,
        amount: rewards.amount,
        currency: rewards.currency,
        status: rewards.status,
        paymentStatus: payments.status,
        createdAt: rewards.createdAt,
      })
      .from(rewards)
      .innerJoin(payments, eq(payments.id, rewards.paymentId))
      .innerJoin(referrals, eq(referrals.id, rewards.referralId))
      .innerJoin(needs, eq(needs.id, referrals.needId))
      .leftJoin(users, eq(users.id, rewards.userId))
      .where(
        and(
          inScope(actor, 'payments.read', rewards.countryCode),
          eq(rewards.onHold, true),
          inArray(rewards.status, ['held', 'available']),
          before ? lt(rewards.id, before) : undefined,
        ),
      )
      .orderBy(desc(rewards.id))
      .limit(limit + 1);
    return toPage(rows, limit);
  });

/** Stops a reward for an examination, or releases it (rule 16.4). */
export const holdReward = (
  db: Db,
  identity: ActorIdentity,
  input: { id: string; isHeld: boolean; reason: string },
  meta: RequestMeta,
): Promise<{ id: string }> =>
  asAdmin(db, identity, 'payments.manage', async (tx, actor) => {
    const reason = checkReason(input.reason);
    const [found] = isUuid(input.id)
      ? await tx.select().from(rewards).where(eq(rewards.id, input.id))
      : [];
    if (!found || !can(actor, 'payments.read', found)) throw new NotFoundError();
    if (!can(actor, 'payments.manage', found)) throw new ForbiddenError();
    if (found.userId === actor.userId) {
      throw new ForbiddenError('You cannot change your own reward.');
    }
    await record(tx, {
      actorUserId: actor.userId,
      action: input.isHeld ? 'reward.held' : 'reward.released',
      targetType: 'reward',
      targetId: found.id,
      countryCode: found.countryCode,
      requestId: meta.requestId,
      metadata: { reason },
    });
    // An error after this line also removes the audit event.
    await becomeSystem(tx);
    const changed = await tx
      .update(rewards)
      .set({ onHold: input.isHeld })
      .where(
        and(
          eq(rewards.id, found.id),
          inArray(rewards.status, ['held', 'available']),
          sql`${rewards.onHold} <> ${input.isHeld}`,
        ),
      )
      .returning({ id: rewards.id });
    if (changed.length === 0) throw new ConflictError('This change is not possible now.');
    return { id: found.id };
  });
