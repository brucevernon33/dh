import { type ActorIdentity, type Db, schema } from '@dh/db';
import { and, count, eq, isNull, sql } from 'drizzle-orm';
import { type Permission, scopeOf } from '../access/index.ts';
import { asAdmin, inScope } from './shared.ts';

const { countries, organisations, roleAssignments, users } = schema;

export type AdminOverview = {
  users: { total: number; active: number; suspended: number } | null;
  organisations: { total: number; verified: number } | null;
  roles: { active: number } | null;
  countries: { total: number; active: number } | null;
};

/** Counts in the scope of the actor. A section without a permission is `null`. */
export function overview(db: Db, identity: ActorIdentity): Promise<AdminOverview> {
  return asAdmin(db, identity, 'admin.panel.view', async (tx, actor) => {
    const has = (permission: Permission) => scopeOf(actor, permission).length > 0;
    const countIf = (condition: ReturnType<typeof eq>) =>
      sql<number>`count(*) filter (where ${condition})`.mapWith(Number);

    const [userCounts] = has('users.read')
      ? await tx
          .select({
            total: count(),
            active: countIf(eq(users.status, 'active')),
            suspended: countIf(eq(users.status, 'suspended')),
          })
          .from(users)
          .where(inScope(actor, 'users.read', users.countryCode))
      : [];
    const [organisationCounts] = has('organisations.read')
      ? await tx
          .select({
            total: count(),
            verified: countIf(eq(organisations.verificationStatus, 'verified')),
          })
          .from(organisations)
          .where(inScope(actor, 'organisations.read', organisations.countryCode))
      : [];
    const [roleCounts] = has('roles.read')
      ? await tx
          .select({ active: count() })
          .from(roleAssignments)
          .where(
            and(
              isNull(roleAssignments.revokedAt),
              inScope(actor, 'roles.read', roleAssignments.countryCode),
            ),
          )
      : [];
    const [countryCounts] = has('countries.read')
      ? await tx
          .select({ total: count(), active: countIf(eq(countries.status, 'active')) })
          .from(countries)
          .where(inScope(actor, 'countries.read', countries.code))
      : [];
    return {
      users: userCounts ?? null,
      organisations: organisationCounts ?? null,
      roles: roleCounts ?? null,
      countries: countryCounts ?? null,
    };
  });
}
