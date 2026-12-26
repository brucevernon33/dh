import { isIP } from 'node:net';
import { type ActorIdentity, type Db, schema } from '@dh/db';
import { and, asc, desc, eq, isNotNull, lt, sql } from 'drizzle-orm';
import { can } from '../access/index.ts';
import { record } from '../audit/index.ts';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../errors.ts';
import { ipKey } from '../identity/network.ts';
import type { RequestMeta } from '../meta.ts';
import { enqueue } from '../outbox/index.ts';
import { decodeCursor, type PageInput, pageLimit, toPage } from '../page.ts';
import { isUuid } from '../uuid.ts';
import { applyRemoval } from './moderation.ts';
import { asAdmin, checkReason, inScope } from './shared.ts';

const { networkExceptions, privacyRequests, removals, signUps, users } = schema;

type Decision = { id: string; isAccepted: boolean; reason: string };

export const listPrivacyRequests = (
  db: Db,
  identity: ActorIdentity,
  input: PageInput & { status?: 'open' | 'resolved' | undefined },
) =>
  asAdmin(db, identity, 'privacy.manage', async (tx, actor) => {
    const before = decodeCursor(input.cursor);
    const limit = pageLimit(input.limit);
    const rows = await tx
      .select({
        id: privacyRequests.id,
        userId: privacyRequests.userId,
        userName: users.name,
        countryCode: privacyRequests.countryCode,
        kind: privacyRequests.kind,
        details: privacyRequests.details,
        status: privacyRequests.status,
        isAccepted: privacyRequests.isAccepted,
        decision: privacyRequests.decision,
        createdAt: privacyRequests.createdAt,
      })
      .from(privacyRequests)
      .leftJoin(users, eq(users.id, privacyRequests.userId))
      .where(
        and(
          inScope(actor, 'privacy.manage', privacyRequests.countryCode),
          input.status ? eq(privacyRequests.status, input.status) : undefined,
          before ? lt(privacyRequests.id, before) : undefined,
        ),
      )
      .orderBy(desc(privacyRequests.id))
      .limit(limit + 1);
    return toPage(rows, limit);
  });
export type AdminPrivacyRequest = Awaited<ReturnType<typeof listPrivacyRequests>>['items'][number];

/**
 * Decides a privacy request. An accepted deletion hides the account immediately and asks for its
 * erasure. A second superadmin approves the erasure (rule 17.9).
 */
export const resolvePrivacyRequest = (
  db: Db,
  identity: ActorIdentity,
  input: Decision,
  meta: RequestMeta,
): Promise<{ id: string }> =>
  asAdmin(db, identity, 'privacy.manage', async (tx, actor) => {
    const reason = checkReason(input.reason);
    const { isAccepted } = input;
    const [found] = isUuid(input.id)
      ? await tx.select().from(privacyRequests).where(eq(privacyRequests.id, input.id))
      : [];
    if (!found || !can(actor, 'privacy.manage', found)) throw new NotFoundError();
    if (found.userId === actor.userId) {
      throw new ForbiddenError('You cannot decide your own request.');
    }
    const changed = await tx
      .update(privacyRequests)
      .set({
        status: 'resolved',
        isAccepted,
        decision: reason,
        decidedBy: actor.userId,
        decidedAt: new Date(),
      })
      .where(and(eq(privacyRequests.id, found.id), eq(privacyRequests.status, 'open')))
      .returning({ id: privacyRequests.id });
    if (changed.length === 0) throw new ConflictError('This request has a decision.');
    const { countryCode, kind, userId } = found;
    await record(tx, {
      actorUserId: actor.userId,
      action: 'privacy.resolved',
      targetType: 'privacy_request',
      targetId: found.id,
      countryCode,
      requestId: meta.requestId,
      metadata: { kind, isAccepted, reason },
    });
    await enqueue(tx, {
      topic: 'privacy.resolved',
      payload: { userId },
      idempotencyKey: `privacy.resolved:${found.id}`,
    });
    if (kind === 'delete' && isAccepted) {
      const item = { type: 'user', id: userId } as const;
      const removal = await applyRemoval(tx, actor, { item, kind: 'deleted', reason }, meta);
      await tx
        .update(removals)
        .set({ erasureReason: 'privacy', erasureRequestedBy: actor.userId })
        .where(eq(removals.id, removal.id));
      await record(tx, {
        actorUserId: actor.userId,
        action: 'erasure.requested',
        targetType: 'user',
        targetId: userId,
        countryCode,
        requestId: meta.requestId,
        metadata: { item: 'user', reason },
      });
    }
    return { id: found.id };
  });

/** The new accounts, with the number of accounts from the same network (rules 16.1 and 21.4.5). */
export const listSignUps = (
  db: Db,
  identity: ActorIdentity,
  input: PageInput & { status?: 'approved' | 'waiting' | 'refused' | undefined },
) =>
  asAdmin(db, identity, 'sign_ups.manage', async (tx, actor) => {
    const before = decodeCursor(input.cursor);
    const limit = pageLimit(input.limit);
    const rows = await tx
      .select({
        id: signUps.id,
        userId: users.id,
        userName: users.name,
        countryCode: users.countryCode,
        network: signUps.network,
        status: signUps.status,
        sameNetwork: sql<number>`app.accounts_of_network(${users.id})`,
        createdAt: signUps.createdAt,
      })
      .from(signUps)
      .innerJoin(users, eq(users.id, signUps.userId))
      .where(
        and(
          inScope(actor, 'sign_ups.manage', users.countryCode),
          isNotNull(signUps.userId),
          input.status ? eq(signUps.status, input.status) : undefined,
          before ? lt(signUps.id, before) : undefined,
        ),
      )
      .orderBy(desc(signUps.id))
      .limit(limit + 1);
    return toPage(rows, limit);
  });
