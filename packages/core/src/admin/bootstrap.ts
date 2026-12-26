import { type Db, schema, withContext } from '@dh/db';
import { and, eq, isNull } from 'drizzle-orm';
import { record } from '../audit/index.ts';
import { ConflictError, NotFoundError } from '../errors.ts';
import { enqueue } from '../outbox/index.ts';
import { uuidv7 } from '../uuid.ts';
import { lockSuperadmins } from './roles.ts';

const { roleAssignments, users } = schema;

/** Makes a verified user the first global superadmin. It refuses if one exists. */
export function bootstrap(db: Db, email: string): Promise<{ userId: string }> {
  return withContext(db, 'system', async (tx) => {
    await lockSuperadmins(tx);
    const existing = await tx
      .select({ id: roleAssignments.id })
      .from(roleAssignments)
      .where(and(eq(roleAssignments.role, 'global_superadmin'), isNull(roleAssignments.revokedAt)))
      .limit(1);
    if (existing.length > 0) throw new ConflictError('A global superadmin already exists.');

    const [user] = await tx
      .select({ id: users.id, status: users.status, emailVerified: users.emailVerified })
      .from(users)
      .where(eq(users.email, email.trim().toLowerCase()));
    if (!user) throw new NotFoundError('No user has this email address.');
    if (user.status !== 'active' || !user.emailVerified) {
      throw new ConflictError('The user must be active and have a verified email address.');
    }

    const id = uuidv7();
    await tx.insert(roleAssignments).values({ id, userId: user.id, role: 'global_superadmin' });
    await record(tx, {
      actorUserId: null,
      action: 'admin.bootstrapped',
      targetType: 'user',
      targetId: user.id,
      countryCode: null,
      requestId: null,
      metadata: { role: 'global_superadmin' },
    });
    await enqueue(tx, {
      topic: 'role.granted',
      payload: { roleId: id, userId: user.id, role: 'global_superadmin', countryCode: null },
      idempotencyKey: `role.granted:${id}`,
    });
    return { userId: user.id };
  });
}
