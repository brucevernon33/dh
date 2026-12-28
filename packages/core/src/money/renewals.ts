import { type Db, schema, type Tx, withContext } from '@dh/db';
import { and, asc, eq, isNull, lte, sql } from 'drizzle-orm';
import { enqueue } from '../outbox/index.ts';
import { applyEvent } from './payments.ts';
import { endRenewal, readOwnPrice, readPlan } from './plans.ts';
import { asProviders, type PaymentProvider, type PaymentProviders } from './provider.ts';
import { DAY, lockPerson, type Payment } from './shared.ts';

const { payments, planRenewals, subscriptions, users } = schema;

/**
 * A provider keeps an idempotency key for 24 hours. In this time, a repeated call for the same
 * payment cannot charge a second time. Then the payment ends, and the next attempt is a new one.
 */
const ATTEMPT_HOURS = 20;

const lastEnd = sql`(select max(${subscriptions.endsAt}) from ${subscriptions}
  where ${subscriptions.userId} = ${planRenewals.userId} and ${subscriptions.stoppedAt} is null)`;

/** Tells the person that nothing was charged, and ends the consent. */
async function giveUp(tx: Tx, userId: string, endsAt: Date | null): Promise<void> {
  if (!(await endRenewal(tx, userId))) return;
  await enqueue(tx, {
    topic: 'plan.renewal_stopped',
    payload: { userId },
    idempotencyKey: `plan.renewal_stopped:${userId}:${endsAt?.getTime() ?? 0}`,
  });
}

/** Saves the payment before the call. Thus, a crash cannot cause a second charge. */
async function prepare(
  tx: Tx,
  providers: PaymentProviders,
  userId: string,
): Promise<{ payment: Payment; provider: PaymentProvider; chargeRef: string } | null> {
  await lockPerson(tx, userId);
  const [renewal] = await tx
    .select()
    .from(planRenewals)
    .where(and(eq(planRenewals.userId, userId), isNull(planRenewals.stoppedAt)));
  const plan = await readPlan(tx, userId);
  // The person paid a new year, or the plan ended more than 3 days ago.
  if (!renewal) return null;
  if (plan.endsAt === null) {
    await giveUp(tx, userId, null);
    return null;
  }
  if (plan.endsAt.getTime() > Date.now() + DAY) return null;
  const price = await readOwnPrice(tx, userId);
  const provider = price && providers.forCountry(price.countryCode);
  if (
    !price ||
    provider?.name !== renewal.provider ||
    !provider.renewals?.isPossible(price.countryCode) ||
    price.currency !== renewal.currency ||
    price.total > renewal.maxAmount
  ) {
    await giveUp(tx, userId, plan.endsAt);
    return null;
  }
  const [open] = await tx
    .select()
    .from(payments)
    .where(
      and(
        eq(payments.userId, userId),
        eq(payments.renewal, 'charge'),
        eq(payments.status, 'pending'),
        sql`${payments.expiresAt} > now()`,
      ),
    );
  if (open) return { payment: open, provider, chargeRef: renewal.chargeRef };
  const [payment] = await tx
    .insert(payments)
    .values({
      userId,
      kind: 'plan',
      renewal: 'charge',
      priceId: price.id,
      countryCode: price.countryCode,
      amount: price.total,
      tax: price.tax,
      currency: price.currency,
      provider: provider.name,
      expiresAt: new Date(Date.now() + (ATTEMPT_HOURS / 24) * DAY),
    })
    .returning();
  return { payment: payment as Payment, provider, chargeRef: renewal.chargeRef };
}

async function renew(db: Db, providers: PaymentProviders, userId: string): Promise<boolean> {
  const ready = await withContext(db, 'system', (tx) => prepare(tx, providers, userId));
  if (!ready?.provider.renewals) return false;
  const { payment, provider, chargeRef } = ready;
  const { id, amount, currency } = payment;
  // An error here keeps the payment open. The next call has the same idempotency key.
  const result = await ready.provider.renewals.charge({ id, amount, currency, chargeRef });
  if (result.status !== 'waiting') {
    await applyEvent(db, provider, {
      id: `renewal-${id}`,
      type: result.status,
      paymentId: id,
      ...(result.status === 'paid' && { chargeRef: result.chargeRef }),
      amount,
      currency,
    });
  }
  await withContext(db, 'system', async (tx) => {
    await tx
      .update(planRenewals)
      .set({ nextAttemptAt: new Date(Date.now() + DAY) })
      .where(eq(planRenewals.userId, userId));
    if (result.status === 'failed') {
      await enqueue(tx, {
        topic: 'plan.renewal_failed',
        payload: { userId },
        idempotencyKey: `plan.renewal_failed:${id}`,
      });
    }
  });
  return result.status === 'paid';
}

/**
 * Charges the plans that end in one day or that ended, for persons who permitted it (rules 21.5.3
 * and 24.2). It tries one time each day, until 3 days after the end. The worker calls this function.
 */
export async function renewPlans(
  db: Db,
  providers: PaymentProvider | PaymentProviders,
  onError?: (error: unknown) => void,
  limit = 200,
): Promise<number> {
  const due = await withContext(db, 'system', (tx) =>
    tx
      .select({ userId: planRenewals.userId })
      .from(planRenewals)
      .innerJoin(users, eq(users.id, planRenewals.userId))
      .where(
        and(
          isNull(planRenewals.stoppedAt),
          lte(planRenewals.nextAttemptAt, sql`now()`),
          eq(users.status, 'active'),
          sql`coalesce(${lastEnd}, now()) <= now() + interval '1 day'`,
        ),
      )
      .orderBy(asc(planRenewals.nextAttemptAt))
      .limit(limit),
  );
  let renewed = 0;
  for (const { userId } of due) {
    try {
      if (await renew(db, asProviders(providers), userId)) renewed += 1;
    } catch (error) {
      if (!onError) throw error;
      onError(error);
    }
  }
  return renewed;
}
