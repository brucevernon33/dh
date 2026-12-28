import { type Actor, type ActorIdentity, type Db, schema, type Tx, withActor } from '@dh/db';
import { and, desc, eq, sql } from 'drizzle-orm';
import { can } from '../access/index.ts';
import { asAdmin } from '../admin/shared.ts';
import { record } from '../audit/index.ts';
import { isUniqueViolation } from '../database-errors.ts';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../errors.ts';
import type { RequestMeta } from '../meta.ts';
import { isUuid, uuidv7 } from '../uuid.ts';
import { addYear, readOwnPrice, readPlan } from './plans.ts';
import { becomeSystem, DAY, lockPerson, type Payment, post } from './shared.ts';

const { countries, partnerReports, partners, payments, users } = schema;

/** The provider name of a payment that a licensed partner collected (rule 24.1). */
export const PARTNER_PROVIDER = 'partner';
const REFERENCE = /^[A-Za-z0-9._/-]{3,60}$/;
const MONTH = /^20\d{2}-(0[1-9]|1[0-2])$/;
const MAX_LINES = 5000;
const MAX_AGE_DAYS = 60;

async function readPartner(tx: Tx, id: string) {
  const [partner] = isUuid(id)
    ? await tx
        .select({
          id: partners.id,
          name: partners.name,
          ownerId: partners.ownerId,
          countryCode: partners.countryCode,
          mode: partners.mode,
          status: partners.status,
          currency: countries.currency,
        })
        .from(partners)
        .innerJoin(countries, eq(countries.code, partners.countryCode))
        .where(eq(partners.id, id))
    : [];
  return partner;
}

async function readForAdmin(tx: Tx, actor: Actor, id: string) {
  const partner = await readPartner(tx, id);
  if (!partner || !can(actor, 'payments.read', partner)) throw new NotFoundError();
  return partner;
}

/**
 * Records a yearly plan that a person paid to a partner. The partner then owes the money to the
 * platform. The reference is the number of the payment at the partner.
 */
export const recordPartnerPayment = (
  db: Db,
  identity: ActorIdentity,
  input: { partnerId: string; email: string; reference: string; amount: number; paidAt: Date },
  meta: RequestMeta,
): Promise<{ id: string }> =>
  asAdmin(db, identity, 'payments.manage', async (tx, actor) => {
    const { reference, amount, paidAt } = input;
    const partner = await readForAdmin(tx, actor, input.partnerId);
    if (!can(actor, 'payments.manage', partner) || partner.ownerId === actor.userId) {
      throw new ForbiddenError();
    }
    if (partner.status !== 'active' || partner.mode !== 'live') {
      throw new ConflictError('Only an active partner can collect payments.');
    }
    if (!REFERENCE.test(reference)) {
      throw new ValidationError('The reference must have 3 to 60 letters, digits or . _ / -');
    }
    const age = Date.now() - paidAt.getTime();
    if (!(age >= 0 && age <= MAX_AGE_DAYS * DAY)) {
      throw new ValidationError(`The payment date must be in the last ${MAX_AGE_DAYS} days.`);
    }
    const [user] = await tx
      .select({ id: users.id, countryCode: users.countryCode, status: users.status })
      .from(users)
      .where(eq(users.email, input.email.trim().toLowerCase()));
    if (user?.status !== 'active' || user.countryCode !== partner.countryCode) {
      throw new NotFoundError('There is no active user with this address in this country.');
    }
    if (user.id === actor.userId) throw new ForbiddenError('You cannot record your own payment.');
    await lockPerson(tx, user.id);
    const price = await readOwnPrice(tx, user.id);
    const { canPay, endsAt } = await readPlan(tx, user.id);
    if (!price) throw new ConflictError('There is no plan for this country.');
    if (!canPay) throw new ConflictError('The plan of this user is active.');
    if (price.total !== amount) {
      throw new ValidationError('The amount is not the price of the plan with tax.');
    }
    const id = uuidv7();
    await record(tx, {
      actorUserId: actor.userId,
      action: 'payment.recorded',
      targetType: 'payment',
      targetId: id,
      countryCode: partner.countryCode,
      requestId: meta.requestId,
    });
    await becomeSystem(tx);
    const [payment] = await tx
      .insert(payments)
      .values({
        id,
        userId: user.id,
        kind: 'plan',
        priceId: price.id,
        countryCode: partner.countryCode,
        amount,
        tax: price.tax,
        currency: price.currency,
        status: 'paid',
        provider: PARTNER_PROVIDER,
        providerRef: `${partner.id}:${reference}`,
        expiresAt: paidAt,
        paidAt,
      })
      .returning();
    await post(
      tx,
      {
        countryCode: partner.countryCode,
        currency: price.currency,
        paymentId: id,
        partnerId: partner.id,
      },
      [
        ['partner_payable', amount],
        ['plan_income', price.tax - amount],
        ['tax_payable', -price.tax],
      ],
    );
    await addYear(tx, payment as Payment, endsAt);
    return { id };
  }).catch((error) => {
    if (isUniqueViolation(error, 'payments_provider_ref_idx')) {
      throw new ConflictError('This reference of the partner has a payment.');
    }
    throw error;
  });

