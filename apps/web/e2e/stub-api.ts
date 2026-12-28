/**
 * A small imitation of the API for work on the screens when the real API does not operate.
 * The Playwright tests do NOT use it. Run: STUB_PORT=4100 tsx e2e/stub-api.ts
 * The cookie "stub" selects the person: user, member, weak, admin or moderator.
 */
import { createServer } from 'node:http';
import type { AdminUser, AuditEvent, Me, Organisation, PermissionGrant } from '@dh/api/client';
import { PERMISSIONS } from '@dh/api/client';

const uuid = (n: number) => `01990000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const at = (day: number, hour = 9) => new Date(Date.UTC(2026, 11, day, hour, 14)).toISOString();
const countries = [
  { code: 'IN', name: 'India', currency: 'INR', defaultLocale: 'en-IN', timeZone: 'Asia/Kolkata' },
  {
    code: 'US',
    name: 'United States',
    currency: 'USD',
    defaultLocale: 'en-US',
    timeZone: 'America/New_York',
  },
];
const people = [
  'Asha Rao',
  'Marco Bianchi',
  'Lena Vogt',
  'Thandiwe Mokoena-Featherstonehaugh',
  'Oscar Lindqvist',
  'Priya Nair',
  'Jon Reyes',
  'Mei Tan',
];
const users: AdminUser[] = people.map((name, index) => ({
  id: uuid(index + 1),
  name,
  email: `${name.toLowerCase().replace(/[^a-z]+/g, '.')}@example.com`,
  emailVerified: index !== 4,
  phoneNumberVerified: index % 2 === 0,
  countryCode: index % 3 === 1 ? 'US' : 'IN',
  status: index === 2 ? 'suspended' : 'active',
  twoFactorEnabled: index < 2,
  roles:
    index === 0
      ? [{ id: uuid(101), role: 'global_superadmin', countryCode: null }]
      : index === 1
        ? [{ id: uuid(102), role: 'moderator', countryCode: 'US' }]
        : [],
  createdAt: at(1 + index),
}));
const event = (
  n: number,
  action: AuditEvent['action'],
  metadata: AuditEvent['metadata'],
): AuditEvent => ({
  id: uuid(200 + n),
  occurredAt: at(24 - n, 8 + n),
  actorType: action === 'admin.bootstrapped' ? 'system' : 'user',
  actorUserId: action === 'admin.bootstrapped' ? null : uuid(1 + (n % 2)),
  actorName: action === 'admin.bootstrapped' ? null : (people[n % 2] as string),
  action,
  targetType: action.startsWith('country') ? 'country' : 'user',
  targetId: action.startsWith('country') ? 'IN' : uuid(3),
  countryCode: n % 2 ? 'US' : 'IN',
  requestId: uuid(300 + n),
  metadata,
});
const audit = [
  event(0, 'role.granted', { role: 'moderator', reason: 'New team member for the USA desk' }),
  event(1, 'user.suspended', { reason: 'Repeated spam after two warnings' }),
  event(2, 'country.updated', { from: 'draft', to: 'active', reason: 'Contract is signed' }),
  event(3, 'user.signed_in_strong', { authStrength: 'passkey' }),
  event(4, 'user.signed_up', {}),
  event(5, 'admin.bootstrapped', {}),
];
const organisation: Organisation = {
  id: uuid(401),
  name: 'Rao Trading Private Limited',
  countryCode: 'IN',
  registrationNumber: 'U12345MH2020',
  taxNumber: '29ABCDE1234F1Z5',
  verificationStatus: 'unverified',
  status: 'active',
  memberRole: 'owner',
  createdAt: at(20),
};

function me(persona: string): Me {
  const admin = persona === 'admin' || persona === 'weak';
  const granted = admin ? PERMISSIONS : persona === 'moderator' ? PERMISSIONS.slice(0, 2) : [];
  const role = admin ? 'global_superadmin' : 'moderator';
  return {
    user: {
      id: uuid(1),
      name: 'Asha Rao',
      email: 'asha.rao@example.com',
      emailVerified: true,
      phoneNumber: persona === 'member' ? '+919876543210' : null,
      phoneNumberVerified: persona === 'member',
      countryCode: 'IN',
      status: 'active',
      twoFactorEnabled: ['member', 'admin'].includes(persona),
      createdAt: at(1),
    },
    roles: granted.length > 0 ? [{ id: uuid(101), role, countryCode: null }] : [],
    permissions: granted.map((permission): PermissionGrant => ({ permission, countryCode: null })),
    authStrength: persona === 'weak' || persona === 'user' ? 'password' : 'mfa',
    session: {
      id: uuid(501),
      createdAt: at(24),
      expiresAt: at(31),
      freshUntil: new Date(Date.now() + 9e5).toISOString(),
    },
  };
}

createServer((request, response) => {
  const url = new URL(request.url ?? '/', 'http://stub');
  const persona = /stub=(\w+)/.exec(request.headers.cookie ?? '')?.[1];
  const send = (status: number, body: unknown) => {
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(body));
  };
  const ok = (data: unknown, nextCursor?: string) => send(200, { data, nextCursor });
  const path = url.pathname.replace('/api/v1', '');
  request.resume();
  if (path === '/countries') return ok(countries);
  if (path === '/api/auth/two-factor/enable') {
    return send(200, {
      method: 'totp',
      totpURI:
        'otpauth://totp/Example:asha.rao%40example.com?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=Example',
      backupCodes: Array.from({ length: 10 }, (_, n) => `a${n}Kd-9Xp${n}q`),
    });
  }
  if (path === '/api/auth/two-factor/verify-totp') return send(200, { status: true });
  if (path === '/api/auth/phone-number/send-otp') return send(200, { message: 'sent' });
  if (path === '/api/auth/sign-in/email')
    return send(401, { code: 'INVALID_EMAIL_OR_PASSWORD', message: '' });
  if (path.startsWith('/api/auth/passkey')) {
    return send(
      200,
      persona === 'member' ? [{ id: 'p1', name: 'Chrome on Mac', createdAt: at(21) }] : [],
    );
  }
  if (path.startsWith('/api/auth')) return send(200, { status: true });
  if (!persona)
    return send(401, { error: { code: 'UNAUTHENTICATED', message: 'Sign in.', requestId: 'r' } });
  if (path === '/me') return ok(me(persona));
  if (path === '/me/sessions') {
    const base = {
      authStrength: me(persona).authStrength,
      ipAddress: '203.0.113.7',
      expiresAt: at(31),
    };
    return ok([
      {
        ...base,
        id: uuid(501),
        current: true,
        createdAt: at(24),
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) Chrome/161.0 Safari/537',
      },
      {
        ...base,
        id: uuid(502),
        current: false,
        createdAt: at(22),
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 20) Safari/605',
      },
    ]);
  }
  if (path === '/organisations')
    return ok(
      persona === 'member'
        ? [
            organisation,
            {
              ...organisation,
              id: uuid(402),
              name: 'Vogt Logistik',
              countryCode: 'US',
              verificationStatus: 'verified',
              memberRole: 'finance',
            },
          ]
        : [],
    );
  if (path.startsWith('/organisations/')) return ok(organisation);
  if (path === '/admin/overview') {
    return ok({
      users: { total: 1284, active: 1279, suspended: 5 },
      organisations: { total: 96, verified: 41 },
      roles: persona === 'admin' ? { active: 7 } : null,
      countries: persona === 'admin' ? { total: 2, active: 2 } : null,
    });
  }
  if (path === '/admin/users') {
    const query = (url.searchParams.get('query') ?? '').toLowerCase();
    const found = users.filter(
      (user) => user.name.toLowerCase().includes(query) || user.email.toLowerCase() === query,
    );
    return ok(found, query ? undefined : 'next');
  }
  if (path === '/admin/roles') {
    return ok(
      users.flatMap((user) =>
        user.roles.map((grant) => ({
          id: grant.id,
          user: { id: user.id, name: user.name, email: user.email },
          role: grant.role,
          countryCode: grant.countryCode,
          grantedBy: uuid(1),
          createdAt: at(12),
        })),
      ),
    );
  }
  if (path === '/admin/countries')
    return ok(
      countries.map((country, index) => ({
        ...country,
        status: index ? 'draft' : 'active',
        createdAt: at(1),
      })),
    );
  if (path === '/admin/audit') return ok(audit);
  return send(404, { error: { code: 'NOT_FOUND', message: 'Not found.', requestId: 'r' } });
}).listen(Number(process.env.STUB_PORT ?? 4100));
