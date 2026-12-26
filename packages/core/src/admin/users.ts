import { type Actor, type ActorIdentity, type Db, schema, type Tx } from '@dh/db';
import { and, desc, eq, ilike, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { can, rankIn } from '../access/index.ts';
import { record } from '../audit/index.ts';
import { ConflictError, ForbiddenError, NotFoundError } from '../errors.ts';
import type { RequestMeta } from '../meta.ts';
import { enqueue } from '../outbox/index.ts';
import { decodeCursor, type Page, type PageInput, pageLimit, toPage } from '../page.ts';
import { isUuid } from '../uuid.ts';
import { asAdmin, checkReason, inScope } from './shared.ts';

const { roleAssignments, users } = schema;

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

function changeStatus(
  db: Db,
  identity: ActorIdentity,
  input: ChangeInput,
  meta: RequestMeta,
  change: { from: UserStatus; to: UserStatus; action: 'user.suspended' | 'user.restored' },
): Promise<AdminUser> {
  return asAdmin(db, identity, 'users.suspend', async (tx, actor) => {
    const reason = checkReason(input.reason);
    if (input.userId === actor.userId) {
      throw new ForbiddenError('You cannot change your own account.');
    }
    if (!isUuid(input.userId)) throw new NotFoundError();
    const [target] = await tx
      .select({
        status: users.status,
        countryCode: users.countryCode,
      })
      .from(users)
      .where(eq(users.id, input.userId))
      .for('update');
    // Row-level security hides a user who is outside the scope.
    if (!target) throw new NotFoundError();
    if (!can(actor, 'users.suspend', { countryCode: target.countryCode })) {
      throw new ForbiddenError();
    }
    // Read the rank after the lock, in a new statement. The first statement can wait for a grant,
    // but it does not see the new role.
    const [found] = await tx
      .select({ rank: sql<number>`app.user_rank(${users.id})` })
      .from(users)
      .where(eq(users.id, input.userId));
    if (!found || found.rank >= rankIn(actor, target.countryCode)) {
      throw new ForbiddenError('This person has an equal or higher rank.');
    }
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