export type AdminSignUp = Awaited<ReturnType<typeof listSignUps>>['items'][number];

/** The manual check of a sign-up (rule 21.4.3). */
export const resolveSignUp = (
  db: Db,
  identity: ActorIdentity,
  input: Decision,
  meta: RequestMeta,
): Promise<{ id: string }> =>
  asAdmin(db, identity, 'sign_ups.manage', async (tx, actor) => {
    const reason = checkReason(input.reason);
    const [found] = isUuid(input.id)
      ? await tx
          .select({ id: signUps.id, userId: users.id, countryCode: users.countryCode })
          .from(signUps)
          .innerJoin(users, eq(users.id, signUps.userId))
          .where(eq(signUps.id, input.id))
      : [];
    if (!found || !can(actor, 'sign_ups.manage', found)) throw new NotFoundError();
    const changed = await tx
      .update(signUps)
      .set({
        status: input.isAccepted ? 'approved' : 'refused',
        decision: reason,
        decidedBy: actor.userId,
        decidedAt: new Date(),
      })
      .where(and(eq(signUps.id, found.id), eq(signUps.status, 'waiting')))
      .returning({ id: signUps.id });
    if (changed.length === 0) throw new ConflictError('This sign-up does not wait for a check.');
    await record(tx, {
      actorUserId: actor.userId,
      action: input.isAccepted ? 'sign_up.approved' : 'sign_up.refused',
      targetType: 'user',
      targetId: found.userId,
      countryCode: found.countryCode,
      requestId: meta.requestId,
      metadata: { reason },
    });
    if (input.isAccepted) {
      await enqueue(tx, {
        topic: 'sign_up.approved',
        payload: { userId: found.userId },
        idempotencyKey: `sign_up.approved:${found.id}`,
      });
    }
    return { id: found.id };
  });

export const listNetworkExceptions = (db: Db, identity: ActorIdentity) =>
  asAdmin(db, identity, 'sign_ups.manage', (tx, actor) =>
    tx
      .select({
        id: networkExceptions.ipKey,
        countryCode: networkExceptions.countryCode,
        maxAccounts: networkExceptions.maxAccounts,
        reason: networkExceptions.reason,
        createdAt: networkExceptions.createdAt,
      })
      .from(networkExceptions)
      .where(inScope(actor, 'sign_ups.manage', networkExceptions.countryCode))
      .orderBy(asc(networkExceptions.createdAt))
      .limit(200),
  );
export type NetworkException = Awaited<ReturnType<typeof listNetworkExceptions>>[number];

/** Permits more than five accounts from one address (rule 21.4.4). It does not save the address. */
export const addNetworkException = (
  db: Db,
  identity: ActorIdentity,
  input: { ip: string; countryCode: string; maxAccounts: number; reason: string },
  meta: RequestMeta,
): Promise<{ id: string }> =>
  asAdmin(db, identity, 'sign_ups.manage', async (tx, actor) => {
    const reason = checkReason(input.reason);
    const { countryCode, maxAccounts } = input;
    if (isIP(input.ip.trim()) === 0) throw new ValidationError('The IP address is not correct.');
    if (!Number.isInteger(maxAccounts) || maxAccounts < 6 || maxAccounts > 10_000) {
      throw new ValidationError('The number of accounts must be 6 to 10000.');
    }
    if (!can(actor, 'sign_ups.manage', { countryCode })) throw new ForbiddenError();
    const id = ipKey(input.ip);
    const added = await tx
      .insert(networkExceptions)
      .values({ ipKey: id, countryCode, maxAccounts, reason, createdBy: actor.userId })
      .onConflictDoNothing()
      .returning({ id: networkExceptions.ipKey });
    if (added.length === 0) throw new ConflictError('This address has an exception.');
    await record(tx, {
      actorUserId: actor.userId,
      action: 'network.exception_added',
      targetType: 'network',
      targetId: id,
      countryCode,
      requestId: meta.requestId,
      metadata: { maxAccounts, reason },
    });
    return { id };
  });

export const removeNetworkException = (
  db: Db,
  identity: ActorIdentity,
  id: string,
  meta: RequestMeta,
): Promise<{ id: string }> =>
  asAdmin(db, identity, 'sign_ups.manage', async (tx, actor) => {
    const [removed] = await tx
      .delete(networkExceptions)
      .where(
        and(
          eq(networkExceptions.ipKey, id),
          inScope(actor, 'sign_ups.manage', networkExceptions.countryCode),
        ),
      )
      .returning({ id: networkExceptions.ipKey, countryCode: networkExceptions.countryCode });
    if (!removed) throw new NotFoundError();
    await record(tx, {
      actorUserId: actor.userId,
      action: 'network.exception_removed',
      targetType: 'network',
      targetId: id,
      countryCode: removed.countryCode,
      requestId: meta.requestId,
    });
    return { id };
  });
