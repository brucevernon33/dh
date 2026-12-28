import type { Me, Permission, PlatformRole, RoleGrant } from '@dh/api/client';

/*
 * These functions only hide controls that cannot operate. They do not protect data.
 * The API examines each request.
 */

const RANK: Record<PlatformRole, number> = {
  global_superadmin: 5,
  country_superadmin: 4,
  admin: 3,
  moderator: 2,
  country_developer: 1,
};

export function has(me: Me, permission: Permission): boolean {
  return me.permissions.some((grant) => grant.permission === permission);
}

export function hasIn(me: Me, permission: Permission, countryCode: string | null): boolean {
  return me.permissions.some(
    (grant) =>
      grant.permission === permission &&
      (grant.countryCode === null || grant.countryCode === countryCode),
  );
}

export function rank(roles: RoleGrant[]): number {
  return Math.max(0, ...roles.map((grant) => RANK[grant.role]));
}

export function canChangeUser(
  me: Me,
  user: { id: string; countryCode: string; roles: RoleGrant[] },
  permission: Permission = 'users.suspend',
): boolean {
  return (
    user.id !== me.user.id &&
    hasIn(me, permission, user.countryCode) &&
    rank(user.roles) < rank(me.roles)
  );
}

export const COUNTRY_ROLES: PlatformRole[] = [
  'moderator',
  'admin',
  'country_developer',
  'country_superadmin',
];

export function grantableRoles(me: Me): PlatformRole[] {
  if (!has(me, 'roles.grant')) return [];
  if (me.roles.some((grant) => grant.role === 'global_superadmin')) {
    return [...COUNTRY_ROLES, 'global_superadmin'];
  }
  return ['moderator', 'admin', 'country_developer'];
}

export function canRevoke(
  me: Me,
  grant: { user: { id: string }; role: PlatformRole; countryCode: string | null },
): boolean {
  return (
    grant.user.id !== me.user.id &&
    grantableRoles(me).includes(grant.role) &&
    hasIn(me, 'roles.grant', grant.countryCode)
  );
}
