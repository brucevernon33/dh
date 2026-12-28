import { type ActorIdentity, type Db, schema, type Tx, withActor } from '@dh/db';
import { and, desc, eq, isNull, lt } from 'drizzle-orm';
import { record } from '../audit/index.ts';
import { NotFoundError, ValidationError } from '../errors.ts';
import type { RequestMeta } from '../meta.ts';
import { enqueue } from '../outbox/index.ts';
import { decodeCursor, type Page, type PageInput, pageLimit, toPage } from '../page.ts';
import { isUuid, uuidv7 } from '../uuid.ts';

const { countries, organisationMembers, organisations } = schema;

export type CreateOrganisationInput = {
  name: string;
  countryCode: string;
  registrationNumber?: string | undefined;
  taxNumber?: string | undefined;
};

/**
 * Reads the organisations of one member. The join is necessary: row-level security also shows
 * organisations to an administrator, and these functions are for members only.
 */
function selectForMember(tx: Tx, userId: string) {
  return tx
    .select({
      id: organisations.id,
      name: organisations.name,
      countryCode: organisations.countryCode,
      registrationNumber: organisations.registrationNumber,
      taxNumber: organisations.taxNumber,
      verificationStatus: organisations.verificationStatus,
      status: organisations.status,
      memberRole: organisationMembers.role,
      createdAt: organisations.createdAt,
    })
    .from(organisations)
    .innerJoin(
      organisationMembers,
      and(
        eq(organisationMembers.organisationId, organisations.id),
        eq(organisationMembers.userId, userId),
        isNull(organisationMembers.removedAt),
      ),
    )
    .$dynamic();
}

export type OrganisationForMember = Awaited<ReturnType<typeof selectForMember>>[number];

async function readOne(tx: Tx, userId: string, id: string): Promise<OrganisationForMember> {
  const [organisation] = await selectForMember(tx, userId).where(eq(organisations.id, id));
  if (!organisation) throw new NotFoundError();
  return organisation;
}

export async function get(
  db: Db,
  identity: ActorIdentity,
  id: string,
): Promise<OrganisationForMember> {
  if (!isUuid(id)) throw new NotFoundError();
  return withActor(db, identity, (tx) => readOne(tx, identity.userId, id));
}

export async function list(
  db: Db,
  identity: ActorIdentity,
  page: PageInput,
): Promise<Page<OrganisationForMember>> {
  const before = decodeCursor(page.cursor);
  const limit = pageLimit(page.limit);
  const rows = await withActor(db, identity, (tx) =>
    selectForMember(tx, identity.userId)
      .where(before ? lt(organisations.id, before) : undefined)
      .orderBy(desc(organisations.id))
      .limit(limit + 1),
  );
  return toPage(rows, limit);
}

/** Makes an organisation. The user becomes its owner. */
export async function create(
  db: Db,
  identity: ActorIdentity,
  input: CreateOrganisationInput,
  meta: RequestMeta,
): Promise<OrganisationForMember> {
  return withActor(db, identity, async (tx) => {
    const [country] = await tx
      .select({ status: countries.status })
      .from(countries)
      .where(eq(countries.code, input.countryCode));
    if (country?.status !== 'active') throw new ValidationError('This country is not available.');

    // The user cannot read the row until the member row exists. Thus, there is no RETURNING.
    const id = uuidv7();
    await tx.insert(organisations).values({
      id,
      name: input.name,
      countryCode: input.countryCode,
      registrationNumber: input.registrationNumber ?? null,
      taxNumber: input.taxNumber ?? null,
    });
    await tx
      .insert(organisationMembers)
      .values({ id: uuidv7(), organisationId: id, userId: identity.userId, role: 'owner' });
    await record(tx, {
      actorUserId: identity.userId,
      action: 'organisation.created',
      targetType: 'organisation',
      targetId: id,
      countryCode: input.countryCode,
      requestId: meta.requestId,
    });
    await enqueue(tx, {
      topic: 'organisation.created',
      payload: { organisationId: id, countryCode: input.countryCode },
      idempotencyKey: `organisation.created:${id}`,
    });
    return readOne(tx, identity.userId, id);
  });
}
