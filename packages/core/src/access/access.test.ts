import type { Actor, PlatformRole } from '@dh/db';
import { describe, expect, it } from 'vitest';
import { ForbiddenError } from '../errors.ts';
import {
  can,
  canManageRole,
  PERMISSIONS,
  type Permission,
  permissionsOf,
  rankIn,
  require as requirePermission,
  scopeOf,
} from './index.ts';

const actor = (...roles: [PlatformRole, string | null][]): Actor => ({
  userId: 'u',
  authStrength: 'mfa',
  roles: roles.map(([role, countryCode], index) => ({ id: String(index), role, countryCode })),
});
const allowed = (who: Actor, countryCode: string | null) =>
  PERMISSIONS.filter((permission) => can(who, permission, { countryCode }));

const MODERATOR: Permission[] = [
  'admin.panel.view',
  'users.read',
  'organisations.read',
  'moderation.read',
  'moderation.hide',
];
const ADMIN: Permission[] = [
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
];
const sorted = (list: Permission[]) =>
  PERMISSIONS.filter((permission) => list.includes(permission));

describe('can', () => {
  it('denies everything without a role', () => {
    expect(allowed(actor(), null)).toEqual([]);
    expect(allowed(actor(), 'IN')).toEqual([]);
  });

  it('gives each role only its permissions', () => {
    expect(allowed(actor(['moderator', null]), 'IN')).toEqual(sorted(MODERATOR));
    expect(allowed(actor(['admin', null]), null)).toEqual(sorted(ADMIN));
    expect(allowed(actor(['global_superadmin', null]), null)).toEqual([...PERMISSIONS]);
    expect(allowed(actor(['country_superadmin', 'IN']), 'IN')).toEqual([...PERMISSIONS]);
    expect(allowed(actor(['country_developer', 'IN']), 'IN')).toEqual([
      'admin.panel.view',
      'countries.read',
    ]);
  });

  it('keeps a country role in its country', () => {
    const who = actor(['country_superadmin', 'IN'], ['moderator', 'US']);
    expect(allowed(who, null)).toEqual([]);
    expect(allowed(who, 'US')).toEqual(sorted(MODERATOR));
    expect(allowed(who, 'GB')).toEqual([]);
  });

  it('denies a permission or a role that does not exist', () => {
    expect(can(actor(['global_superadmin', null]), 'x' as Permission, { countryCode: null })).toBe(
      false,
    );
    expect(
      can(actor(['toString' as PlatformRole, null]), 'users.read', { countryCode: null }),
    ).toBe(false);
  });
});

describe('require', () => {
  it('throws ForbiddenError', () => {
    expect(() => requirePermission(actor(), 'users.read', { countryCode: 'IN' })).toThrow(
      ForbiddenError,
    );
    requirePermission(actor(['admin', 'IN']), 'users.read', { countryCode: 'IN' });
  });
});

describe('scopeOf', () => {
  it('gives the countries for one permission, not for all roles together', () => {
    const who = actor(['admin', 'IN'], ['moderator', 'US']);
    expect(scopeOf(who, 'users.read')).toEqual(['IN', 'US']);
    expect(scopeOf(who, 'audit.read')).toEqual(['IN']);
    expect(scopeOf(who, 'roles.read')).toEqual([]);
    expect(scopeOf(actor(['admin', null], ['admin', 'IN']), 'audit.read')).toBe('global');
  });
});

describe('permissionsOf', () => {
  it('lists each permission one time and omits a country that global covers', () => {
    expect(permissionsOf(actor(['moderator', null], ['moderator', 'IN']))).toEqual(
      sorted(MODERATOR).map((permission) => ({ permission, countryCode: null })),
    );
  });
});

describe('rankIn', () => {
  it('uses only the roles that apply to the country', () => {
    const who = actor(['country_superadmin', 'US'], ['admin', 'IN']);
    expect(rankIn(who, 'US')).toBe(4);
    expect(rankIn(who, 'IN')).toBe(3);
    expect(rankIn(who, 'GB')).toBe(0);
    expect(rankIn(actor(['global_superadmin', null]), 'IN')).toBe(5);
  });
});

describe('canManageRole', () => {
  const global = actor(['global_superadmin', null]);
  const india = actor(['country_superadmin', 'IN']);

  it.each<[PlatformRole, string | null, boolean, boolean]>([
    ['global_superadmin', null, true, false],
    ['country_superadmin', 'IN', true, false],
    ['admin', 'IN', true, true],
    ['moderator', 'IN', true, true],
    ['country_developer', 'IN', true, true],
    ['admin', 'US', true, false],
    ['admin', null, true, false],
    ['moderator', null, true, false],
  ])('%s in %s: global %s, country %s', (role, countryCode, byGlobal, byCountry) => {
    expect(canManageRole(global, role, countryCode)).toBe(byGlobal);
    expect(canManageRole(india, role, countryCode)).toBe(byCountry);
  });

  it('refuses all other roles', () => {
    for (const role of ['admin', 'moderator'] as const) {
      expect(canManageRole(actor([role, null]), 'moderator', 'IN')).toBe(false);
    }
    expect(canManageRole(actor(['country_developer', 'IN']), 'moderator', 'IN')).toBe(false);
  });
});
