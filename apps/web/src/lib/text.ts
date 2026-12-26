import type {
  AuditAction,
  AuthStrength,
  CountryStatus,
  OrganisationRole,
  PlatformRole,
  UserStatus,
  VerificationStatus,
} from '@dh/api/client';

export const roleNames: Record<PlatformRole, string> = {
  global_superadmin: 'Global superadmin',
  country_superadmin: 'Country superadmin',
  admin: 'Admin',
  moderator: 'Moderator',
  country_developer: 'Country developer',
};

export const roleDescriptions: Record<PlatformRole, string> = {
  global_superadmin: 'Controls all countries, users and roles.',
  country_superadmin: 'Controls users, roles and settings in one country.',
  admin: 'Reads users and organisations, suspends users and reads the audit log.',
  moderator: 'Reads users and organisations.',
  country_developer: 'Reads the settings of one country. Sees no personal data.',
};

export const userStatusNames: Record<UserStatus, string> = {
  active: 'Active',
  suspended: 'Suspended',
  deleted: 'Deleted',
};

export const countryStatusNames: Record<CountryStatus, string> = {
  draft: 'Draft',
  active: 'Active',
  stopped: 'Stopped',
};

export const verificationNames: Record<VerificationStatus, string> = {
  unverified: 'Not verified',
  pending: 'Check in progress',
  verified: 'Verified',
  rejected: 'Check failed',
};

export const memberRoleNames: Record<OrganisationRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  poster: 'Poster',
  approver: 'Approver',
  buyer: 'Buyer',
  finance: 'Finance',
  viewer: 'Viewer',
};

export const strengthNames: Record<AuthStrength, string> = {
  password: 'Password only',
  mfa: 'Password and code',
  passkey: 'Passkey',
};

export const auditNames: Record<AuditAction, string> = {
  'user.signed_up': 'Created an account',
  'user.signed_in_strong': 'Signed in with a strong factor',
  'user.suspended': 'Suspended a user',
  'user.restored': 'Restored a user',
  'role.granted': 'Granted a role',
  'role.revoked': 'Revoked a role',
  'country.updated': 'Changed a country',
  'organisation.created': 'Created an organisation',
  'admin.bootstrapped': 'Set up the first superadmin',
  'need.submitted': 'Sent a need for approval',
  'need.published': 'Published a need',
  'need.returned': 'Returned a need to its author',
  'need.closed': 'Closed a need',
  'referral.sent': 'Sent a referral',
  'referral.consented': 'Gave consent to a referral',
  'referral.consent_removed': 'Removed consent from a referral',
  'referral.accepted': 'Accepted a referral',
  'referral.started': 'Started the work of a referral',
  'referral.succeeded': 'Confirmed the result of a referral',
  'referral.rejected': 'Rejected a referral',
  'referral.expired': 'Closed an old referral',
  'dispute.opened': 'Opened a dispute',
  'dispute.resolved': 'Decided a dispute',
};

export const statusTone = {
  active: 'ok',
  verified: 'ok',
  pending: 'warn',
  draft: 'warn',
  unverified: 'neutral',
  suspended: 'danger',
  stopped: 'danger',
  rejected: 'danger',
  deleted: 'neutral',
} as const;

const dateFormat = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' });
const timeFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'UTC',
});

export const formatDate = (iso: string) => dateFormat.format(new Date(iso));
/** The time is in UTC. Show "UTC" near it. */
export const formatTime = (iso: string) => timeFormat.format(new Date(iso));

/** Changes a user agent into a short name, for example "Chrome on Windows". */
export function deviceName(userAgent: string | null): string {
  if (!userAgent) return 'Unknown device';
  const browser = [
    ['Edg/', 'Edge'],
    ['OPR/', 'Opera'],
    ['Firefox/', 'Firefox'],
    ['Chrome/', 'Chrome'],
    ['Safari/', 'Safari'],
  ].find(([mark]) => userAgent.includes(mark as string))?.[1];
  const system = [
    ['iPhone', 'iPhone'],
    ['iPad', 'iPad'],
    ['Android', 'Android'],
    ['Windows', 'Windows'],
    ['Mac OS X', 'Mac'],
    ['Linux', 'Linux'],
  ].find(([mark]) => userAgent.includes(mark as string))?.[1];
  if (!browser && !system) return 'Unknown device';
  return [browser ?? 'Browser', system].filter(Boolean).join(' on ');
}
