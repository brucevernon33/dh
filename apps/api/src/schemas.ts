import { z } from '@hono/zod-openapi';
import {
  type AdminCountry,
  type AdminOverview,
  type AdminRole,
  type AdminUser,
  AUDIT_ACTIONS,
  type AuditEvent,
  type Country,
  type Me,
  type Organisation,
  PERMISSIONS,
  PLATFORM_ROLES,
  type SessionSummary,
} from './client/index.ts';

/*
 * The schemas of the requests and responses. `satisfies` compares each response schema with the
 * type in `client/index.ts`, thus the client and the OpenAPI document cannot be different.
 */

const id = z.uuid();
const time = z.iso.datetime();
const countryCode = z.string().regex(/^[A-Z]{2}$/);
const authStrength = z.enum(['password', 'mfa', 'passkey']);
const userStatus = z.enum(['active', 'suspended', 'deleted']);
const countryStatus = z.enum(['draft', 'active', 'stopped']);
const platformRole = z.enum(PLATFORM_ROLES);
const roleGrant = z.object({ id, role: platformRole, countryCode: countryCode.nullable() });
const count = z.int().min(0);

export const country = z
  .object({
    code: countryCode,
    name: z.string(),
    currency: z.string(),
    defaultLocale: z.string(),
    timeZone: z.string(),
  })
  .openapi('Country') satisfies z.ZodType<Country>;

export const adminCountry = country
  .extend({ status: countryStatus, createdAt: time })
  .openapi('AdminCountry') satisfies z.ZodType<AdminCountry>;

export const me = z
  .object({
    user: z.object({
      id,
      name: z.string(),
      email: z.string(),
      emailVerified: z.boolean(),
      phoneNumber: z.string().nullable(),
      phoneNumberVerified: z.boolean(),
      countryCode,
      status: userStatus,
      twoFactorEnabled: z.boolean(),
      createdAt: time,
    }),
    roles: z.array(roleGrant),
    permissions: z.array(
      z.object({ permission: z.enum(PERMISSIONS), countryCode: countryCode.nullable() }),
    ),
    authStrength,
    session: z.object({ id, createdAt: time, expiresAt: time, freshUntil: time }),
  })
  .openapi('Me') satisfies z.ZodType<Me>;

export const session = z
  .object({
    id,
    current: z.boolean(),
    authStrength,
    ipAddress: z.string().nullable(),
    userAgent: z.string().nullable(),
    createdAt: time,
    expiresAt: time,
  })
  .openapi('Session') satisfies z.ZodType<SessionSummary>;

export const organisation = z
  .object({
    id,
    name: z.string(),
    countryCode,
    registrationNumber: z.string().nullable(),
    taxNumber: z.string().nullable(),
    verificationStatus: z.enum(['unverified', 'pending', 'verified', 'rejected']),
    status: z.enum(['active', 'suspended', 'deleted']),
    memberRole: z.enum(['owner', 'admin', 'poster', 'approver', 'buyer', 'finance', 'viewer']),
    createdAt: time,
  })
  .openapi('Organisation') satisfies z.ZodType<Organisation>;

export const overview = z
  .object({
    users: z.object({ total: count, active: count, suspended: count }).nullable(),
    organisations: z.object({ total: count, verified: count }).nullable(),
    roles: z.object({ active: count }).nullable(),
    countries: z.object({ total: count, active: count }).nullable(),
  })
  .openapi('AdminOverview') satisfies z.ZodType<AdminOverview>;

export const adminUser = z
  .object({
    id,
    name: z.string(),
    email: z.string(),
    emailVerified: z.boolean(),
    phoneNumberVerified: z.boolean(),
    countryCode,
    status: userStatus,
    twoFactorEnabled: z.boolean(),
    roles: z.array(roleGrant),
    createdAt: time,
  })
  .openapi('AdminUser') satisfies z.ZodType<AdminUser>;

export const adminRole = z
  .object({
    id,
    user: z.object({ id, name: z.string().nullable(), email: z.string().nullable() }),
    role: platformRole,
    countryCode: countryCode.nullable(),
    grantedBy: id.nullable(),
    createdAt: time,
  })
  .openapi('AdminRole') satisfies z.ZodType<AdminRole>;

export const auditEvent = z
  .object({
    id,
    occurredAt: time,
    actorType: z.enum(['user', 'system']),
    actorUserId: id.nullable(),
    actorName: z.string().nullable(),
    action: z.enum(AUDIT_ACTIONS),
    targetType: z.string(),
    targetId: z.string(),
    countryCode: countryCode.nullable(),
    requestId: z.string().nullable(),
    metadata: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
  })
  .openapi('AuditEvent') satisfies z.ZodType<AuditEvent>;

export const idOnly = z.object({ id });
export const health = z.object({ status: z.enum(['ok', 'unavailable']) });
export const failure = z
  .object({ error: z.object({ code: z.string(), message: z.string(), requestId: z.string() }) })
  .openapi('Error');

// Requests. A strict object refuses an unknown key.

const page = {
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
};
export const pageQuery = z.strictObject(page);
export const usersQuery = z.strictObject({
  ...page,
  query: z.string().max(254).optional(),
  country: countryCode.optional(),
  status: userStatus.optional(),
});
export const auditQuery = z.strictObject({
  ...page,
  action: z.enum(AUDIT_ACTIONS).optional(),
  actor: z.string().max(36).optional(),
});

// The core gives 404 for an id that has an incorrect format.
export const idParam = z.object({ id: z.string() });
export const codeParam = z.object({ code: z.string() });

const optionalNumber = z.string().trim().min(1).max(50).optional();
export const newOrganisation = z.strictObject({
  name: z.string().trim().min(1).max(200),
  countryCode,
  registrationNumber: optionalNumber,
  taxNumber: optionalNumber,
});
const reason = z.string().max(1000);
export const reasonBody = z.strictObject({ reason });
export const newRole = z.strictObject({
  userId: z.string(),
  role: platformRole,
  countryCode: countryCode.nullable(),
  reason,
});
export const countryChange = z.strictObject({ status: countryStatus, reason });
