/**
 * The typed client and the response types of the HTTP API.
 *
 * This file has no imports. Thus, `apps/web` can use it without server code.
 * The API tests make sure that each response agrees with these types.
 */

export const PLATFORM_ROLES = [
  'moderator',
  'admin',
  'global_superadmin',
  'country_superadmin',
  'country_developer',
] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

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
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export type AuthStrength = 'password' | 'mfa' | 'passkey';
export type UserStatus = 'active' | 'suspended' | 'deleted';
export type CountryStatus = 'draft' | 'active' | 'stopped';
export type OrganisationRole =
  'owner' | 'admin' | 'poster' | 'approver' | 'buyer' | 'finance' | 'viewer';
export type VerificationStatus = 'unverified' | 'pending' | 'verified' | 'rejected';
export type OrganisationStatus = 'active' | 'suspended' | 'deleted';

/** All times are ISO 8601 strings in UTC. */
export type IsoDateTime = string;

export type Country = {
  code: string;
  name: string;
  currency: string;
  defaultLocale: string;
  timeZone: string;
};

export type AdminCountry = Country & { status: CountryStatus; createdAt: IsoDateTime };

export type RoleGrant = { id: string; role: PlatformRole; countryCode: string | null };

/** `countryCode: null` means all countries. */
export type PermissionGrant = { permission: Permission; countryCode: string | null };

export type Me = {
  user: {
    id: string;
    name: string;
    email: string;
    emailVerified: boolean;
    phoneNumber: string | null;
    phoneNumberVerified: boolean;
    countryCode: string;
    status: UserStatus;
    twoFactorEnabled: boolean;
    createdAt: IsoDateTime;
  };
  roles: RoleGrant[];
  permissions: PermissionGrant[];
  authStrength: AuthStrength;
  session: {
    id: string;
    createdAt: IsoDateTime;
    expiresAt: IsoDateTime;
    /** After this time, the user must sign in again to add or change a factor. */
    freshUntil: IsoDateTime;
  };
};

export type SessionSummary = {
  id: string;
  current: boolean;
  authStrength: AuthStrength;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: IsoDateTime;
  expiresAt: IsoDateTime;
};

export type Organisation = {
  id: string;
  name: string;
  countryCode: string;
  registrationNumber: string | null;
  taxNumber: string | null;
  verificationStatus: VerificationStatus;
  status: OrganisationStatus;
  /** The role of the signed-in user in this organisation. */
  memberRole: OrganisationRole;
  createdAt: IsoDateTime;
};

/** A section is `null` if the actor does not have the permission for it. */
export type AdminOverview = {
  users: { total: number; active: number; suspended: number } | null;
  organisations: { total: number; verified: number } | null;
  roles: { active: number } | null;
  countries: { total: number; active: number } | null;
};

export type AdminUser = {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  phoneNumberVerified: boolean;
  countryCode: string;
  status: UserStatus;
  twoFactorEnabled: boolean;
  /** Only the roles that the actor can read. */
  roles: RoleGrant[];
  createdAt: IsoDateTime;
};

export type AdminRole = {
  id: string;
  /** Name and email are `null` if the user is outside the scope of the actor. */
  user: { id: string; name: string | null; email: string | null };
  role: PlatformRole;
  countryCode: string | null;
  grantedBy: string | null;
  createdAt: IsoDateTime;
};

