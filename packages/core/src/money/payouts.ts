import { type ActorIdentity, type Db, schema, type Tx, withActor, withContext } from '@dh/db';
import { and, asc, desc, eq, inArray, isNull, lt } from 'drizzle-orm';
import { record } from '../audit/index.ts';
import { ConflictError } from '../errors.ts';
import type { RequestMeta } from '../meta.ts';
import { enqueue } from '../outbox/index.ts';
import { decodeCursor, type PageInput, pageLimit, toPage } from '../page.ts';
import { uuidv7 } from '../uuid.ts';
import { readAccount } from './payout-accounts.ts';
import { asProviders, type PaymentProvider, type PaymentProviders } from './provider.ts';
import { becomeSystem, forEachId, lockPerson, post } from './shared.ts';

const { agentOrders, payments, payouts, refunds, rewards } = schema;

export const payoutColumns = {
  id: payouts.id,
  countryCode: payouts.countryCode,
  amount: payouts.amount,
  currency: payouts.currency,
  status: payouts.status,
  onHold: payouts.onHold,
  sentAt: payouts.sentAt,
  createdAt: payouts.createdAt,
};

/** Asks for all available rewards and agent sales in one currency. Each country gets its own payout. */
export function requestPayout(
  db: Db,
  providers: PaymentProvider | PaymentProviders,
  identity: ActorIdentity,
  currency: string,
  meta: RequestMeta,
) {
  const { userId } = identity;
  return withActor(db, identity, async (tx) => {
    await lockPerson(tx, userId);
    const available = and(
      eq(rewards.userId, userId),
      eq(rewards.currency, currency),
      eq(rewards.status, 'available'),
      eq(rewards.onHold, false),
    );
    const sold = and(
      eq(agentOrders.sellerUserId, userId),
      eq(agentOrders.currency, currency),
      eq(agentOrders.status, 'passed'),
      isNull(agentOrders.payoutId),
      eq(agentOrders.onHold, false),
    );
    const countries = await tx
      .selectDistinct({ code: rewards.countryCode })
      .from(rewards)
      .where(available)
      .union(tx.selectDistinct({ code: agentOrders.countryCode }).from(agentOrders).where(sold));
    const ids = new Map(countries.map(({ code }) => [code, uuidv7()]));
    for (const { code } of countries) {
      const provider = asProviders(providers).forCountry(code);
      if (!provider.payOut) {
        throw new ConflictError('Payouts are not available yet. Your money stays in your account.');
      }
      if (provider.accounts && !(await readAccount(tx, userId, provider.name))?.isReady) {
        throw new ConflictError('Set up your payout account first.');
      }
    }
    // The audit event needs the context of the person. An error removes it.
    for (const [countryCode, id] of ids) {
      await record(tx, {
        actorUserId: userId,
        action: 'payout.requested',
        targetType: 'payout',
        targetId: id,
        countryCode,
        requestId: meta.requestId,
      });
    }
    await becomeSystem(tx);
    const added = [];
    for (const [countryCode, id] of ids) {
      const chosen = await tx
        .select()
        .from(rewards)
        .where(and(available, eq(rewards.countryCode, countryCode)))
        .for('update');
      const sales = await tx
        .select({
          id: agentOrders.id,
          amount: agentOrders.price,
          commission: agentOrders.commission,
        })
        .from(agentOrders)
        .where(and(sold, eq(agentOrders.countryCode, countryCode)))
        .for('update');
      const amount = [...chosen, ...sales].reduce(
        (sum, item) => sum + item.amount - item.commission,
        0,
      );
      if (amount === 0) throw new ConflictError('The rewards changed. Try again.');
      const [payout] = await tx
        .insert(payouts)
        .values({
          id,
          userId,
          countryCode,
          amount,
          currency,
          provider: asProviders(providers).forCountry(countryCode).name,
        })
        .returning(payoutColumns);
      await tx
        .update(rewards)
        .set({ status: 'paid', payoutId: id })
        .where(
          inArray(
            rewards.id,
            chosen.map((item) => item.id),
          ),
        );
      await tx
        .update(agentOrders)
        .set({ payoutId: id })
        .where(
          inArray(
            agentOrders.id,
            sales.map((item) => item.id),
          ),
        );
      await post(tx, { countryCode, currency, payoutId: id, userId }, [
        ['referrer_payable', amount],
        ['payout_payable', -amount],
      ]);
      if (payout) added.push(payout);
    }
    if (added.length === 0) throw new ConflictError('There is no reward to pay out.');
    return added;
  });
}
export type Payout = Awaited<ReturnType<typeof requestPayout>>[number];

