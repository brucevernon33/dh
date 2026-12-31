import { type ActorIdentity, type Db, schema, type Tx, withActor, withContext } from '@dh/db';
import { and, desc, eq, gt, inArray, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import { applyBudgetPayment, lockRule, reverseBudget } from '../agents/shared.ts';
import { record } from '../audit/index.ts';
import { isCheckViolation } from '../database-errors.ts';
import { ConflictError, NotFoundError, ValidationError } from '../errors.ts';
import { decodeCursor, type Page, type PageInput, pageLimit, toPage } from '../page.ts';
import { applyPromotionPayment, endPosition, lockPosition } from '../promotions/shared.ts';
import { changeRow, lockReferral, readForDecision, saveEvent } from '../referrals/shared.ts';
import { isUuid } from '../uuid.ts';
import { addYear, readOwnPrice, readPlan, saveRenewal, stopPlan } from './plans.ts';
import {
  asProviders,
  type PaymentEvent,
  type PaymentProvider,
  type PaymentProviders,
  signTestEvent,
} from './provider.ts';
import {
  addRefund,
  becomeSystem,
  lockPerson,
  type Payment,
  post,
  readPrices,
  share,
} from './shared.ts';

const {
  countries,
  countryChecks,
  invoices,
  needs,
  organisations,
  partnerShares,
  payments,
  users,
  payouts,
  providerEvents,
  referrals,
  refunds,
  rewards,
} = schema;

const CHECKOUT_MINUTES = 60;
type Kind = Payment['kind'];
const TITLES: Record<Kind, string> = {
  plan: 'Plan for one year',
  reward: 'Reward for a referral',
  promotion: 'Sponsored position',
  agent_budget: 'Spending limit of an agent',
};
const RETURN_PATHS: Record<Kind, string> = {
  plan: '/plan',
  reward: '/referrals',
  promotion: '/promotions',
  agent_budget: '/agents',
};

export type Checkout = { paymentId: string; url: string };
type NewPayment = Pick<
  typeof payments.$inferInsert,
  | 'userId'
  | 'kind'
  | 'referralId'
  | 'positionId'
  | 'ruleId'
  | 'priceId'
  | 'countryCode'
  | 'amount'
  | 'tax'
  | 'currency'
  | 'renewal'
> & {
  /** No value means: 60 minutes from now. */
  expiresAt?: Date;
};

/** Gives the open payment for this subject, or a new one. The caller holds the lock. */
export async function findOrAdd(
  tx: Tx,
  providers: PaymentProvider | PaymentProviders,
  values: NewPayment,
): Promise<Payment> {
  const provider = asProviders(providers).forCountry(values.countryCode);
  const { referralId, positionId, ruleId, userId, kind } = values;
  const subject = referralId
    ? eq(payments.referralId, referralId)
    : positionId
      ? eq(payments.positionId, positionId)
      : ruleId
        ? eq(payments.ruleId, ruleId)
        : eq(payments.userId, userId);
  const [open] = await tx
    .select()
    .from(payments)
    .where(
      and(
        eq(payments.kind, kind),
        subject,
        sql`${payments.renewal} is not distinct from ${values.renewal ?? null}`,
        eq(payments.status, 'pending'),
        eq(payments.provider, provider.name),
        gt(payments.expiresAt, sql`now()`),
      ),
    )
    .orderBy(desc(payments.id))
    .limit(1);
  if (open) return open;
  try {
    const [added] = await tx
      .insert(payments)
      .values({
        ...values,
        provider: provider.name,
        expiresAt: values.expiresAt ?? new Date(Date.now() + CHECKOUT_MINUTES * 60_000),
      })
      .returning();
    return added as Payment;
  } catch (error) {
    // A trigger compares the payment with the budget of the buyer (rule 4.7).
    if (isCheckViolation(error, 'buyer_budget')) {
      throw new ConflictError('This payment is above your monthly budget. Ask an owner.');
    }
    throw error;
  }
}

/** Calls the provider after the commit. A second call for one payment gives the same checkout. */
export async function openCheckout(
  db: Db,
  providers: PaymentProvider | PaymentProviders,
  payment: Payment,
): Promise<Checkout> {
  if (payment.checkoutUrl) return { paymentId: payment.id, url: payment.checkoutUrl };
  const provider = asProviders(providers).forCountry(payment.countryCode);
  const { id, amount, currency, createdAt, expiresAt, kind } = payment;
  const { ref, url } = await provider.createCheckout({
    id,
    amount,
    currency,
    createdAt,
    expiresAt,
    title: TITLES[kind],
    savesMethod: payment.renewal === 'consent',
    returnPath: payment.referralId ? `/referrals/${payment.referralId}` : RETURN_PATHS[kind],
  });
  await withContext(db, 'system', (tx) =>
    tx
      .update(payments)
      .set({ providerRef: ref, checkoutUrl: url })
      .where(eq(payments.id, payment.id)),
  );
  return { paymentId: payment.id, url };
}

/** The country sets the price. Thus, the person cannot buy a plan during the check. */
const hasCountryCheck = async (tx: Tx, userId: string) =>
  (await tx.$count(
    countryChecks,
    and(eq(countryChecks.userId, userId), isNull(countryChecks.decidedAt)),
  )) > 0;

export async function startPlan(
  db: Db,
  provider: PaymentProvider | PaymentProviders,
  identity: ActorIdentity,
  { renews = false }: { renews?: boolean | undefined } = {},
): Promise<Checkout> {
  const { userId } = identity;
  const payment = await withActor(db, identity, async (tx) => {
    await lockPerson(tx, userId);
    const price = await readOwnPrice(tx, userId);
    if (!price) throw new ConflictError('There is no plan for your country.');
    const { rows } = await tx.execute<{ test: boolean }>(
      sql`select app.test_partner_id() is not null as test`,
    );
    if (rows[0]?.test) throw new ConflictError('A test user needs no plan.');
    if (await hasCountryCheck(tx, userId)) {
      throw new ConflictError('An administrator examines your country first. You get an email.');
    }
    if (!(await readPlan(tx, userId)).canPay) {
      throw new ConflictError('Your plan is active. You can renew it in its last 30 days.');
    }
    if (renews) {
      const { renewals } = asProviders(provider).forCountry(price.countryCode);
      if (!renewals?.isPossible(price.countryCode)) {
        throw new ConflictError('Automatic renewal is not possible in your country.');
      }
      await record(tx, {
        actorUserId: userId,
        action: 'plan.renewal_accepted',
        targetType: 'user',
        targetId: userId,
        countryCode: price.countryCode,
        requestId: null,
      });
    }
    await becomeSystem(tx);
    return findOrAdd(tx, provider, {
      userId,
      kind: 'plan',
      renewal: renews ? 'consent' : null,
      priceId: price.id,
      countryCode: price.countryCode,
      amount: price.total,
      tax: price.tax,
      currency: price.currency,
    });
  });
  return openCheckout(db, provider, payment);
}

/** Accepts a referral of a test need. No money moves (rule 10.17). */
export function acceptTest(db: Db, identity: ActorIdentity, referralId: string): Promise<void> {
  return withActor(db, identity, async (tx) => {
    await lockReferral(tx, referralId);
    const row = await readForDecision(tx, identity.userId, referralId, 'accept');
    if (!row.isTest) throw new ConflictError('A payment is necessary to accept this referral.');
    // The database permits this change only for a test need.
    await becomeSystem(tx);
    await changeRow(tx, row, { status: 'accepted', acceptedAt: new Date() });
    await saveEvent(tx, 'referral.accepted', row, 'system', null);
  });
}

/** The requester accepts the preview and the terms, and pays. The payment releases the data. */
export async function startAcceptance(
  db: Db,
  provider: PaymentProvider | PaymentProviders,
  identity: ActorIdentity,
  input: { referralId: string; termsAccepted: boolean },
): Promise<Checkout> {
  if (!input.termsAccepted) throw new ValidationError('Accept the terms to continue.');
  const { userId } = identity;
  const payment = await withActor(db, identity, async (tx) => {
    await lockReferral(tx, input.referralId);
    const row = await readForDecision(tx, userId, input.referralId, 'accept');
    const [need] = await tx
      .select({
        countryCode: needs.countryCode,
        currency: needs.currency,
        acceptedFee: needs.acceptedFee,
        successFee: needs.successFee,
      })
      .from(needs)
      .where(eq(needs.id, row.needId));
    if (!need) throw new NotFoundError();
    if (row.isTest) throw new ConflictError('Test data has no payment. Use the partner API.');
    const [price] = await readPrices(tx, need.countryCode);
    if (!price) throw new ConflictError('Payments are not possible in this country.');
    await becomeSystem(tx);
    const added = await findOrAdd(tx, provider, {
      userId,
      kind: 'reward',
      referralId: row.id,
      priceId: price.id,
      countryCode: need.countryCode,
      amount: (need.acceptedFee ?? 0) + (need.successFee ?? 0),
      currency: need.currency,
    });
    // The checkout of a different member does not count in the budget of this buyer.
    if (row.needRole === 'buyer' && added.userId !== userId) {
      throw new ConflictError('A different member pays for this referral now.');
    }
    return added;
  });
  return openCheckout(db, provider, payment);
}

const subjectOf = (payment: Payment) => ({
  countryCode: payment.countryCode,
  currency: payment.currency,
  paymentId: payment.id,
});

/** Gives back money that the core cannot use (rule 21.5.4). */
async function returnMoney(tx: Tx, payment: Payment, reason: string): Promise<void> {
  const { amount } = payment;
  await post(tx, subjectOf(payment), [
    ['provider', amount],
    ['held_rewards', -amount],
  ]);
  await addRefund(tx, { payment, amount, reason, from: [['held_rewards', amount]] });
  await tx.update(payments).set({ status: 'refunded' }).where(eq(payments.id, payment.id));
}

async function applyPlanPayment(
  tx: Tx,
  payment: Payment,
  chargeRef: string | undefined,
): Promise<void> {
  const { canPay, endsAt } = await readPlan(tx, payment.userId);
  if (!canPay) return returnMoney(tx, payment, 'duplicate');
  await post(tx, subjectOf(payment), [
    ['provider', payment.amount],
    ['plan_income', payment.tax - payment.amount],
    ['tax_payable', -payment.tax],
  ]);
  await addYear(tx, payment, endsAt);
  if (payment.renewal === 'consent' && chargeRef) await saveRenewal(tx, payment, chargeRef);
}

async function applyRewardPayment(tx: Tx, payment: Payment, referralId: string): Promise<void> {
  const [row] = await tx
    .select({
      id: referrals.id,
      status: referrals.status,
      countryCode: referrals.countryCode,
      referrerId: referrals.referrerId,
      partnerId: referrals.partnerId,
      // The newest approved share at the time of the payment.
      partnerBps: sql<number>`coalesce((select s.share_bps from ${partnerShares} s
        where s.partner_id = ${referrals.partnerId} and s.status = 'approved'
        order by s.approved_at desc, s.id desc limit 1), 0)`,
      consentRemovedAt: referrals.consentRemovedAt,
      acceptedFee: needs.acceptedFee,
      successFee: needs.successFee,
      commissionBps: schema.countryPrices.commissionBps,
    })
    .from(referrals)
    .innerJoin(needs, eq(needs.id, referrals.needId))
    .innerJoin(schema.countryPrices, eq(schema.countryPrices.id, payment.priceId))
    .where(eq(referrals.id, referralId));
  if (row?.status !== 'consented' || row.consentRemovedAt !== null) {
    return returnMoney(tx, payment, 'not_possible');
  }
  await post(tx, subjectOf(payment), [
    ['provider', payment.amount],
    ['held_rewards', -payment.amount],
  ]);
  const fees = [
    ['accepted', row.acceptedFee],
    ['success', row.successFee],
  ] as const;
  await tx.insert(rewards).values(
    fees.flatMap(([kind, amount]) =>
      amount === null
        ? []
        : {
            referralId,
            paymentId: payment.id,
            userId: row.referrerId,
            kind,
            countryCode: payment.countryCode,
            amount,
            commission: share(amount, row.commissionBps),
            partnerId: row.partnerId,
            partnerShare: share(share(amount, row.commissionBps), row.partnerBps),
            currency: payment.currency,
          },
    ),
  );
  await changeRow(
    tx,
    { id: row.id, status: row.status },
    {
      status: 'accepted',
      acceptedAt: new Date(),
    },
  );
  await saveEvent(tx, 'referral.accepted', row, 'system', null);
}

/** The bank took the money back (rule 21.5.5). A person must examine the account. */
async function reverse(tx: Tx, payment: Payment): Promise<void> {
  await tx.update(payments).set({ status: 'reversed' }).where(eq(payments.id, payment.id));
  await post(tx, subjectOf(payment), [
    ['reversals', payment.amount],
    ['provider', -payment.amount],
  ]);
  // The person already has this money. Thus, do not send it a second time.
  const stopped = await tx
    .update(refunds)
    .set({ status: 'failed' })
    .where(and(eq(refunds.paymentId, payment.id), eq(refunds.status, 'pending')))
    .returning({ amount: refunds.amount });
  for (const { amount } of stopped) {
    await post(tx, subjectOf(payment), [
      ['refund_payable', amount],
      ['reversals', -amount],
    ]);
  }
  await stopPlan(tx, payment.id);
  if (payment.positionId) await endPosition(tx, payment.positionId);
  if (payment.ruleId) await reverseBudget(tx, payment.ruleId);
  // The partner loses its share of the rewards that the platform released.
  const shared = await tx
    .select()
    .from(rewards)
    .where(
      and(
        eq(rewards.paymentId, payment.id),
        inArray(rewards.status, ['available', 'paid']),
        gt(rewards.partnerShare, 0),
      ),
    );
  for (const { id, partnerId, partnerShare } of shared) {
    await post(tx, { ...subjectOf(payment), rewardId: id, partnerId }, [
      ['partner_payable', partnerShare],
      ['commission_income', -partnerShare],
    ]);
  }
  await tx
    .update(rewards)
    .set({ onHold: true })
    .where(and(eq(rewards.paymentId, payment.id), inArray(rewards.status, ['held', 'available'])));
  await tx
    .update(payouts)
    .set({ onHold: true })
    .where(
      and(
        eq(payouts.status, 'pending'),
        inArray(
          payouts.id,
          tx
            .select({ id: sql<string>`${rewards.payoutId}` })
            .from(rewards)
            .where(and(eq(rewards.paymentId, payment.id), isNotNull(rewards.payoutId))),
        ),
      ),
    );
  await record(tx, {
    actorUserId: null,
    action: 'payment.reversed',
    targetType: 'payment',
    targetId: payment.id,
    countryCode: payment.countryCode,
    requestId: null,
  });
}

/** Locks the subject first, then the payment. All changes of a payment use this function. */
export async function lockPayment(tx: Tx, id: string): Promise<Payment> {
  const read = tx.select().from(payments).where(eq(payments.id, id));
  const [first] = await read;
  if (!first) throw new NotFoundError();
  if (first.referralId) await lockReferral(tx, first.referralId);
  else if (first.positionId) await lockPosition(tx, first.positionId);
  else if (first.ruleId) await lockRule(tx, first.ruleId);
  else await lockPerson(tx, first.userId);
  const [payment] = await tx.select().from(payments).where(eq(payments.id, id)).for('update');
  return payment as Payment;
}

async function findPaymentId(
  tx: Tx,
  { name }: PaymentProvider,
  { paymentId, chargeRef }: PaymentEvent,
): Promise<string> {
  if (paymentId) return paymentId;
  const [found] = await tx
    .select({ id: payments.id })
    .from(payments)
    .where(and(eq(payments.provider, name), eq(payments.chargeRef, chargeRef ?? '')));
  // The error makes the provider send the message again, after the message of the payment.
  if (!found) throw new NotFoundError();
  return found.id;
}

/** Completes one message of the provider. A repeated message has no effect (rule 19.3). */
export async function receiveEvent(
  db: Db,
  provider: PaymentProvider,
  body: string,
  headers: Headers,
): Promise<void> {
  const event = provider.readEvent(body, headers);
  if (event) await applyEvent(db, provider, event);
}

/** Changes the payment. Use it only for a message or an answer that the provider proved. */
export async function applyEvent(
  db: Db,
  provider: PaymentProvider,
  event: PaymentEvent,
): Promise<void> {
  await withContext(db, 'system', async (tx) => {
    const payment = await lockPayment(tx, await findPaymentId(tx, provider, event));
    if (
      payment.provider !== provider.name ||
      payment.amount !== event.amount ||
      payment.currency !== event.currency
    ) {
      throw new Error(`The event does not agree with the payment ${payment.id}.`);
    }
    const isNew = await tx
      .insert(providerEvents)
      .values({ provider: provider.name, eventId: event.id })
      .onConflictDoNothing()
      .returning({ eventId: providerEvents.eventId });
    if (isNew.length === 0) return;

    const isOpen = ['pending', 'failed', 'expired'].includes(payment.status);
    if (event.type === 'failed') {
      if (payment.status !== 'pending') return;
      await tx.update(payments).set({ status: 'failed' }).where(eq(payments.id, payment.id));
    } else if (event.type === 'reversed') {
      // The error keeps the event. The provider sends it again after the paid event.
      if (isOpen) throw new Error(`The payment ${payment.id} has a reversal before its payment.`);
      if (payment.status !== 'reversed') await reverse(tx, payment);
    } else if (isOpen) {
      await tx
        .update(payments)
        .set({ status: 'paid', paidAt: new Date(), chargeRef: event.chargeRef ?? null })
        .where(eq(payments.id, payment.id));
      if (event.country) {
        await tx.execute(
          sql`select app.open_country_check(${payment.userId}, 'payment', ${event.country})`,
        );
      }
      if (payment.referralId) await applyRewardPayment(tx, payment, payment.referralId);
      else if (payment.positionId) {
        // The position ended before the money came.
        const isApplied = await applyPromotionPayment(tx, payment);
        if (!isApplied) await returnMoney(tx, payment, 'not_possible');
      } else if (payment.ruleId) {
        const isApplied = await applyBudgetPayment(tx, payment);
        if (!isApplied) await returnMoney(tx, payment, 'not_possible');
      } else await applyPlanPayment(tx, payment, event.chargeRef);
    }
  });
}

/** Closes the checkouts that got no payment. The worker calls this function. */
export function expirePayments(db: Db): Promise<number> {
  return withContext(db, 'system', async (tx) => {
    const closed = await tx
      .update(payments)
      .set({ status: 'expired' })
      .where(and(eq(payments.status, 'pending'), sql`${payments.expiresAt} <= now()`))
      .returning({ id: payments.id });
    return closed.length;
  });
}

/** The money that went back, or that will go back. */
export const refundedAmount = sql<number>`coalesce((select sum(${refunds.amount})
  from ${refunds} where ${refunds.paymentId} = ${payments.id}
    and ${refunds.status} <> 'failed'), 0)`.mapWith(Number);

export const paymentColumns = {
  id: payments.id,
  kind: payments.kind,
  referralId: payments.referralId,
  positionId: payments.positionId,
  ruleId: payments.ruleId,
  countryCode: payments.countryCode,
  amount: payments.amount,
  tax: payments.tax,
  refunded: refundedAmount,
  currency: payments.currency,
  status: payments.status,
  paidAt: payments.paidAt,
  createdAt: payments.createdAt,
};

/** The orders of the actor (rule 7.6). A checkout that nobody completed is not in the list. */
export function listPayments(db: Db, identity: ActorIdentity, page: PageInput) {
  return withActor(db, identity, async (tx) => {
    const before = decodeCursor(page.cursor);
    const limit = pageLimit(page.limit);
    const rows = await tx
      .select({ ...paymentColumns, needTitle: needs.title })
      .from(payments)
      .leftJoin(referrals, eq(referrals.id, payments.referralId))
      .leftJoin(needs, eq(needs.id, referrals.needId))
      .where(
        and(
          eq(payments.userId, identity.userId),
          isNotNull(payments.paidAt),
          before ? lt(payments.id, before) : undefined,
        ),
      )
      .orderBy(desc(payments.id))
      .limit(limit + 1);
    return toPage(rows, limit);
  });
}
/** For example "IN-2027-000012". */
export const invoiceNumber = (countryCode: string, year: number, number: number) =>
  `${countryCode}-${year}-${String(number).padStart(6, '0')}`;

/** One payment with its number and its parties (rule 7.6). A person can print it. */
export function getInvoice(db: Db, identity: ActorIdentity, id: string) {
  return withActor(db, identity, async (tx) => {
    if (!isUuid(id)) throw new NotFoundError();
    const [row] = await tx
      .select({
        ...paymentColumns,
        needTitle: needs.title,
        countryName: countries.name,
        year: invoices.year,
        number: invoices.number,
        seller: invoices.seller,
        buyerName: users.name,
        organisationName: organisations.name,
        organisationTaxNumber: organisations.taxNumber,
      })
      .from(payments)
      .innerJoin(invoices, eq(invoices.paymentId, payments.id))
      .innerJoin(countries, eq(countries.code, payments.countryCode))
      .innerJoin(users, eq(users.id, payments.userId))
      .leftJoin(organisations, eq(organisations.id, payments.organisationId))
      .leftJoin(referrals, eq(referrals.id, payments.referralId))
      .leftJoin(needs, eq(needs.id, referrals.needId))
      .where(and(eq(payments.id, id), eq(payments.userId, identity.userId)));
    if (!row) throw new NotFoundError();
    const { year, number, ...rest } = row;
    return { ...rest, number: invoiceNumber(row.countryCode, year, number) };
  });
}

export type PaymentView =
  Awaited<ReturnType<typeof listPayments>> extends Page<infer Row> ? Row : never;

/** The data of a checkout of the test provider. The address contains the secret id. */
export async function readTestCheckout(db: Db, id: string) {
  if (!isUuid(id)) throw new NotFoundError();
  return withContext(db, 'system', async (tx) => {
    const [payment] = await tx
      .select({
        id: payments.id,
        kind: payments.kind,
        referralId: payments.referralId,
        positionId: payments.positionId,
        ruleId: payments.ruleId,
        amount: payments.amount,
        tax: payments.tax,
        currency: payments.currency,
        status: payments.status,
      })
      .from(payments)
      .where(and(eq(payments.id, id), eq(payments.provider, 'test')));
    if (!payment) throw new NotFoundError();
    return payment;
  });
}

/** Pays with the test provider, as its webhook does. */
export async function completeTestCheckout(
  db: Db,
  provider: PaymentProvider,
  id: string,
  type: 'paid' | 'failed',
): Promise<void> {
  const { amount, currency } = await readTestCheckout(db, id);
  const signed = signTestEvent({
    id: `${id}-${type}`,
    type,
    paymentId: id,
    chargeRef: `test_${id}`,
    amount,
    currency,
  });
  await receiveEvent(db, provider, signed.body, signed.headers);
}
