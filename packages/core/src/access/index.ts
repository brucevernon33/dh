import type { Actor, PlatformRole } from '@dh/db';
import { ForbiddenError, StrongFactorRequiredError } from '../errors.ts';

export const PERMISSIONS = [
  'admin.panel.view',
  'users.read',
  'users.suspend',
  'organisations.read',
  'roles.read',
  'roles.grant',
  'audit.read',
  'countries.read',
  'countries.update',
  'disputes.read',
  'disputes.resolve',
  'payments.read',
  'payments.manage',
  'prices.read',
  'prices.update',
  'assistant.update',
  'moderation.read',
  'moderation.hide',
  'appeals.decide',
  'content.delete',
  'privacy.manage',
  'sign_ups.manage',
  'partners.manage',
  'organisations.verify',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** `null` means global. */
export type Scope = { countryCode: string | null };
export type PermissionGrant = { permission: Permission; countryCode: string | null };

const MODERATOR: readonly Permission[] = [
  'admin.panel.view',
  'users.read',
  'organisations.read',
  'moderation.read',
  'moderation.hide',
];

/** The one table that connects each role to its permissions. All other pairs are denied. */
const ROLE_PERMISSIONS: ReadonlyMap<PlatformRole, ReadonlySet<Permission>> = new Map([
  ['moderator', new Set(MODERATOR)],
  [
    'admin',
    new Set<Permission>([
      ...MODERATOR,
      'users.suspend',
      'audit.read',
      'disputes.read',
      'disputes.resolve',
      'payments.read',
      'payments.manage',
      'appeals.decide',
      'sign_ups.manage',
      'organisations.verify',
    ]),
  ],
  ['country_superadmin', new Set(PERMISSIONS)],
  ['global_superadmin', new Set(PERMISSIONS)],
  // This role never gets personal data (rule 25.6).
  ['country_developer', new Set<Permission>(['admin.panel.view', 'countries.read'])],
]);

/** Keep these numbers equal to `app.user_rank` in `0001_security.sql`. */
const RANK: Record<PlatformRole, number> = {
  global_superadmin: 5,
  country_superadmin: 4,
  admin: 3,
  moderator: 2,
  country_developer: 1,
};

const gives = (role: PlatformRole, permission: Permission) =>
  ROLE_PERMISSIONS.get(role)?.has(permission) ?? false;

export function can(actor: Actor, permission: Permission, scope: Scope): boolean {
  return actor.roles.some(
    ({ role, countryCode }) =>
      (countryCode === null || countryCode === scope.countryCode) && gives(role, permission),
  );
}

function requirePermission(actor: Actor, permission: Permission, scope: Scope): void {
  if (!can(actor, permission, scope)) throw new ForbiddenError();
}

export { requirePermission as require };

/** The countries where the actor has this permission. Use it to filter each list. */
export function scopeOf(actor: Actor, permission: Permission): 'global' | string[] {
  const roles = actor.roles.filter(({ role }) => gives(role, permission));
  if (roles.some(({ countryCode }) => countryCode === null)) return 'global';
  return [...new Set(roles.map(({ countryCode }) => countryCode as string))].sort();
}

export function permissionsOf(actor: Actor): PermissionGrant[] {
  return PERMISSIONS.flatMap((permission): PermissionGrant[] => {
    const scope = scopeOf(actor, permission);
    if (scope === 'global') return [{ permission, countryCode: null }];
    return scope.map((countryCode) => ({ permission, countryCode }));
  });
}

/** The highest rank of the actor in one country. A person without a role has the rank 0. */
export function rankIn(actor: Actor, countryCode: string): number {
  return actor.roles
    .filter((role) => role.countryCode === null || role.countryCode === countryCode)
    .reduce((highest, { role }) => Math.max(highest, RANK[role]), 0);
}

/** Tells if the actor can grant or revoke this role in this scope. */
export function canManageRole(
  actor: Actor,
  role: PlatformRole,
  countryCode: string | null,
): boolean {
  if (actor.roles.some((own) => own.role === 'global_superadmin')) return true;
  const isLowRole = role === 'moderator' || role === 'admin' || role === 'country_developer';
  return isLowRole && countryCode !== null && can(actor, 'roles.grant', { countryCode });
}

export type RoleCountryRule = 'necessary' | 'not_permitted' | 'optional';

export function roleCountryRule(role: PlatformRole): RoleCountryRule {
  if (role === 'global_superadmin') return 'not_permitted';
  return role === 'moderator' || role === 'admin' ? 'optional' : 'necessary';
}

/** Each administrator action needs a passkey or a two-factor sign-in. */
export function requireStrongFactor(actor: Actor): void {
  if (actor.authStrength === 'password') throw new StrongFactorRequiredError();
}