export function listPayouts(db: Db, identity: ActorIdentity, page: PageInput) {
  return withActor(db, identity, async (tx) => {
    const before = decodeCursor(page.cursor);
    const limit = pageLimit(page.limit);
    const rows = await tx
      .select(payoutColumns)
      .from(payouts)
      .where(and(eq(payouts.userId, identity.userId), before ? lt(payouts.id, before) : undefined))
      .orderBy(desc(payouts.id))
      .limit(limit + 1);
    return toPage(rows, limit);
  });
}

/** The row lock stays during the call. Thus, a hold or a reversal waits for the result. */
async function sendRefund(tx: Tx, provider: PaymentProvider, id: string): Promise<boolean> {
  const [refund] = await tx
    .select()
    .from(refunds)
    .where(and(eq(refunds.id, id), eq(refunds.status, 'pending')))
    .for('update', { skipLocked: true });
  if (!refund) return false;
  const { amount, countryCode, currency, paymentId, rewardId, userId } = refund;
  const [payment] = await tx
    .select({ chargeRef: payments.chargeRef })
    .from(payments)
    .where(eq(payments.id, paymentId));
  const { ref } = await provider.refund({
    id,
    amount,
    currency,
    chargeRef: payment?.chargeRef ?? null,
  });
  await tx
    .update(refunds)
    .set({ status: 'sent', providerRef: ref, sentAt: new Date() })
    .where(eq(refunds.id, id));
  await post(tx, { countryCode, currency, paymentId, ...(rewardId && { rewardId }) }, [
    ['refund_payable', amount],
    ['provider', -amount],
  ]);
  await enqueue(tx, {
    topic: 'refund.sent',
    payload: { userId },
    idempotencyKey: `refund.sent:${id}`,
  });
  return true;
}

async function sendPayout(tx: Tx, provider: PaymentProvider, id: string): Promise<boolean> {
  const [payout] = await tx
    .select()
    .from(payouts)
    .where(and(eq(payouts.id, id), eq(payouts.status, 'pending'), eq(payouts.onHold, false)))
    .for('update', { skipLocked: true });
  if (!payout || !provider.payOut) return false;
  const { amount, countryCode, currency, userId } = payout;
  const accountRef = (await readAccount(tx, userId, provider.name))?.accountRef ?? null;
  const { ref } = await provider.payOut({ id, amount, currency, userId, accountRef });
  await tx
    .update(payouts)
    .set({ status: 'sent', providerRef: ref, sentAt: new Date() })
    .where(eq(payouts.id, id));
  await post(tx, { countryCode, currency, payoutId: id, userId }, [
    ['payout_payable', amount],
    ['provider', -amount],
  ]);
  await enqueue(tx, {
    topic: 'payout.sent',
    payload: { userId },
    idempotencyKey: `payout.sent:${id}`,
  });
  return true;
}

/** Sends the refunds and payouts to the provider. The worker calls this function. */
export async function sendTransfers(
  db: Db,
  providers: PaymentProvider | PaymentProviders,
  onError?: (error: unknown) => void,
  limit = 200,
): Promise<number> {
  let sent = 0;
  for (const provider of asProviders(providers).all) {
    sent += await sendFor(db, provider, onError, limit);
  }
  return sent;
}

async function sendFor(
  db: Db,
  provider: PaymentProvider,
  onError: ((error: unknown) => void) | undefined,
  limit: number,
): Promise<number> {
  const waiting = await withContext(db, 'system', async (tx) => ({
    refunds: await tx
      .select({ id: refunds.id })
      .from(refunds)
      .innerJoin(payments, eq(payments.id, refunds.paymentId))
      .where(and(eq(refunds.status, 'pending'), eq(payments.provider, provider.name)))
      .orderBy(asc(refunds.id))
      .limit(limit),
    payouts: await tx
      .select({ id: payouts.id })
      .from(payouts)
      .where(
        and(
          eq(payouts.status, 'pending'),
          eq(payouts.onHold, false),
          eq(payouts.provider, provider.name),
        ),
      )
      .orderBy(asc(payouts.id))
      .limit(limit),
  }));
  const ids = (rows: { id: string }[]) => rows.map((row) => row.id);
  return (
    (await forEachId(db, ids(waiting.refunds), (tx, id) => sendRefund(tx, provider, id), onError)) +
    (await forEachId(db, ids(waiting.payouts), (tx, id) => sendPayout(tx, provider, id), onError))
  );
}