export const AUDIT_ACTIONS = [
  'user.signed_up',
  'user.signed_in_strong',
  'user.suspended',
  'user.restored',
  'role.granted',
  'role.revoked',
  'country.updated',
  'organisation.created',
  'admin.bootstrapped',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export type AuditEvent = {
  id: string;
  occurredAt: IsoDateTime;
  actorType: 'user' | 'system';
  actorUserId: string | null;
  /** `null` if the user is outside the scope of the actor. */
  actorName: string | null;
  action: AuditAction;
  targetType: string;
  targetId: string;
  countryCode: string | null;
  requestId: string | null;
  metadata: Record<string, string | number | boolean | null>;
};

export type ApiErrorCode =
  | 'VALIDATION_FAILED'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'STRONG_FACTOR_REQUIRED'
  | 'UNTRUSTED_ORIGIN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'LAST_SUPERADMIN'
  | 'PAYLOAD_TOO_LARGE'
  | 'INTERNAL_ERROR'
  | 'NETWORK_ERROR';

export type ApiSuccess<T> = { data: T; nextCursor?: string };
export type ApiFailure = {
  error: { code: ApiErrorCode; message: string; requestId: string };
};

export type PageQuery = { cursor?: string | undefined; limit?: number | undefined };
export type ListUsersQuery = PageQuery & {
  query?: string | undefined;
  country?: string | undefined;
  status?: UserStatus | undefined;
};
export type ListAuditQuery = PageQuery & {
  action?: AuditAction | undefined;
  actor?: string | undefined;
};
export type CreateOrganisationInput = {
  name: string;
  countryCode: string;
  registrationNumber?: string | undefined;
  taxNumber?: string | undefined;
};
export type GrantRoleInput = {
  userId: string;
  role: PlatformRole;
  countryCode: string | null;
  reason: string;
};

export class ApiError extends Error {
  override readonly name = 'ApiError';
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly requestId: string | null;

  constructor(status: number, code: ApiErrorCode, message: string, requestId: string | null) {
    super(message);
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

export type ApiClientOptions = {
  /** Use '' in the browser. On the server, use the address of the API. */
  baseUrl?: string;
  /** On the server, use this to forward the `cookie` header. */
  headers?: Record<string, string> | (() => Promise<Record<string, string>>);
  fetch?: typeof globalThis.fetch;
};

type RequestOptions = {
  query?: Record<string, string | number | undefined>;
  body?: unknown;
  signal?: AbortSignal | undefined;
};

export function createApiClient(options: ApiClientOptions = {}) {
  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);

  async function request<T>(
    method: string,
    path: string,
    { query, body, signal }: RequestOptions = {},
  ): Promise<ApiSuccess<T>> {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined && value !== '') params.set(key, String(value));
    }
    const search = params.size > 0 ? `?${params}` : '';
    const extra =
      typeof options.headers === 'function' ? await options.headers() : (options.headers ?? {});
    const headers: Record<string, string> = { accept: 'application/json', ...extra };
    const init: RequestInit = { method, headers, credentials: 'include', cache: 'no-store' };
    if (body !== undefined) {
      headers['content-type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    if (signal) init.signal = signal;

    let response: Response;
    try {
      response = await doFetch(`${options.baseUrl ?? ''}/api/v1${path}${search}`, init);
    } catch (cause) {
      if (signal?.aborted) throw cause;
      throw new ApiError(0, 'NETWORK_ERROR', 'The server did not respond.', null);
    }
    const payload = (await response.json().catch(() => null)) as ApiSuccess<T> | ApiFailure | null;
    if (response.ok && payload && 'data' in payload) return payload;
    if (payload && 'error' in payload) {
      const { code, message, requestId } = payload.error;
      throw new ApiError(response.status, code, message, requestId);
    }
    throw new ApiError(
      response.status,
      'INTERNAL_ERROR',
      'The server sent an incorrect response.',
      response.headers.get('x-request-id'),
    );
  }

  const id = encodeURIComponent;

  return {
    countries: () => request<Country[]>('GET', '/countries'),
    me: () => request<Me>('GET', '/me'),
    sessions: {
      list: () => request<SessionSummary[]>('GET', '/me/sessions'),
      revoke: (sessionId: string) =>
        request<{ id: string }>('DELETE', `/me/sessions/${id(sessionId)}`),
    },
    organisations: {
      list: (query: PageQuery = {}) => request<Organisation[]>('GET', '/organisations', { query }),
      get: (organisationId: string) =>
        request<Organisation>('GET', `/organisations/${id(organisationId)}`),
      create: (body: CreateOrganisationInput) =>
        request<Organisation>('POST', '/organisations', { body }),
    },
    admin: {
      overview: () => request<AdminOverview>('GET', '/admin/overview'),
      users: {
        list: (query: ListUsersQuery = {}, signal?: AbortSignal) =>
          request<AdminUser[]>('GET', '/admin/users', { query, signal }),
        suspend: (userId: string, reason: string) =>
          request<AdminUser>('POST', `/admin/users/${id(userId)}/suspend`, { body: { reason } }),
        restore: (userId: string, reason: string) =>
          request<AdminUser>('POST', `/admin/users/${id(userId)}/restore`, { body: { reason } }),
      },
      roles: {
        list: (query: PageQuery = {}) => request<AdminRole[]>('GET', '/admin/roles', { query }),
        grant: (body: GrantRoleInput) => request<AdminRole>('POST', '/admin/roles', { body }),
        revoke: (roleId: string, reason: string) =>
          request<{ id: string }>('DELETE', `/admin/roles/${id(roleId)}`, { body: { reason } }),
      },
      audit: {
        list: (query: ListAuditQuery = {}) =>
          request<AuditEvent[]>('GET', '/admin/audit', { query }),
      },
      countries: {
        list: () => request<AdminCountry[]>('GET', '/admin/countries'),
        update: (code: string, body: { status: CountryStatus; reason: string }) =>
          request<AdminCountry>('PATCH', `/admin/countries/${id(code)}`, { body }),
      },
    },
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