/** The owner of the partner sends the list of one month. A new list replaces the old one. */
export const sendPartnerReport = (
  db: Db,
  identity: ActorIdentity,
  input: { partnerId: string; month: string; lines: { reference: string; amount: number }[] },
): Promise<{ id: string }> =>
  withActor(db, identity, async (tx) => {
    const partner = await readPartner(tx, input.partnerId);
    if (partner?.ownerId !== identity.userId) throw new NotFoundError();
    if (partner.status !== 'active' || partner.mode !== 'live') {
      throw new ConflictError('This partner is not active.');
    }
    const { month, lines } = input;
    if (!MONTH.test(month) || month > new Date().toISOString().slice(0, 7)) {
      throw new ValidationError('Write the month as 2027-01. It cannot be in the future.');
    }
    if (lines.length > MAX_LINES) throw new ValidationError('The report has too many lines.');
    if (new Set(lines.map(({ reference }) => reference)).size !== lines.length) {
      throw new ValidationError('A reference is in the report two times.');
    }
    for (const { reference, amount } of lines) {
      if (!REFERENCE.test(reference) || !Number.isSafeInteger(amount) || amount <= 0) {
        throw new ValidationError(`The line "${reference.slice(0, 60)}" is not correct.`);
      }
    }
    const id = uuidv7();
    await tx.insert(partnerReports).values({
      id,
      partnerId: partner.id,
      countryCode: partner.countryCode,
      month,
      currency: partner.currency,
      lines,
      createdBy: identity.userId,
    });
    return { id };
  });

/** The reports of the owner, newest first. */
export const listPartnerReports = (db: Db, identity: ActorIdentity, partnerId: string) =>
  withActor(db, identity, async (tx) => {
    const partner = await readPartner(tx, partnerId);
    if (partner?.ownerId !== identity.userId) throw new NotFoundError();
    return tx
      .select({
        id: partnerReports.id,
        month: partnerReports.month,
        currency: partnerReports.currency,
        payments: sql<number>`jsonb_array_length(${partnerReports.lines})`,
        total: sql<number>`(select coalesce(sum((line->>'amount')::bigint), 0)
          from jsonb_array_elements(${partnerReports.lines}) line)`.mapWith(Number),
        createdAt: partnerReports.createdAt,
      })
      .from(partnerReports)
      .where(eq(partnerReports.partnerId, partnerId))
      .orderBy(desc(partnerReports.id))
      .limit(24);
  });

export type ComparisonLine = {
  reference: string;
  /** The amount in the records of the platform. */
  recorded: number | null;
  /** The amount in the report of the partner. */
  reported: number | null;
};

/** Compares the records of the platform with the newest report of the month (rule 24.4). */
export const comparePartnerReport = (
  db: Db,
  identity: ActorIdentity,
  input: { partnerId: string; month: string },
) =>
  asAdmin(db, identity, 'payments.read', async (tx, actor) => {
    const partner = await readForAdmin(tx, actor, input.partnerId);
    if (!MONTH.test(input.month)) throw new ValidationError('Write the month as 2027-01.');
    const [report] = await tx
      .select({ lines: partnerReports.lines, createdAt: partnerReports.createdAt })
      .from(partnerReports)
      .where(and(eq(partnerReports.partnerId, partner.id), eq(partnerReports.month, input.month)))
      .orderBy(desc(partnerReports.id))
      .limit(1);
    const prefix = `${partner.id}:`;
    const recorded = await tx
      .select({ ref: payments.providerRef, amount: payments.amount })
      .from(payments)
      .where(
        and(
          eq(payments.provider, PARTNER_PROVIDER),
          eq(payments.status, 'paid'),
          sql`starts_with(${payments.providerRef}, ${prefix})`,
          sql`to_char(${payments.paidAt} at time zone 'UTC', 'YYYY-MM') = ${input.month}`,
        ),
      );
    const lines = new Map<string, ComparisonLine>();
    for (const { ref, amount } of recorded) {
      const reference = (ref as string).slice(prefix.length);
      lines.set(reference, { reference, recorded: amount, reported: null });
    }
    for (const { reference, amount } of report?.lines ?? []) {
      const known = lines.get(reference);
      lines.set(reference, { reference, recorded: known?.recorded ?? null, reported: amount });
    }
    const all = [...lines.values()].sort((a, b) => a.reference.localeCompare(b.reference));
    const total = (key: 'recorded' | 'reported') =>
      all.reduce((sum, line) => sum + (line[key] ?? 0), 0);
    return {
      partnerName: partner.name,
      currency: partner.currency,
      month: input.month,
      reportedAt: report?.createdAt ?? null,
      recorded: total('recorded'),
      reported: total('reported'),
      equal: all.filter((line) => line.recorded === line.reported).length,
      differences: all.filter((line) => line.recorded !== line.reported),
    };
  });
export type PartnerComparison = Awaited<ReturnType<typeof comparePartnerReport>>;
