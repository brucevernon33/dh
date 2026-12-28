import { type ActorIdentity, type Db, schema, type Tx, withActor } from '@dh/db';
import { and, asc, desc, eq, gt, inArray, isNull, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import { record } from '../audit/index.ts';
import { isUniqueViolation } from '../database-errors.ts';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  TooManyRequestsError,
  ValidationError,
} from '../errors.ts';
import type { RequestMeta } from '../meta.ts';
import { enqueue } from '../outbox/index.ts';
import { decodeCursor, type Page, type PageInput, pageLimit, toPage } from '../page.ts';
import { isUuid, uuidv7 } from '../uuid.ts';

const { countries, images, organisationInvitations, organisationMembers, organisations } = schema;

export type MemberRole = (typeof schema.organisationRole.enumValues)[number];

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
      verificationReason: organisations.verificationReason,
      status: organisations.status,
      memberRole: organisationMembers.role,
      imageId: images.id,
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
    .leftJoin(images, eq(images.organisationId, organisations.id))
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

// ---------------------------------------------------------------------------
// Members and invitations (rules 4.5 and 4.8). Only an owner changes them.
// The policies and a trigger in the database examine the same rules again.
// ---------------------------------------------------------------------------

const INVITATION_DAYS = 14;
/** Each invitation sends an email to a person who did not ask for it. */
const MAX_INVITATIONS_PER_DAY = 50;
const address = z.email().max(254);

async function requireOwner(tx: Tx, userId: string, id: string): Promise<OrganisationForMember> {
  if (!isUuid(id)) throw new NotFoundError();
  const organisation = await readOne(tx, userId, id);
  if (organisation.memberRole !== 'owner') throw new ForbiddenError();
  return organisation;
}

/** Asks an administrator to examine the registration and the tax number (rule 4.3). */
export const requestVerification = (
  db: Db,
  identity: ActorIdentity,
  id: string,
  input: { registrationNumber: string; taxNumber: string },
  meta: RequestMeta,
): Promise<OrganisationForMember> =>
  withActor(db, identity, async (tx) => {
    const { countryCode } = await requireOwner(tx, identity.userId, id);
    const [registrationNumber, taxNumber] = [
      input.registrationNumber.trim(),
      input.taxNumber.trim(),
    ];
    if (!registrationNumber || !taxNumber) {
      throw new ValidationError('The check needs the registration number and the tax number.');
    }
    const changed = await tx
      .update(organisations)
      .set({
        registrationNumber,
        taxNumber,
        verificationStatus: 'pending',
        verificationReason: null,
      })
      .where(
        and(
          eq(organisations.id, id),
          eq(organisations.status, 'active'),
          inArray(organisations.verificationStatus, ['unverified', 'rejected']),
        ),
      )
      .returning({ id: organisations.id });
    if (changed.length === 0) throw new ConflictError('This organisation needs no check now.');
    await record(tx, {
      actorUserId: identity.userId,
      action: 'organisation.check_requested',
      targetType: 'organisation',
      targetId: id,
      countryCode,
      requestId: meta.requestId,
    });
    return readOne(tx, identity.userId, id);
  });

const asNumber = (value: unknown) => (value === null ? null : Number(value));

export async function members(db: Db, identity: ActorIdentity, id: string) {
  if (!isUuid(id)) throw new NotFoundError();
  return withActor(db, identity, async (tx) => {
    await readOne(tx, identity.userId, id);
    return tx
      .select({
        id: organisationMembers.id,
        userId: organisationMembers.userId,
        name: sql<string>`app.member_name(${organisationMembers.id})`,
        role: organisationMembers.role,
        /** The budget of a buyer. Only an owner and the buyer see it. */
        monthlyBudget: sql<number | null>`(select b.monthly_budget
          from app.member_budget(${organisationMembers.id}) b)`.mapWith(asNumber),
        spent: sql<number | null>`(select b.spent
          from app.member_budget(${organisationMembers.id}) b)`.mapWith(asNumber),
        createdAt: organisationMembers.createdAt,
      })
      .from(organisationMembers)
      .where(and(eq(organisationMembers.organisationId, id), isNull(organisationMembers.removedAt)))
      .orderBy(asc(organisationMembers.id));
  });
}
export type Member = Awaited<ReturnType<typeof members>>[number];

const isPending = () =>
  and(
    eq(organisationInvitations.status, 'pending'),
    gt(organisationInvitations.expiresAt, sql`now()`),
  );

const invitationColumns = {
  id: organisationInvitations.id,
  email: sql<string>`${organisationInvitations.email}`.mapWith(organisationInvitations.email),
  role: organisationInvitations.role,
  expiresAt: organisationInvitations.expiresAt,
};

