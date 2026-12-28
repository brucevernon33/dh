import { type Actor, type ActorIdentity, type Db, schema, type Tx } from '@dh/db';
import { and, desc, eq, ilike, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { can, type Permission, rankIn } from '../access/index.ts';
import { record } from '../audit/index.ts';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../errors.ts';
import type { RequestMeta } from '../meta.ts';
import { freeActionKeys } from '../money/access.ts';
import { readCredits } from '../money/credits.ts';
import { becomeSystem } from '../money/shared.ts';
import { enqueue } from '../outbox/index.ts';
import { decodeCursor, type Page, type PageInput, pageLimit, toPage } from '../page.ts';
import { isUuid, uuidv7 } from '../uuid.ts';
import { asAdmin, checkReason, inScope } from './shared.ts';

const { creditEntries, freeActions, roleAssignments, users, warnings } = schema;

export type UserStatus = (typeof schema.userStatus.enumValues)[number];

const userColumns = {
  id: users.id,
  name: users.name,
  email: users.email,
  emailVerified: users.emailVerified,
  phoneNumberVerified: users.phoneNumberVerified,
  countryCode: users.countryCode,
  status: users.status,
  twoFactorEnabled: users.twoFactorEnabled,
  createdAt: users.createdAt,
};
type UserRow = Pick<typeof users.$inferSelect, keyof typeof userColumns>;
type RoleRow = Pick<typeof roleAssignments.$inferSelect, 'id' | 'role' | 'countryCode'>;
export type AdminUser = UserRow & { roles: RoleRow[] };

async function addRoles(tx: Tx, actor: Actor, rows: UserRow[]): Promise<AdminUser[]> {
  if (rows.length === 0) return [];
  const roles = await tx
    .select({
      userId: roleAssignments.userId,
      id: roleAssignments.id,
      role: roleAssignments.role,
      countryCode: roleAssignments.countryCode,
    })
    .from(roleAssignments)
    .where(
      and(
        inArray(
          roleAssignments.userId,
          rows.map((row) => row.id),
        ),
        isNull(roleAssignments.revokedAt),
        inScope(actor, 'roles.read', roleAssignments.countryCode),
      ),
    )
    .orderBy(roleAssignments.id);
  return rows.map((row) => ({
    ...row,
    roles: roles
      .filter((role) => role.userId === row.id)
      .map(({ id, role, countryCode }) => ({ id, role, countryCode })),
  }));
}

export type ListUsersInput = PageInput & {
  /** A part of the name, or the full email address. The database cannot search encrypted text. */
  query?: string | undefined;
  country?: string | undefined;
  status?: UserStatus | undefined;
};

export function listUsers(
  db: Db,
  identity: ActorIdentity,
  input: ListUsersInput,
): Promise<Page<AdminUser>> {
  return asAdmin(db, identity, 'users.read', async (tx, actor) => {
    const before = decodeCursor(input.cursor);
    const limit = pageLimit(input.limit);
    const text = input.query?.trim();
    // The characters %, _ and \ have a special meaning in LIKE.
    const pattern = text ? `%${text.replace(/[\\%_]/g, '\\$&')}%` : undefined;
    const rows = await tx
      .select(userColumns)
      .from(users)
      .where(
        and(
          inScope(actor, 'users.read', users.countryCode),
          input.country ? eq(users.countryCode, input.country) : undefined,
          input.status ? eq(users.status, input.status) : undefined,
          text && pattern ? or(eq(users.email, text), ilike(users.name, pattern)) : undefined,
          before ? lt(users.id, before) : undefined,
        ),
      )
      .orderBy(desc(users.id))
      .limit(limit + 1);
    const page = toPage(rows, limit);
    return { ...page, items: await addRoles(tx, actor, page.items) };
  });
}

type ChangeInput = { userId: string; reason: string };

/** Locks a user of a lower rank in the scope of the actor. */
async function lockTarget(tx: Tx, actor: Actor, userId: string, permission: Permission) {
  if (userId === actor.userId) throw new ForbiddenError('You cannot change your own account.');
  if (!isUuid(userId)) throw new NotFoundError();
  await tx.execute(sql`select app.lock_user(${userId})`);
  const [target] = await tx
    .select({ status: users.status, countryCode: users.countryCode })
    .from(users)
    .where(eq(users.id, userId));
  // Row-level security hides a user who is outside the scope.
  if (!target) throw new NotFoundError();
  if (!can(actor, permission, { countryCode: target.countryCode })) throw new ForbiddenError();
  // Read the rank after the lock, in a new statement. The first statement can wait for a grant,
  // but it does not see the new role.
  const [found] = await tx
    .select({ rank: sql<number>`app.user_rank(${users.id})` })
    .from(users)
    .where(eq(users.id, userId));
  if (!found || found.rank >= rankIn(actor, target.countryCode)) {
    throw new ForbiddenError('This person has an equal or higher rank.');
  }
  return target;
}

function changeStatus(
  db: Db,
  identity: ActorIdentity,
  input: ChangeInput,
  meta: RequestMeta,
  change: { from: UserStatus; to: UserStatus; action: 'user.suspended' | 'user.restored' },
): Promise<AdminUser> {
  return asAdmin(db, identity, 'users.suspend', async (tx, actor) => {
    const reason = checkReason(input.reason);
    const target = await lockTarget(tx, actor, input.userId, 'users.suspend');
    if (target.status !== change.from) {
      throw new ConflictError(`The status of this user is ${target.status}.`);
    }

    // A database trigger ends all sessions when the status is not `active`.
    const updated = await tx
      .update(users)
      .set({ status: change.to, updatedAt: new Date() })
      .where(eq(users.id, input.userId))
      .returning(userColumns);
    const auditId = await record(tx, {
      actorUserId: actor.userId,
      action: change.action,
      targetType: 'user',
      targetId: input.userId,
      countryCode: target.countryCode,
      requestId: meta.requestId,
      metadata: { reason },
    });
    await enqueue(tx, {
      topic: change.action,
      payload: { userId: input.userId },
      idempotencyKey: `${change.action}:${auditId}`,
    });
    return (await addRoles(tx, actor, updated))[0] as AdminUser;
  });
}

/** Suspends a user and ends all of their sessions in the same transaction. */
export const suspendUser = (
  db: Db,
  identity: ActorIdentity,
  input: ChangeInput,
  meta: RequestMeta,
) =>
  changeStatus(db, identity, input, meta, {
    from: 'active',
    to: 'suspended',
    action: 'user.suspended',
  });

export const restoreUser = (
  db: Db,
  identity: ActorIdentity,
  input: ChangeInput,
  meta: RequestMeta,
) =>
  changeStatus(db, identity, input, meta, {
    from: 'suspended',
    to: 'active',
    action: 'user.restored',
  });

/** Warns a user (rule 3.4). A serious violation also removes the free action (rule 21.6.7). */
export const warnUser = (
  db: Db,
  identity: ActorIdentity,
  input: ChangeInput & { isSerious: boolean },
  meta: RequestMeta,
): Promise<{ id: string }> =>
  asAdmin(db, identity, 'moderation.hide', async (tx, actor) => {
    const reason = checkReason(input.reason);
    const { userId, isSerious } = input;
    const { countryCode } = await lockTarget(tx, actor, userId, 'moderation.hide');
    await record(tx, {
      actorUserId: actor.userId,
      action: 'user.warned',
      targetType: 'user',
      targetId: userId,
      countryCode,
      requestId: meta.requestId,
      metadata: { reason, isSerious },
    });
    await becomeSystem(tx);
    const id = uuidv7();
    await tx
      .insert(warnings)
      .values({ id, userId, countryCode, reason, isSerious, createdBy: actor.userId });
    if (isSerious) {
      const revokedAt = new Date();
      await tx
        .insert(freeActions)
        .values({ userId, revokedAt, ...(await freeActionKeys(tx, userId)) })
        // An old account of this person possibly has the row. It also stops a free action.
        .onConflictDoNothing();
      await tx.update(freeActions).set({ revokedAt }).where(eq(freeActions.userId, userId));
    }
    await enqueue(tx, {
      topic: 'user.warned',
      payload: { userId },
      idempotencyKey: `user.warned:${id}`,
    });
    return { id };
  });

/** Gives credits, or removes them with a negative number (rule 14.1). */
export const changeCredits = (
  db: Db,
  identity: ActorIdentity,
  input: ChangeInput & { change: number },
  meta: RequestMeta,
): Promise<{ credits: number }> =>
  asAdmin(db, identity, 'payments.manage', async (tx, actor) => {
    const reason = checkReason(input.reason);
    const { userId, change } = input;
    if (!Number.isInteger(change) || change === 0 || Math.abs(change) > 1000) {
      throw new ValidationError('Write a number from -1,000 to 1,000, but not 0.');
    }
    const { countryCode } = await lockTarget(tx, actor, userId, 'payments.manage');
    await record(tx, {
      actorUserId: actor.userId,
      action: 'user.credits_changed',
      targetType: 'user',
      targetId: userId,
      countryCode,
      requestId: meta.requestId,
      metadata: { reason, change },
    });
    await becomeSystem(tx);
    const credits = (await readCredits(tx, userId)) + change;
    if (credits < 0) throw new ConflictError('The user does not have this number of credits.');
    await tx
      .insert(creditEntries)
      .values({ id: uuidv7(), userId, countryCode, change, reason, createdBy: actor.userId });
    return { credits };
  });
