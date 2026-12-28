import { type ActorIdentity, type Db, schema } from '@dh/db';
import { and, desc, eq, inArray, lt, sql } from 'drizzle-orm';
import { can } from '../access/index.ts';
import { record } from '../audit/index.ts';
import { ConflictError, ForbiddenError, NotFoundError } from '../errors.ts';
import type { RequestMeta } from '../meta.ts';
import { enqueue } from '../outbox/index.ts';
import { decodeCursor, type PageInput, pageLimit, toPage } from '../page.ts';
import { isUuid } from '../uuid.ts';
import { asAdmin, checkReason, inScope } from './shared.ts';

const { organisationMembers, organisations } = schema;

export type VerificationStatus = (typeof schema.verificationStatus.enumValues)[number];

const columns = {
  id: organisations.id,
  name: organisations.name,
  countryCode: organisations.countryCode,
  registrationNumber: organisations.registrationNumber,
  taxNumber: organisations.taxNumber,
  verificationStatus: organisations.verificationStatus,
  verificationReason: organisations.verificationReason,
  /** The administrator is a member, and thus cannot decide. */
  isOwn: sql<boolean>`app.is_member(${organisations.id})`,
  createdAt: organisations.createdAt,
};

export const listOrganisations = (
  db: Db,
  identity: ActorIdentity,
  input: PageInput & { status?: VerificationStatus | undefined },
) =>
  asAdmin(db, identity, 'organisations.verify', async (tx, actor) => {
    const before = decodeCursor(input.cursor);
    const limit = pageLimit(input.limit);
    const rows = await tx
      .select(columns)
      .from(organisations)
      .where(
        and(
          inScope(actor, 'organisations.verify', organisations.countryCode),
          eq(organisations.status, 'active'),
          input.status ? eq(organisations.verificationStatus, input.status) : undefined,
          before ? lt(organisations.id, before) : undefined,
        ),
      )
      .orderBy(desc(organisations.id))
      .limit(limit + 1);
    return toPage(rows, limit);
  });
export type AdminOrganisation = Awaited<ReturnType<typeof listOrganisations>>['items'][number];

/** Decides the check of the registration and the tax number (rule 4.3). */
export const resolveOrganisation = (
  db: Db,
  identity: ActorIdentity,
  input: { id: string; isAccepted: boolean; reason: string },
  meta: RequestMeta,
): Promise<{ id: string }> =>
  asAdmin(db, identity, 'organisations.verify', async (tx, actor) => {
    const reason = checkReason(input.reason);
    const [found] = isUuid(input.id)
      ? await tx.select(columns).from(organisations).where(eq(organisations.id, input.id))
      : [];
    if (!found || !can(actor, 'organisations.verify', found)) throw new NotFoundError();
    if (found.isOwn) throw new ForbiddenError('A member cannot decide this check.');
    const changed = await tx
      .update(organisations)
      .set({
        verificationStatus: input.isAccepted ? 'verified' : 'rejected',
        verificationReason: input.isAccepted ? null : reason,
      })
      .where(and(eq(organisations.id, found.id), eq(organisations.verificationStatus, 'pending')))
      .returning({ id: organisations.id });
    if (changed.length === 0)
      throw new ConflictError('This organisation does not wait for a check.');
    await record(tx, {
      actorUserId: actor.userId,
      action: input.isAccepted ? 'organisation.verified' : 'organisation.rejected',
      targetType: 'organisation',
      targetId: found.id,
      countryCode: found.countryCode,
      requestId: meta.requestId,
      metadata: { reason },
    });
    const owners = await tx
      .select({ id: organisationMembers.id, userId: organisationMembers.userId })
      .from(organisationMembers)
      .where(
        and(
          eq(organisationMembers.organisationId, found.id),
          inArray(organisationMembers.role, ['owner']),
          sql`${organisationMembers.removedAt} is null`,
        ),
      );
    for (const { userId } of owners) {
      await enqueue(tx, {
        topic: 'organisation.resolved',
        payload: { userId },
        idempotencyKey: `organisation.resolved:${meta.requestId}:${found.id}:${userId}`,
      });
    }
    return { id: found.id };
  });
