import { type Db, schema, type Tx, withContext } from '@dh/db';
import { and, desc, eq, lte, sql } from 'drizzle-orm';
import { uuidv7 } from '../uuid.ts';

const { countries, countryPrices, ledgerEntries, payments, refunds, rewards } = schema;

export type Payment = typeof payments.$inferSelect;
export type Reward = typeof rewards.$inferSelect;

export const DAY = 86_400_000;
const FULL = 10_000;
/** Rounds down. The product of the largest fee and the largest share is a safe integer. */
export const share = (amount: number, bps: number) => Math.floor((amount * bps) / FULL);

/**
 * Only the `system` context can write money. Call this function after all checks of the actor.
 * The transaction loses the rights of the actor.
 */
export async function becomeSystem(tx: Tx): Promise<void> {
  await tx.execute(sql`select app.begin_context('system')`);
}

/** Two changes of the plan or of the payouts of one person occur in sequence. */
export async function lockPerson(tx: Tx, userId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`dh.money:${userId}`}, 0))`);
}

type Account = (typeof schema.ledgerAccount.enumValues)[number];
type Subject = {
  countryCode: string;
  currency: string;
  paymentId?: string;
  rewardId?: string;
  payoutId?: string;
  /** The person of `referrer_payable` and `payout_payable`. */
  userId?: string;
  /** The partner of `partner_payable`. */
  partnerId?: string | null;
};

/** Writes one balanced transaction. A positive amount is a debit. */
export async function post(
  tx: Tx,
  subject: Subject,
  lines: readonly (readonly [Account, number])[],
): Promise<void> {
  const { userId, partnerId, ...common } = subject;
  const transactionId = uuidv7();
  await tx.insert(ledgerEntries).values(
    lines
      .filter(([, amount]) => amount !== 0)
      .map(([account, amount]) => ({
        ...common,
        id: uuidv7(),
        transactionId,
        account,
        amount,
        userId: account === 'referrer_payable' || account === 'payout_payable' ? userId : null,
        partnerId: account === 'partner_payable' ? partnerId : null,
      })),
  );
}

type RefundInput = {
  payment: Payment;
  rewardId?: string;
  amount: number;
  reason: string;
  /** The accounts that lose the money. */
  from: readonly (readonly [Account, number])[];
};

/** Saves a refund. The worker sends it to the provider. */
export async function addRefund(tx: Tx, input: RefundInput): Promise<void> {
  const { payment, rewardId, amount, reason, from } = input;
  const { countryCode, currency } = payment;
  await tx.insert(refunds).values({
    id: uuidv7(),
    paymentId: payment.id,
    rewardId: rewardId ?? null,
    userId: payment.userId,
    countryCode,
    amount,
    currency,
    reason,
  });
  await post(tx, { countryCode, currency, paymentId: payment.id, ...(rewardId && { rewardId }) }, [
    ...from,
    ['refund_payable', -amount],
  ]);
}

/** The newest approved price that started. */
export async function readPrices(tx: Tx | Db, countryCode?: string, before?: Date) {
  const rows = await tx
    .selectDistinctOn([countries.name, countries.code], {
      id: countryPrices.id,
      countryCode: countries.code,
      countryName: countries.name,
      currency: countries.currency,
      planPrice: countryPrices.planPrice,
      commissionBps: countryPrices.commissionBps,
      taxBps: countryPrices.taxBps,
      promotionPrice: countryPrices.promotionPrice,
      freeAction: countries.freeActionEnabled,
      refundRules: countries.refundRules,
    })
    .from(countryPrices)
    .innerJoin(countries, eq(countries.code, countryPrices.countryCode))
    .where(
      and(
        eq(countryPrices.status, 'approved'),
        before ? lte(countryPrices.startsAt, before) : sql`${countryPrices.startsAt} <= now()`,
        countryCode ? eq(countries.code, countryCode) : eq(countries.status, 'active'),
      ),
    )
    .orderBy(countries.name, countries.code, desc(countryPrices.startsAt), desc(countryPrices.id));
  return rows.map((row) => {
    const tax = share(row.planPrice, row.taxBps);
    return { ...row, tax, total: row.planPrice + tax };
  });
}
export type Price = Awaited<ReturnType<typeof readPrices>>[number];

/** Does `work` for each id in its own transaction. One failure does not stop the others. */
export async function forEachId(
  db: Db,
  ids: readonly string[],
  work: (tx: Tx, id: string) => Promise<boolean>,
  onError?: (error: unknown) => void,
): Promise<number> {
  let done = 0;
  for (const id of ids) {
    try {
      if (await withContext(db, 'system', (tx) => work(tx, id))) done += 1;
    } catch (error) {
      if (!onError) throw error;
      onError(error);
    }
  }
  return done;
}
