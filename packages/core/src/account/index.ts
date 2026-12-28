import { type ActorIdentity, type ActorRole, type Db, schema, withActor } from '@dh/db';
import { eq } from 'drizzle-orm';
import { type PermissionGrant, permissionsOf } from '../access/index.ts';
import { UnauthenticatedError } from '../errors.ts';

const { users } = schema;

const profileColumns = {
  id: users.id,
  name: users.name,
  email: users.email,
  emailVerified: users.emailVerified,
  phoneNumber: users.phoneNumber,
  phoneNumberVerified: users.phoneNumberVerified,
  countryCode: users.countryCode,
  status: users.status,
  twoFactorEnabled: users.twoFactorEnabled,
  createdAt: users.createdAt,
};

export type Profile = {
  user: Pick<typeof users.$inferSelect, keyof typeof profileColumns>;
  roles: readonly ActorRole[];
  permissions: PermissionGrant[];
};

/** Reads the data of the actor. */
export function getProfile(db: Db, identity: ActorIdentity): Promise<Profile> {
  return withActor(db, identity, async (tx, actor) => {
    const [user] = await tx.select(profileColumns).from(users).where(eq(users.id, actor.userId));
    if (!user) throw new UnauthenticatedError();
    return { user, roles: actor.roles, permissions: permissionsOf(actor) };
  });
}
