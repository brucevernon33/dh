import { type ActorIdentity, type Db, schema, type Tx, withActor, withContext } from '@dh/db';
import { and, asc, desc, eq, inArray, isNull, lt, ne, type SQL, sql } from 'drizzle-orm';
import { enqueue } from '../outbox/index.ts';
import { decodeCursor, type PageInput, pageLimit, toPage } from '../page.ts';
import { HOLD_DAYS, lockReferral } from '../referrals/shared.ts';
import { addRefund, forEachId, type Payment, post, type Reward } from './shared.ts';

const { agentOrders, disputes, needs, outboxEvents, payments, referrals, rewards } = schema;

/** The first reminder and the last reminder, in days after the acceptance. */
const HOLD_REMINDER_DAYS = [60, 75] as const;

/** The requester reported no result. */
const isWithoutResult = sql`${rewards.kind} = 'success'
  and ${referrals.status} in ('accepted', 'in_progress')`;
const acceptedBefore = (days: number) =>
  sql`${referrals.acceptedAt} <= now() - make_interval(days => ${days})`;
const holdEnded = sql`(${isWithoutResult} and ${acceptedBefore(HOLD_DAYS)})`;

/** A decision of a dispute has effect immediately. An open dispute stops each change. */
const releaseIsDue = sql`case
  when ${disputes.status} = 'resolved' then ${disputes.decidedFor} = 'referrer'
  when ${disputes.status} = 'open' then false
  when ${rewards.kind} = 'accepted' then ${referrals.acceptedAt} <= now() - interval '7 days'
  else ${referrals.status} = 'successful'
    and ${referrals.statusChangedAt} <= now() - interval '7 days' end`;
const refundIsDue = sql`case
  when ${disputes.status} = 'resolved' then ${disputes.decidedFor} = 'requester'
  when ${disputes.status} = 'open' then false
  else ${holdEnded} or (${rewards.kind} = 'success' and ${referrals.status} = 'rejected'
    and ${referrals.statusChangedAt} <= now() - interval '30 days') end`;

const selectDue = (tx: Tx, filter?: SQL) =>
  tx
    .select({
      reward: rewards,
      payment: payments,
      isRelease: sql<boolean>`${releaseIsDue}`,
      isHoldEnd: sql<boolean>`${holdEnded}`,
    })
    .from(rewards)
    .innerJoin(referrals, eq(referrals.id, rewards.referralId))
    .innerJoin(payments, eq(payments.id, rewards.paymentId))
    .leftJoin(disputes, eq(disputes.referralId, rewards.referralId))
    .where(
      and(
        eq(rewards.status, 'held'),
        eq(rewards.onHold, false),
        sql`(${releaseIsDue} or ${refundIsDue})`,
        filter,
      ),
    )
    .orderBy(asc(rewards.id));

async function release(tx: Tx, reward: Reward): Promise<void> {
  const { id, amount, commission, countryCode, currency, paymentId, userId } = reward;
  const { partnerId, partnerShare } = reward;
  await tx
    .update(rewards)
    .set({ status: 'available', availableAt: new Date() })
    .where(eq(rewards.id, id));
  await post(tx, { countryCode, currency, paymentId, rewardId: id, userId, partnerId }, [
    ['held_rewards', amount],
    ['referrer_payable', commission - amount],
    // The partner gets a part of the commission, not of the reward (rule 10.10).
    ['commission_income', partnerShare - commission],
    ['partner_payable', -partnerShare],
  ]);
  await enqueue(tx, {
    topic: 'reward.available',
    payload: { userId },
    idempotencyKey: `reward.available:${id}`,
  });
}

/** Gives a held reward back to the requester. The caller holds the lock of the referral. */
export async function refundReward(
  tx: Tx,
  payment: Payment,
  { id, amount }: Reward,
  reason: string,
): Promise<void> {
  await tx.update(rewards).set({ status: 'refunded' }).where(eq(rewards.id, id));
  await addRefund(tx, {
    payment,
    rewardId: id,
    amount,
    reason,
    from: [['held_rewards', amount]],
  });
  const others = await tx.$count(
    rewards,
    and(eq(rewards.paymentId, payment.id), ne(rewards.status, 'refunded')),
  );
  if (others === 0) {
    await tx.update(payments).set({ status: 'refunded' }).where(eq(payments.id, payment.id));
  }
}

/** Releases or refunds the held rewards whose time came. The worker calls this function. */
export async function settleRewards(
  db: Db,
  onError?: (error: unknown) => void,
  limit = 200,
): Promise<number> {
  const due = await withContext(db, 'system', (tx) => selectDue(tx).limit(limit));
  const ids = [...new Set(due.map(({ reward }) => reward.referralId))];
  return forEachId(
    db,
    ids,
    async (tx, referralId) => {
      await lockReferral(tx, referralId);
      // The state possibly changed before the lock.
      for (const { reward, payment, isRelease, isHoldEnd } of await selectDue(
        tx,
        eq(rewards.referralId, referralId),
      )) {
        if (isRelease) await release(tx, reward);
        else await refundReward(tx, payment, reward, isHoldEnd ? 'hold_limit' : 'not_earned');
        if (isHoldEnd) {
          await enqueue(tx, {
            topic: 'reward.returned',
            payload: { referralId },
            idempotencyKey: `reward.returned:${reward.id}`,
          });
        }
      }
      return true;
    },
    onError,
  );
}

