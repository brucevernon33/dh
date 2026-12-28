import { type ActorIdentity, type ActorRole, type Db, schema, withActor } from '@dh/db';
import { eq, sql } from 'drizzle-orm';
import { type PermissionGrant, permissionsOf } from '../access/index.ts';
import { UnauthenticatedError, ValidationError } from '../errors.ts';

const { countries, users } = schema;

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
  timeZone: sql<string>`coalesce(${users.timeZone}, ${countries.timeZone})`,
};

export type Profile = {
  user: Omit<Pick<typeof users.$inferSelect, keyof typeof profileColumns>, 'timeZone'> & {
    timeZone: string;
  };
  roles: readonly ActorRole[];
  permissions: PermissionGrant[];
};

/** Reads the data of the actor. */
export function getProfile(db: Db, identity: ActorIdentity): Promise<Profile> {
  return withActor(db, identity, async (tx, actor) => {
    const [user] = await tx
      .select(profileColumns)
      .from(users)
      .innerJoin(countries, eq(countries.code, users.countryCode))
      .where(eq(users.id, actor.userId));
    if (!user) throw new UnauthenticatedError();
    return { user, roles: actor.roles, permissions: permissionsOf(actor) };
  });
}

/** The dates and times use this zone (rule 6.7). `null` selects the zone of the country. */
export async function setTimeZone(
  db: Db,
  identity: ActorIdentity,
  timeZone: string | null,
): Promise<void> {
  if (timeZone !== null && !Intl.supportedValuesOf('timeZone').includes(timeZone)) {
    throw new ValidationError('Select a time zone from the list.');
  }
  await withActor(db, identity, (tx) => tx.execute(sql`select app.set_time_zone(${timeZone})`));
}