/** The open invitations of one organisation. */
export const invitations = (db: Db, identity: ActorIdentity, id: string) =>
  withActor(db, identity, async (tx) => {
    await requireOwner(tx, identity.userId, id);
    return tx
      .select(invitationColumns)
      .from(organisationInvitations)
      .where(and(eq(organisationInvitations.organisationId, id), isPending()))
      .orderBy(desc(organisationInvitations.id));
  });
export type Invitation = Awaited<ReturnType<typeof invitations>>[number];

export async function invite(
  db: Db,
  identity: ActorIdentity,
  id: string,
  input: { email: string; role: MemberRole },
  meta: RequestMeta,
): Promise<Invitation> {
  const email = address.safeParse(input.email.trim().toLowerCase());
  if (!email.success) throw new ValidationError('The email address is not correct.');
  try {
    return await withActor(db, identity, async (tx) => {
      const organisation = await requireOwner(tx, identity.userId, id);
      if (organisation.status !== 'active') {
        throw new ConflictError('The organisation is not active.');
      }
      const { rows } = await tx.execute<{ count: number; member: boolean }>(
        sql`select app.prepare_invitation(${id}) as count,
          app.has_member_email(${id}, ${sql.param(email.data, organisationInvitations.email)}) as member`,
      );
      if (rows[0]?.member) throw new ConflictError('This person is a member already.');
      if ((rows[0]?.count ?? 0) >= MAX_INVITATIONS_PER_DAY) throw new TooManyRequestsError(86_400);
      const [invitation] = await tx
        .insert(organisationInvitations)
        .values({
          id: uuidv7(),
          organisationId: id,
          email: email.data,
          role: input.role,
          invitedBy: identity.userId,
          expiresAt: new Date(Date.now() + INVITATION_DAYS * 86_400_000),
        })
        .returning(invitationColumns);
      if (!invitation) throw new NotFoundError();
      await record(tx, {
        actorUserId: identity.userId,
        action: 'organisation.member_invited',
        targetType: 'organisation',
        targetId: id,
        countryCode: organisation.countryCode,
        requestId: meta.requestId,
        metadata: { role: input.role },
      });
      await enqueue(tx, {
        topic: 'organisation.invited',
        payload: { invitationId: invitation.id },
        idempotencyKey: `organisation.invited:${invitation.id}`,
      });
      return invitation;
    });
  } catch (error) {
    if (isUniqueViolation(error, 'organisation_invitations_pending_idx')) {
      throw new ConflictError('This person has an invitation already.');
    }
    throw error;
  }
}

export const cancelInvitation = (
  db: Db,
  identity: ActorIdentity,
  id: string,
  invitationId: string,
  meta: RequestMeta,
): Promise<void> =>
  withActor(db, identity, async (tx) => {
    const { countryCode } = await requireOwner(tx, identity.userId, id);
    if (!isUuid(invitationId)) throw new NotFoundError();
    const changed = await tx
      .update(organisationInvitations)
      .set({ status: 'cancelled', email: null })
      .where(
        and(
          eq(organisationInvitations.id, invitationId),
          eq(organisationInvitations.organisationId, id),
          eq(organisationInvitations.status, 'pending'),
        ),
      )
      .returning({ id: organisationInvitations.id });
    if (changed.length === 0) throw new NotFoundError();
    await record(tx, {
      actorUserId: identity.userId,
      action: 'organisation.invitation_cancelled',
      targetType: 'organisation',
      targetId: id,
      countryCode,
      requestId: meta.requestId,
    });
  });

/** The invitations for the verified address of the actor. */
export const myInvitations = (db: Db, identity: ActorIdentity) =>
  withActor(db, identity, (tx) =>
    tx
      .select({
        id: organisationInvitations.id,
        organisationName: sql<string>`app.inviting_organisation(${organisationInvitations.id})`,
        role: organisationInvitations.role,
        expiresAt: organisationInvitations.expiresAt,
      })
      .from(organisationInvitations)
      // An owner can also read the invitations for other persons.
      .where(and(isPending(), sql`${organisationInvitations.email} = (select app.my_email())`))
      .orderBy(desc(organisationInvitations.id)),
  );
export type MyInvitation = Awaited<ReturnType<typeof myInvitations>>[number];