/** Tells both parties that the hold ends soon. Each reminder goes out one time. */
export async function remindHolds(
  db: Db,
  onError?: (error: unknown) => void,
  limit = 200,
): Promise<number> {
  const [first, last] = HOLD_REMINDER_DAYS;
  const key = sql<string>`'reward.hold_ending:' || ${rewards.id} || ':'
    || case when ${acceptedBefore(last)} then ${last}::int else ${first}::int end`;
  const select = (tx: Tx, filter?: SQL) =>
    tx
      .select({ referralId: rewards.referralId, key })
      .from(rewards)
      .innerJoin(referrals, eq(referrals.id, rewards.referralId))
      .leftJoin(disputes, eq(disputes.referralId, rewards.referralId))
      .where(
        and(
          eq(rewards.status, 'held'),
          eq(rewards.onHold, false),
          isNull(disputes.id),
          isWithoutResult,
          acceptedBefore(first),
          sql`not ${acceptedBefore(HOLD_DAYS)}`,
          sql`not exists (select 1 from ${outboxEvents}
            where ${outboxEvents.idempotencyKey} = ${key})`,
          filter,
        ),
      )
      .orderBy(asc(rewards.id));
  const due = await withContext(db, 'system', (tx) => select(tx).limit(limit));
  return forEachId(
    db,
    due.map(({ referralId }) => referralId),
    async (tx, referralId) => {
      await lockReferral(tx, referralId);
      // The state possibly changed before the lock.
      const [row] = await select(tx, eq(rewards.referralId, referralId));
      if (!row) return false;
      await enqueue(tx, {
        topic: 'reward.hold_ending',
        payload: { referralId },
        idempotencyKey: row.key,
      });
      return true;
    },
    onError,
  );
}

const net = sql`${rewards.amount} - ${rewards.commission}`;
const total = (filter: SQL) =>
  sql<number>`coalesce(sum(${net}) filter (where ${filter}), 0)`.mapWith(Number);

const saleTotal = (filter: SQL) =>
  sql<number>`coalesce(sum(${agentOrders.price} - ${agentOrders.commission})
    filter (where ${filter}), 0)`.mapWith(Number);

/** The totals of the person in each currency, less the commission (rules 2.17 and 11.10). */
export function getEarnings(db: Db, identity: ActorIdentity) {
  return withActor(db, identity, async (tx) => {
    const earned = await tx
      .select({
        currency: rewards.currency,
        pending: total(sql`${rewards.status} = 'held' and not ${rewards.onHold}`),
        available: total(sql`${rewards.status} = 'available' and not ${rewards.onHold}`),
        onHold: total(sql`${rewards.status} in ('held', 'available') and ${rewards.onHold}`),
        paid: total(sql`${rewards.status} = 'paid'`),
      })
      .from(rewards)
      .where(eq(rewards.userId, identity.userId))
      .groupBy(rewards.currency);
    // A partner sees only its own referrals. Row-level security hides the sales from it.
    const sold = await tx
      .select({
        currency: agentOrders.currency,
        pending: saleTotal(sql`${agentOrders.status} = 'working'`),
        available: saleTotal(
          sql`${agentOrders.status} = 'passed' and ${agentOrders.payoutId} is null
            and not ${agentOrders.onHold}`,
        ),
        onHold: saleTotal(sql`${agentOrders.payoutId} is null and ${agentOrders.onHold}`),
        paid: saleTotal(sql`${agentOrders.payoutId} is not null`),
      })
      .from(agentOrders)
      .where(
        and(
          eq(agentOrders.sellerUserId, identity.userId),
          inArray(agentOrders.status, ['working', 'passed']),
        ),
      )
      .groupBy(agentOrders.currency);
    const totals = new Map<string, (typeof earned)[number]>();
    for (const row of [...earned, ...sold]) {
      const sum = totals.get(row.currency);
      totals.set(row.currency, {
        currency: row.currency,
        pending: (sum?.pending ?? 0) + row.pending,
        available: (sum?.available ?? 0) + row.available,
        onHold: (sum?.onHold ?? 0) + row.onHold,
        paid: (sum?.paid ?? 0) + row.paid,
      });
    }
    return [...totals.values()].sort((a, b) => a.currency.localeCompare(b.currency));
  });
}
export type Earnings = Awaited<ReturnType<typeof getEarnings>>[number];

/** The rewards that the actor earned as a referrer. */
export function listRewards(db: Db, identity: ActorIdentity, page: PageInput) {
  return withActor(db, identity, async (tx) => {
    const before = decodeCursor(page.cursor);
    const limit = pageLimit(page.limit);
    const rows = await tx
      .select({
        id: rewards.id,
        referralId: rewards.referralId,
        needTitle: needs.title,
        kind: rewards.kind,
        amount: rewards.amount,
        commission: rewards.commission,
        currency: rewards.currency,
        status: rewards.status,
        onHold: rewards.onHold,
        availableAt: rewards.availableAt,
        createdAt: rewards.createdAt,
      })
      .from(rewards)
      .leftJoin(referrals, eq(referrals.id, rewards.referralId))
      .leftJoin(needs, eq(needs.id, referrals.needId))
      .where(and(eq(rewards.userId, identity.userId), before ? lt(rewards.id, before) : undefined))
      .orderBy(desc(rewards.id))
      .limit(limit + 1);
    return toPage(rows, limit);
  });
}
