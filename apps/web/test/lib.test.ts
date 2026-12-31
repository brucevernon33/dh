import type { Me } from '@dh/api/client';
import { describe, expect, test } from 'vitest';
import { canChangeUser, canRevoke, grantableRoles, hasIn } from '@/lib/access';
import { safeNextPath, withNext } from '@/lib/next-path';
import { contentSecurityPolicy } from '@/lib/policy';
import { deviceName, formatLastDay, isProtected, setRequestZone } from '@/lib/text';

describe('safeNextPath', () => {
  test.each(['/security', '/admin/users?query=a&status=active', '/organisations/1#top'])(
    'accepts %s',
    (path) => expect(safeNextPath(path)).toBe(path),
  );

  test.each([
    'https://evil.example',
    '//evil.example',
    '/\\evil.example',
    '/\t/evil.example',
    '/.//evil.example',
    '/x/..//evil.example',
    'javascript:alert(1)',
    'home',
    '',
    '/api/auth/sign-out',
    '/API/v1/me',
    undefined,
    ['/security'],
  ])('refuses %j', (value) => expect(safeNextPath(value)).toBe('/home'));

  test('encodes the path in a link', () => {
    expect(withNext('/sign-in', '/a?b=c')).toBe('/sign-in?next=%2Fa%3Fb%3Dc');
    expect(withNext('/sign-in', '/home')).toBe('/sign-in');
  });
});

describe('contentSecurityPolicy', () => {
  test('production scripts need the nonce', () => {
    const policy = contentSecurityPolicy('abc', { development: false, secure: true });
    const scripts = policy.split('; ').find((part) => part.startsWith('script-src'));
    expect(scripts).toBe("script-src 'self' 'nonce-abc' 'strict-dynamic'");
    expect(policy).toContain("style-src 'self' 'nonce-abc'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain('upgrade-insecure-requests');
  });
});

function person(
  role: 'global_superadmin' | 'country_superadmin' | 'admin',
  country: string | null,
) {
  const permissions = ['users.suspend', 'roles.grant'] as const;
  return {
    user: { id: 'me' },
    roles: [{ id: 'r', role, countryCode: country }],
    permissions: permissions
      .filter((permission) => role !== 'admin' || permission === 'users.suspend')
      .map((permission) => ({ permission, countryCode: country })),
  } as unknown as Me;
}

describe('hidden controls', () => {
  test('a country permission applies only in that country', () => {
    const me = person('country_superadmin', 'IN');
    expect(hasIn(me, 'users.suspend', 'IN')).toBe(true);
    expect(hasIn(me, 'users.suspend', 'US')).toBe(false);
    expect(hasIn(me, 'users.suspend', null)).toBe(false);
  });

  test('a user cannot change themselves or an equal rank', () => {
    const me = person('admin', null);
    const target = { id: 'other', countryCode: 'IN', roles: [] };
    expect(canChangeUser(me, target)).toBe(true);
    expect(canChangeUser(me, { ...target, id: 'me' })).toBe(false);
    expect(
      canChangeUser(me, { ...target, roles: [{ id: 'x', role: 'admin', countryCode: 'IN' }] }),
    ).toBe(false);
  });

  test('only a global superadmin can grant superadmin roles', () => {
    expect(grantableRoles(person('global_superadmin', null))).toContain('global_superadmin');
    const country = person('country_superadmin', 'IN');
    expect(grantableRoles(country)).toEqual(['moderator', 'admin', 'country_developer']);
    expect(grantableRoles(person('admin', null))).toEqual([]);
    const grant = { user: { id: 'x' }, role: 'admin' as const, countryCode: 'IN' };
    expect(canRevoke(country, grant)).toBe(true);
    expect(canRevoke(country, { ...grant, countryCode: 'US' })).toBe(false);
    expect(canRevoke(country, { ...grant, user: { id: 'me' } })).toBe(false);
  });
});

test('a device name is short', () => {
  const agent =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/161.0.0.0 Safari/537.36';
  expect(deviceName(agent)).toBe('Chrome on Windows');
  expect(deviceName(null)).toBe('Unknown device');
  expect(deviceName('curl/8')).toBe('Unknown device');
});

describe('isProtected', () => {
  const consentedAt = '2026-12-01T00:00:00.000Z';
  test('agrees with the rule in the database', () => {
    expect(isProtected({ status: 'sent', consentedAt: null })).toBe(true);
    expect(isProtected({ status: 'successful', consentedAt })).toBe(true);
    expect(isProtected({ status: 'rejected', consentedAt })).toBe(true);
    expect(isProtected({ status: 'rejected', consentedAt: null })).toBe(false);
    expect(isProtected({ status: 'expired', consentedAt })).toBe(false);
    expect(isProtected({ status: 'expired', consentedAt: null })).toBe(false);
  });
});

test('the last day is the same day in each time zone', () => {
  for (const zone of ['Asia/Kolkata', 'America/Los_Angeles', 'UTC']) {
    setRequestZone(zone);
    expect(formatLastDay('2027-01-30T23:59:59.000Z')).toBe('30 Jan 2027');
  }
});
