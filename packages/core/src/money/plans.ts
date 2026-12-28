import { type ActorIdentity, type Db, schema, type Tx, withActor, withContext } from '@dh/db';
import { and, asc, desc, eq, isNull, or, sql } from 'drizzle-orm';
import { record } from '../audit/index.ts';
import { ConflictError, NotFoundError } from '../errors.ts';
import type { RequestMeta } from '../meta.ts';
import { enqueue } from '../outbox/index.ts';
import { freeActionKeys } from './access.ts';
import { readCredits } from './credits.ts';
import { asProviders, type PaymentProvider, type PaymentProviders } from './provider.ts';
import {
  becomeSystem,
  DAY,
  lockPerson,
  type Payment,
  type Price,
  readPrices,
  share,
} from './shared.ts';

const { countryPrices, freeActions, planRenewals, subscriptions, users } = schema;

/** A renewal is possible in this time before the end. */
const RENEWAL_DAYS = 30;
const GRACE_DAYS = 3;
/** The reminder goes out 30 days before the end, and a payment is possible 3 days after it. */
const NOTICE_DAYS = RENEWAL_DAYS + GRACE_DAYS + 1;

export type PlanStatus = 'none' | 'active' | 'grace';

/** The prices of the active countries. This is public data (rule 21.1.4). */
export const listPrices = (db: Db): Promise<Price[]> => readPrices(db);

export async function readPlan(
  tx: Tx,
  userId: string,
): Promise<{ status: PlanStatus; endsAt: Date | null; canPay: boolean }> {
  const rows = await tx
    .select({ startsAt: subscriptions.startsAt, endsAt: subscriptions.endsAt })
    .from(subscriptions)
    .where(
      and(
        eq(subscriptions.userId, userId),
        isNull(subscriptions.stoppedAt),
        sql`${subscriptions.endsAt} + make_interval(days => ${GRACE_DAYS}) > now()`,
      ),
    )
    .orderBy(desc(subscriptions.endsAt));
  const now = Date.now();
  const endsAt = rows[0]?.endsAt ?? null;
  const started = rows.filter((row) => row.startsAt.getTime() <= now);
  const isActive = started.some((row) => row.endsAt.getTime() > now);
  return {
    status: isActive ? 'active' : started.length > 0 ? 'grace' : 'none',
    endsAt,
    canPay: endsAt === null || endsAt.getTime() < now + RENEWAL_DAYS * DAY,
  };
}

/** The country of the account gives the price. A trip does not change it (rule 21.5.1). */
export async function readOwnPrice(tx: Tx, userId: string): Promise<Price | null> {
  const [user] = await tx
    .select({ countryCode: users.countryCode })
    .from(users)
    .where(eq(users.id, userId));
  if (!user) throw new NotFoundError();
  const [current] = await readPrices(tx, user.countryCode);
  if (!current || !(await hasRunningPlan(tx, userId))) return current ?? null;
  // A renewal gets the old price for 30 days after a higher price starts (rule 23.6).
  const [old] = await readPrices(tx, user.countryCode, new Date(Date.now() - NOTICE_DAYS * DAY));
  return old && old.total < current.total ? old : current;
}

const hasRunningPlan = async (tx: Tx, userId: string) =>
  (await tx.$count(
    subscriptions,
    and(
      eq(subscriptions.userId, userId),
      isNull(subscriptions.stoppedAt),
      sql`${subscriptions.endsAt} + make_interval(days => ${GRACE_DAYS}) > now()`,
    ),
  )) > 0;

/** The first higher price for a renewal, with the time when it operates for this person. */
async function readHigherPrice(tx: Tx, own: Price): Promise<{ total: number; from: Date } | null> {
  const next = await tx
    .select({
      planPrice: countryPrices.planPrice,
      taxBps: countryPrices.taxBps,
      startsAt: countryPrices.startsAt,
    })
    .from(countryPrices)
    .where(
      and(
        eq(countryPrices.countryCode, own.countryCode),
        eq(countryPrices.status, 'approved'),
        sql`${countryPrices.startsAt} > now() - make_interval(days => ${NOTICE_DAYS})`,
      ),
    )
    .orderBy(asc(countryPrices.startsAt));
  for (const { planPrice, taxBps, startsAt } of next) {
    const total = planPrice + share(planPrice, taxBps);
    if (total > own.total) {
      return { total, from: new Date(startsAt.getTime() + NOTICE_DAYS * DAY) };
    }
  }
  return null;
}

