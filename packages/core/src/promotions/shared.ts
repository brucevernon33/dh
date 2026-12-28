import { schema, type Tx } from '@dh/db';
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import { NotFoundError } from '../errors.ts';
import { addRefund, type Payment, post } from '../money/shared.ts';

/* The functions that the payments also use. This file must not import `../money/payments.ts`. */

const { payments, promotionPeriods, promotionPositions } = schema;

export type Period = typeof promotionPeriods.$inferSelect;
export type Position = typeof promotionPositions.$inferSelect;
/** `placeId` is `null` for the positions of the country. */
export type Market = { countryCode: string; placeId: string | null };

/** The changes of one hour in one market occur in sequence. */
export async function lockPeriod(
  tx: Tx,
  { countryCode, placeId, startsAt }: Market & { startsAt: Date },
): Promise<void> {
  const key = `dh.promotion:${countryCode}:${placeId ?? ''}:${startsAt.toISOString()}`;
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
}

/** Locks the hour of a position, and reads the position after the lock. */
export async function lockPosition(
  tx: Tx,
  id: string,
): Promise<{ position: Position; period: Period }> {
  const read = () =>
    tx
      .select({ position: promotionPositions, period: promotionPeriods })
      .from(promotionPositions)
      .innerJoin(promotionPeriods, eq(promotionPeriods.id, promotionPositions.periodId))
      .where(eq(promotionPositions.id, id));
  const [found] = await read();
  if (!found) throw new NotFoundError();
  await lockPeriod(tx, found.period);
  const [current] = await read();
  return current as { position: Position; period: Period };
}

/** The payment came. Returns `false` if the position is not free for this buyer any more. */
export async function applyPromotionPayment(tx: Tx, payment: Payment): Promise<boolean> {
  const { position } = await lockPosition(tx, payment.positionId as string);
  if (position.status !== 'waiting' || position.startsAt.getTime() <= Date.now()) return false;
  await tx
    .update(promotionPositions)
    .set({ status: 'paid' })
    .where(eq(promotionPositions.id, position.id));
  const { amount, tax, countryCode, currency, id: paymentId } = payment;
  await post(tx, { countryCode, currency, paymentId }, [
    ['provider', amount],
    ['promotion_income', tax - amount],
    ['tax_payable', -tax],
  ]);
  return true;
}

/** The position becomes free. A position that ended stays the same. */
export async function endPosition(tx: Tx, positionId: string): Promise<void> {
  await tx
    .update(promotionPositions)
    .set({ status: 'ended' })
    .where(
      and(
        eq(promotionPositions.id, positionId),
        inArray(promotionPositions.status, ['waiting', 'paid']),
      ),
    );
}

/** Gives back the full price and the tax. */
export async function refundPromotion(tx: Tx, payment: Payment, reason: string): Promise<void> {
  const { amount, tax } = payment;
  await tx
    .update(payments)
    .set({ status: 'refunded' })
    .where(and(eq(payments.id, payment.id), ne(payments.status, 'refunded')));
  await endPosition(tx, payment.positionId as string);
  await addRefund(tx, {
    payment,
    amount,
    reason,
    from: [
      ['promotion_income', amount - tax],
      ['tax_payable', tax],
    ],
  });
}
