import { type ActorIdentity, type Db, loadActor, type PlatformRole, schema, type Tx } from '@dh/db';
import { and, count, desc, eq, isNull, lt, sql } from 'drizzle-orm';
import { canManageRole, roleCountryRule } from '../access/index.ts';
import { record } from '../audit/index.ts';
import { isUniqueViolation } from '../database-errors.ts';
import {
  ConflictError,
  ForbiddenError,
  LastSuperadminError,
  NotFoundError,
  ValidationError,
} from '../errors.ts';
import type { RequestMeta } from '../meta.ts';
import { enqueue } from '../outbox/index.ts';
import { decodeCursor, type Page, type PageInput, pageLimit, toPage } from '../page.ts';
import { isUuid, uuidv7 } from '../uuid.ts';
import { asAdmin, checkReason, inScope } from './shared.ts';

const { countries, roleAssignments, users } = schema;

/** Each change of the number of global superadmins takes this lock first. */
export async function lockSuperadmins(tx: Tx): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('dh.global_superadmins', 0))`);
}

/** Counts the global superadmins who can sign in. */
export async function countSuperadmins(tx: Tx): Promise<number> {
  const [row] = await tx
    .select({ total: count() })
    .from(roleAssignments)
    .innerJoin(users, and(eq(users.id, roleAssignments.userId), eq(users.status, 'active')))
    .where(and(eq(roleAssignments.role, 'global_superadmin'), isNull(roleAssignments.revokedAt)));
  return row?.total ?? 0;
}

function selectRoles(tx: Tx) {
  return tx
    .select({
      id: roleAssignments.id,
      userId: roleAssignments.userId,
      // Row-level security gives NULL for a user who is outside the scope.
      userName: users.name,
      userEmail: users.email,
      role: roleAssignments.role,
      countryCode: roleAssignments.countryCode,
      grantedBy: roleAssignments.grantedBy,
      createdAt: roleAssignments.createdAt,
    })
    .from(roleAssignments)
    .leftJoin(users, eq(users.id, roleAssignments.userId))
    .$dynamic();
}
type RoleRow = Awaited<ReturnType<typeof selectRoles>>[number];

const toAdminRole = ({ userId, userName, userEmail, ...role }: RoleRow) => ({
  ...role,
  user: { id: userId, name: userName, email: userEmail },
});
export type AdminRole = ReturnType<typeof toAdminRole>;

export function listRoles(
  db: Db,
  identity: ActorIdentity,
  input: PageInput,
): Promise<Page<AdminRole>> {
  return asAdmin(db, identity, 'roles.read', async (tx, actor) => {
    const before = decodeCursor(input.cursor);
    const limit = pageLimit(input.limit);
    const rows = await selectRoles(tx)
      .where(
        and(
          isNull(roleAssignments.revokedAt),
          inScope(actor, 'roles.read', roleAssignments.countryCode),
          before ? lt(roleAssignments.id, before) : undefined,
        ),
      )
      .orderBy(desc(roleAssignments.id))
      .limit(limit + 1);
    return toPage(rows.map(toAdminRole), limit);
  });
}

export type GrantRoleInput = {
  userId: string;
  role: PlatformRole;
  countryCode: string | null;
  reason: string;
};

const OWN_ROLES = 'You cannot change your own roles.';
const ROLE_EXISTS = 'The user already has this role.';

export async function grantRole(
  db: Db,
  identity: ActorIdentity,
  input: GrantRoleInput,
  meta: RequestMeta,
): Promise<AdminRole> {
  const { userId, role, countryCode } = input;
  const work = asAdmin(db, identity, 'roles.grant', async (tx, actor) => {
    const reason = checkReason(input.reason);
    const rule = roleCountryRule(role);
    if (rule === 'necessary' && countryCode === null) {
      throw new ValidationError('This role needs a country.');
    }
    if (rule === 'not_permitted' && countryCode !== null) {
      throw new ValidationError('This role must not have a country.');
    }
    if (userId === actor.userId) throw new ForbiddenError(OWN_ROLES);
    if (!canManageRole(actor, role, countryCode)) throw new ForbiddenError();
    if (countryCode !== null) {
      const known = await tx
        .select({ code: countries.code })
        .from(countries)
        .where(eq(countries.code, countryCode));
      if (known.length === 0) throw new ValidationError('This country does not exist.');
    }

    if (!isUuid(userId)) throw new NotFoundError('The user does not exist.');
    // The lock makes a simultaneous suspension wait.
    const [target] = await tx
      .select({ status: users.status, emailVerified: users.emailVerified })
      .from(users)
      .where(eq(users.id, userId))
      .for('update');
    if (!target) throw new NotFoundError('The user does not exist.');
    if (target.status !== 'active' || !target.emailVerified) {
      throw new ConflictError('The user must be active and have a verified email address.');
    }

    const id = uuidv7();
    await tx
      .insert(roleAssignments)
      .values({ id, userId, role, countryCode, grantedBy: actor.userId });
    await record(tx, {
      actorUserId: actor.userId,
      action: 'role.granted',
      targetType: 'user',
      targetId: userId,
      countryCode,
      requestId: meta.requestId,
      metadata: { role, reason },
    });
    await enqueue(tx, {
      topic: 'role.granted',
      payload: { roleId: id, userId, role, countryCode },
      idempotencyKey: `role.granted:${id}`,
    });
    const [row] = await selectRoles(tx).where(eq(roleAssignments.id, id));
    return toAdminRole(row as RoleRow);
  });
  return work.catch((error: unknown) => {
    if (isUniqueViolation(error, 'role_assignments_active_idx'))
      throw new ConflictError(ROLE_EXISTS);
    throw error;
  });
}

export function revokeRole(
  db: Db,
  identity: ActorIdentity,
  input: { roleId: string; reason: string },
  meta: RequestMeta,
): Promise<{ id: string }> {
  return asAdmin(db, identity, 'roles.grant', async (tx, firstActor) => {
    const reason = checkReason(input.reason);
    if (!isUuid(input.roleId)) throw new NotFoundError();
    const [found] = await tx
      .select({
        userId: roleAssignments.userId,
        role: roleAssignments.role,
        countryCode: roleAssignments.countryCode,
      })
      .from(roleAssignments)
      .where(and(eq(roleAssignments.id, input.roleId), isNull(roleAssignments.revokedAt)));
    if (!found) throw new NotFoundError();
    if (found.userId === firstActor.userId) throw new ForbiddenError(OWN_ROLES);

    let actor = firstActor;
    if (found.role === 'global_superadmin') {
      // The roles can change while this transaction waits for the lock. Read them again.
      await lockSuperadmins(tx);
      if ((await countSuperadmins(tx)) <= 1) throw new LastSuperadminError();
      actor = await loadActor(tx, identity);
    }
    if (!canManageRole(actor, found.role, found.countryCode)) throw new ForbiddenError();

    const changed = await tx
      .update(roleAssignments)
      .set({ revokedAt: new Date(), revokedBy: actor.userId })
      .where(and(eq(roleAssignments.id, input.roleId), isNull(roleAssignments.revokedAt)))
      .returning({ id: roleAssignments.id });
    if (changed.length === 0) throw new NotFoundError();
    await record(tx, {
      actorUserId: actor.userId,
      action: 'role.revoked',
      targetType: 'user',
      targetId: found.userId,
      countryCode: found.countryCode,
      requestId: meta.requestId,
      metadata: { role: found.role, reason },
    });
    await enqueue(tx, {
      topic: 'role.revoked',
      payload: { roleId: input.roleId, userId: found.userId, role: found.role },
      idempotencyKey: `role.revoked:${input.roleId}`,
    });
    return { id: input.roleId };
  });
}