export function getPlan(
  db: Db,
  identity: ActorIdentity,
  providers: PaymentProvider | PaymentProviders,
) {
  const { userId } = identity;
  return withActor(db, identity, async (tx) => {
    const price = await readOwnPrice(tx, userId);
    const keys = await freeActionKeys(tx, userId);
    const credits = await readCredits(tx, userId);
    const higherPrice =
      price && (await hasRunningPlan(tx, userId)) ? await readHigherPrice(tx, price) : null;
    // An old account of this person possibly used the free action.
    await becomeSystem(tx);
    const used = await tx.$count(
      freeActions,
      or(
        eq(freeActions.userId, userId),
        eq(freeActions.emailKey, keys.emailKey),
        keys.phoneKey ? eq(freeActions.phoneKey, keys.phoneKey) : undefined,
      ),
    );
    const [renewal] = await tx
      .select({ maxAmount: planRenewals.maxAmount, currency: planRenewals.currency })
      .from(planRenewals)
      .where(and(eq(planRenewals.userId, userId), isNull(planRenewals.stoppedAt)));
    const { renewals } = asProviders(providers).forCountry(price?.countryCode ?? '');
    const freeAction = used > 0 ? 'used' : price?.freeAction ? 'available' : 'off';
    return {
      ...(await readPlan(tx, userId)),
      freeAction: freeAction as 'used' | 'available' | 'off',
      credits,
      price,
      /** The automatic renewal that the person permitted (rule 24.2). */
      renewal: renewal ?? null,
      higherPrice,
      canRenew: price !== null && renewals?.isPossible(price.countryCode) === true,
    };
  });
}
export type Plan = Awaited<ReturnType<typeof getPlan>>;

/** Starts the year of a paid payment. A renewal starts at the end of the current year. */
export async function addYear(tx: Tx, payment: Payment, after: Date | null): Promise<void> {
  const startsAt = after ?? new Date();
  const endsAt = new Date(startsAt);
  endsAt.setUTCFullYear(endsAt.getUTCFullYear() + 1);
  await tx.insert(subscriptions).values({
    userId: payment.userId,
    paymentId: payment.id,
    countryCode: payment.countryCode,
    startsAt,
    endsAt,
  });
}

/** Saves the consent of the person after the payment. The amount is the limit of a later charge. */
export async function saveRenewal(tx: Tx, payment: Payment, chargeRef: string): Promise<void> {
  const values = {
    provider: payment.provider,
    chargeRef,
    maxAmount: payment.amount,
    currency: payment.currency,
    consentedAt: payment.createdAt,
    nextAttemptAt: new Date(),
    stoppedAt: null,
  };
  await tx
    .insert(planRenewals)
    .values({ userId: payment.userId, ...values })
    .onConflictDoUpdate({ target: planRenewals.userId, set: values });
}

/** Ends the year of a payment that went back, and the automatic renewal. */
export async function stopPlan(tx: Tx, paymentId: string): Promise<void> {
  const stopped = await tx
    .update(subscriptions)
    .set({ stoppedAt: new Date() })
    .where(and(eq(subscriptions.paymentId, paymentId), isNull(subscriptions.stoppedAt)))
    .returning({ userId: subscriptions.userId });
  for (const { userId } of stopped) await endRenewal(tx, userId);
}

export async function endRenewal(tx: Tx, userId: string): Promise<boolean> {
  const ended = await tx
    .update(planRenewals)
    .set({ stoppedAt: new Date() })
    .where(and(eq(planRenewals.userId, userId), isNull(planRenewals.stoppedAt)))
    .returning({ userId: planRenewals.userId });
  return ended.length > 0;
}

/** The person stops the automatic renewal (rule 24.3). The paid year continues. */
export function stopRenewal(
  db: Db,
  identity: ActorIdentity,
  meta: RequestMeta,
): Promise<{ id: string }> {
  const { userId } = identity;
  return withActor(db, identity, async (tx) => {
    await lockPerson(tx, userId);
    const [user] = await tx
      .select({ countryCode: users.countryCode })
      .from(users)
      .where(eq(users.id, userId));
    if (!user) throw new NotFoundError();
    await record(tx, {
      actorUserId: userId,
      action: 'plan.renewal_stopped',
      targetType: 'user',
      targetId: userId,
      countryCode: user.countryCode,
      requestId: meta.requestId,
    });
    await becomeSystem(tx);
    if (!(await endRenewal(tx, userId))) throw new ConflictError('The renewal is off already.');
    return { id: userId };
  });
}

/** Sends one reminder in the last 30 days, if there is no renewal (rule 24.3). */
export function remindPlans(db: Db): Promise<number> {
  return withContext(db, 'system', async (tx) => {
    const ending = await tx
      .update(subscriptions)
      .set({ remindedAt: new Date() })
      .where(
        sql`${subscriptions.remindedAt} is null and ${subscriptions.stoppedAt} is null
          and ${subscriptions.endsAt} between now() and now() + make_interval(days => ${RENEWAL_DAYS})
          and not exists (select 1 from ${subscriptions} later
            where later.user_id = ${subscriptions.userId} and later.stopped_at is null
              and later.ends_at > ${subscriptions.endsAt})`,
      )
      .returning({ id: subscriptions.id, userId: subscriptions.userId });
    for (const { id, userId } of ending) {
      await enqueue(tx, {
        topic: 'plan.ending',
        payload: { userId },
        idempotencyKey: `plan.ending:${id}`,
      });
    }
    return ending.length;
  });
}
