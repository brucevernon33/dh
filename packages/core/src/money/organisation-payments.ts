import { type ActorIdentity, type Db, schema, type Tx, withActor } from '@dh/db';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { ForbiddenError, NotFoundError } from '../errors.ts';
import { decodeCursor, type PageInput, pageLimit, toPage } from '../page.ts';
import { isUuid } from '../uuid.ts';
import { invoiceNumber } from './payments.ts';
import type { Payment } from './shared.ts';

const { organisationMembers } = schema;

type Row = {
  id: string;
  kind: Payment['kind'];
  referral_id: string | null;
  position_id: string | null;
  rule_id: string | null;
  country_code: string;
  amount: string;
  tax: string;
  refunded: string;
  currency: string;
  status: Payment['status'];
  paid_at: string;
  created_at: string;
  need_title: string | null;
  buyer_name: string;
  country_name: string;
  year: number;
  number: number;
  seller: string | null;
  organisation_name: string;
  organisation_tax_number: string | null;
};

const toPayment = (row: Row) => ({
  id: row.id,
  kind: row.kind,
  referralId: row.referral_id,
  positionId: row.position_id,
  ruleId: row.rule_id,
  countryCode: row.country_code,
  amount: Number(row.amount),
  tax: Number(row.tax),
  refunded: Number(row.refunded),
  currency: row.currency,
  status: row.status,
  paidAt: new Date(row.paid_at),
  createdAt: new Date(row.created_at),
  needTitle: row.need_title,
  buyerName: row.buyer_name,
});

/** The database function examines the role again. This check gives the correct error. */
async function requireReader(tx: Tx, { userId }: ActorIdentity, organisationId: string) {
  const [member] = isUuid(organisationId)
    ? await tx
        .select({ role: organisationMembers.role })
        .from(organisationMembers)
        .where(
          and(
            eq(organisationMembers.organisationId, organisationId),
            eq(organisationMembers.userId, userId),
            isNull(organisationMembers.removedAt),
          ),
        )
    : [];
  if (!member) throw new NotFoundError();
  if (!['owner', 'finance'].includes(member.role)) throw new ForbiddenError();
}

/** The payments of all members for the organisation, also of members who went (rule 4.8). */
export function listOrganisationPayments(
  db: Db,
  identity: ActorIdentity,
  organisationId: string,
  page: PageInput,
) {
  return withActor(db, identity, async (tx) => {
    await requireReader(tx, identity, organisationId);
    const before = decodeCursor(page.cursor) ?? null;
    const limit = pageLimit(page.limit);
    const { rows } = await tx.execute<Row>(
      sql`select * from app.organisation_payments(${organisationId}, null, ${before}, ${limit + 1})`,
    );
    return toPage(rows.map(toPayment), limit);
  });
}

/** One payment of the organisation, with its number and its parties (rule 7.6). */
export function getOrganisationInvoice(
  db: Db,
  identity: ActorIdentity,
  organisationId: string,
  id: string,
) {
  return withActor(db, identity, async (tx) => {
    await requireReader(tx, identity, organisationId);
    if (!isUuid(id)) throw new NotFoundError();
    const { rows } = await tx.execute<Row>(
      sql`select * from app.organisation_payments(${organisationId}, ${id}, null, 1)`,
    );
    const [row] = rows;
    if (!row) throw new NotFoundError();
    return {
      ...toPayment(row),
      number: invoiceNumber(row.country_code, row.year, row.number),
      countryName: row.country_name,
      seller: row.seller,
      organisationName: row.organisation_name,
      organisationTaxNumber: row.organisation_tax_number,
    };
  });
}