export async function answerInvitation(
  db: Db,
  identity: ActorIdentity,
  invitationId: string,
  isAccepted: boolean,
  meta: RequestMeta,
): Promise<void> {
  if (!isUuid(invitationId)) throw new NotFoundError();
  await withActor(db, identity, async (tx) => {
    // The function ends the invitation and adds the member. It returns nothing if it is not open.
    const { rows } = await tx.execute<{ id: string; country: string; role: MemberRole }>(
      sql`select * from app.answer_invitation(${invitationId}, ${isAccepted})`,
    );
    const [organisation] = rows;
    if (!organisation) throw new NotFoundError();
    if (!isAccepted) return;
    await record(tx, {
      actorUserId: identity.userId,
      action: 'organisation.member_joined',
      targetType: 'organisation',
      targetId: organisation.id,
      countryCode: organisation.country,
      requestId: meta.requestId,
      metadata: { role: organisation.role },
    });
  });
}

/** Locks the organisation, so two owners cannot go at the same time. */
async function lockMember(tx: Tx, id: string, memberId: string) {
  if (!isUuid(memberId)) throw new NotFoundError();
  await tx.execute(sql`select app.lock_members(${id})`);
  const rows = await tx
    .select({
      id: organisationMembers.id,
      userId: organisationMembers.userId,
      role: organisationMembers.role,
    })
    .from(organisationMembers)
    .where(and(eq(organisationMembers.organisationId, id), isNull(organisationMembers.removedAt)));
  const member = rows.find((row) => row.id === memberId);
  if (!member) throw new NotFoundError();
  const isLastOwner =
    member.role === 'owner' && rows.filter((row) => row.role === 'owner').length === 1;
  return { member, isLastOwner };
}
const LAST_OWNER = 'An organisation needs an owner. Make a different member an owner first.';

export const changeRole = (
  db: Db,
  identity: ActorIdentity,
  id: string,
  memberId: string,
  role: MemberRole,
  meta: RequestMeta,
): Promise<void> =>
  withActor(db, identity, async (tx) => {
    const { countryCode } = await requireOwner(tx, identity.userId, id);
    const { member, isLastOwner } = await lockMember(tx, id, memberId);
    if (member.role === role) return;
    if (isLastOwner) throw new ConflictError(LAST_OWNER);
    const changed = await tx
      .update(organisationMembers)
      .set({ role, ...(role !== 'buyer' && { monthlyBudget: null }) })
      .where(eq(organisationMembers.id, memberId))
      .returning({ id: organisationMembers.id });
    if (changed.length === 0) throw new ForbiddenError();
    await record(tx, {
      actorUserId: identity.userId,
      action: 'organisation.role_changed',
      targetType: 'user',
      targetId: member.userId,
      countryCode,
      requestId: meta.requestId,
      metadata: { from: member.role, to: role },
    });
  });

/** Sets the budget of a buyer for each month (rule 4.7). No value: the buyer cannot spend. */
export async function setBudget(
  db: Db,
  identity: ActorIdentity,
  id: string,
  memberId: string,
  monthlyBudget: number | null,
  meta: RequestMeta,
): Promise<void> {
  if (monthlyBudget !== null && !(Number.isSafeInteger(monthlyBudget) && monthlyBudget >= 0)) {
    throw new ValidationError('The budget is not correct.');
  }
  await withActor(db, identity, async (tx) => {
    const { countryCode } = await requireOwner(tx, identity.userId, id);
    const { member } = await lockMember(tx, id, memberId);
    if (member.role !== 'buyer') throw new ConflictError('Only a buyer has a budget.');
    await tx
      .update(organisationMembers)
      .set({ monthlyBudget })
      .where(eq(organisationMembers.id, memberId));
    await record(tx, {
      actorUserId: identity.userId,
      action: 'organisation.budget_changed',
      targetType: 'user',
      targetId: member.userId,
      countryCode,
      requestId: meta.requestId,
      metadata: { monthlyBudget },
    });
  });
}

/** An owner removes a member, or a member goes. The records stay with the organisation. */
export async function removeMember(
  db: Db,
  identity: ActorIdentity,
  id: string,
  memberId: string,
  meta: RequestMeta,
): Promise<void> {
  if (!isUuid(id)) throw new NotFoundError();
  await withActor(db, identity, async (tx) => {
    const { countryCode, memberRole } = await readOne(tx, identity.userId, id);
    const { member, isLastOwner } = await lockMember(tx, id, memberId);
    if (memberRole !== 'owner' && member.userId !== identity.userId) throw new ForbiddenError();
    if (isLastOwner) throw new ConflictError(LAST_OWNER);
    const changed = await tx
      .update(organisationMembers)
      .set({ removedAt: new Date() })
      .where(eq(organisationMembers.id, memberId))
      .returning({ id: organisationMembers.id });
    if (changed.length === 0) throw new ForbiddenError();
    await record(tx, {
      actorUserId: identity.userId,
      action: 'organisation.member_removed',
      targetType: 'user',
      targetId: member.userId,
      countryCode,
      requestId: meta.requestId,
    });
  });
}
