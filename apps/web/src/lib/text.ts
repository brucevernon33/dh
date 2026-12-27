import type {
  AdminSignUp,
  AuditAction,
  AuthStrength,
  CountryStatus,
  ErasureReason,
  ItemType,
  Need,
  NeedStatus,
  NeedType,
  OrganisationRole,
  PartnerMode,
  PartnerScope,
  PartnerStatus,
  PaymentKind,
  PaymentStatus,
  Payout,
  PlatformRole,
  ReferralParty,
  ReferralStatus,
  RemovalKind,
  ReportReason,
  Reward,
  RewardType,
  Score,
  SignUpStatus,
  UserStatus,
  VerificationStatus,
} from '@dh/api/client';
import { PARTNER_SCOPES } from '@dh/api/client';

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
  admin: 'Suspends users, decides appeals and sign-ups, and reads the audit log.',
  moderator: 'Reads users and organisations. Hides needs and reviews.',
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
  'review.created': 'Wrote a review',
  'review.appealed': 'Appealed against a review',
  'payment.refunded': 'Refunded a payment',
  'payment.reversed': 'Recorded a payment reversal',
  'payout.requested': 'Asked for a payout',
  'payout.held': 'Put a payout on hold',
  'payout.released': 'Released a payout',
  'reward.held': 'Put a reward on hold',
  'reward.released': 'Released a reward',
  'price.proposed': 'Proposed a price',
  'price.approved': 'Approved a price',
  'price.cancelled': 'Cancelled a price',
  'assistant.updated': 'Changed the assistant',
  'item.hidden': 'Hid an item',
  'item.deleted': 'Deleted an item',
  'item.restored': 'Restored an item',
  'report.dismissed': 'Dismissed a report',
  'removal.appealed': 'Appealed against a removal',
  'appeal.resolved': 'Decided an appeal',
  'review.appeal_resolved': 'Decided an appeal against a review',
  'erasure.requested': 'Asked for an erasure',
  'erasure.approved': 'Approved an erasure',
  'item.erased': 'Erased an item',
  'privacy.exported': 'Downloaded their data',
  'privacy.requested': 'Made a privacy request',
  'privacy.resolved': 'Decided a privacy request',
  'sign_up.approved': 'Approved a sign-up',
  'sign_up.refused': 'Refused a sign-up',
  'network.exception_added': 'Added a network exception',
  'network.exception_removed': 'Removed a network exception',
  'partner.requested': 'Asked for partner access',
  'partner.approved': 'Approved a partner',
  'partner.stopped': 'Stopped a partner',
  'partner.client_requested': 'Added a partner application',
  'partner.client_approved': 'Approved a partner application',
  'partner.client_stopped': 'Stopped a partner application',
  'partner.share_proposed': 'Proposed a partner share',
  'partner.share_approved': 'Approved a partner share',
  'partner.share_cancelled': 'Cancelled a partner share',
  'partner.webhook_added': 'Added a webhook',
  'partner.webhook_stopped': 'Stopped a webhook',
  'partner.test_user_added': 'Added a test user',
};

export const paymentKindNames: Record<PaymentKind, string> = {
  plan: 'Yearly plan',
  reward: 'Reward',
};

export const paymentStatusNames: Record<PaymentStatus, string> = {
  pending: 'Open',
  paid: 'Paid',
  failed: 'Failed',
  expired: 'Expired',
  refunded: 'Refunded',
  reversed: 'Reversed',
};

export const rewardStatusNames: Record<Reward['status'], string> = {
  held: 'Pending',
  available: 'Available',
  paid: 'In a payout',
  refunded: 'Not earned',
};

export const priceStatusNames = {
  proposed: 'Waits for approval',
  approved: 'Approved',
  cancelled: 'Cancelled',
} as const;

export const payoutState = ({ status, onHold }: Pick<Payout, 'status' | 'onHold'>) =>
  status === 'sent'
    ? ({ name: 'Sent', tone: 'ok' } as const)
    : status === 'failed'
      ? ({ name: 'Failed', tone: 'danger' } as const)
      : onHold
        ? ({ name: 'In examination', tone: 'warn' } as const)
        : ({ name: 'On its way', tone: 'neutral' } as const);

export const needTypeNames: Record<NeedType, string> = {
  service: 'Service',
  lead: 'Lead',
  job: 'Job',
  referral: 'Referral',
  other: 'Other',
};

export const rewardTypeNames: Record<RewardType, string> = {
  success: 'After success',
  accepted: 'For each accepted referral',
  both: 'For each accepted referral, and after success',
};

export const needStatusNames: Record<NeedStatus, string> = {
  draft: 'Draft',
  pending_approval: 'Waiting for approval',
  published: 'Published',
  closed: 'Closed',
};

export const referralStatusNames: Record<ReferralStatus, string> = {
  sent: 'Waiting for consent',
  consented: 'Waiting for the requester',
  accepted: 'Accepted',
  in_progress: 'In progress',
  successful: 'Successful',
  rejected: 'Closed',
  expired: 'Expired',
};

export const partyNames: Record<ReferralParty, string> = {
  requester: 'The requester',
  referrer: 'The referrer',
  candidate: 'The referred person',
  administrator: 'An administrator',
  system: 'The system',
};

const regionNames = new Intl.DisplayNames('en', { type: 'region' });
export const countryName = (code: string) => regionNames.of(code) ?? code;

export const scoreText = ({ score }: Pick<Score, 'score'>) =>
  score === null ? 'New' : `Success score ${score} of 100`;
export const starsText = ({ stars, reviews }: Pick<Score, 'stars' | 'reviews'>) =>
  stars === null
    ? 'No reviews'
    : `${stars} of 5 stars, ${reviews} ${reviews === 1 ? 'review' : 'reviews'}`;

export const placeText = (
  need: Pick<Need, 'locality' | 'city' | 'state' | 'countryCode' | 'remote'>,
) =>
  [
    need.locality,
    need.city,
    need.state === need.city ? null : need.state,
    countryName(need.countryCode),
    need.remote ? 'remote is possible' : null,
  ]
    .filter(Boolean)
    .join(', ');

export const itemTypeNames: Record<ItemType, string> = {
  need: 'Need',
  review: 'Review',
  user: 'Person',
  organisation: 'Organisation',
};
export const reportReasonNames: Record<ReportReason, string> = {
  spam: 'Spam or advertising',
  false_information: 'False information',
  illegal: 'Illegal content',
  hateful: 'Hateful or abusive',
  no_consent: 'Personal data without consent',
  fraud: 'Fraud',
  other: 'Other',
};
export const removalKindNames: Record<RemovalKind, string> = {
  hidden: 'Hidden',
  deleted: 'Deleted',
};
export const erasureReasonNames: Record<ErasureReason, string> = {
  time: '30 days after the deletion',
  privacy: 'Privacy request',
  illegal: 'Illegal content',
};
export const privacyKindNames = {
  correct: 'Correct my data',
  delete: 'Delete my account',
} as const;
export const signUpStatusNames: Record<SignUpStatus, string> = {
  waiting: 'Waits for a check',
  approved: 'Approved',
  refused: 'Refused',
};
export const networkNames: Record<AdminSignUp['network'], string> = {
  clear: 'No problem found',
  blocked: 'VPN, proxy or Tor',
  unknown: 'The check did not answer',
};
/** The result of a request, a report or an appeal. */
export const decisionState = ({
  status,
  isAccepted,
}: {
  status: 'open' | 'resolved';
  isAccepted: boolean | null;
}) =>
  status === 'open'
    ? ({ name: 'Open', tone: 'warn' } as const)
    : isAccepted
      ? ({ name: 'Accepted', tone: 'ok' } as const)
      : ({ name: 'Not accepted', tone: 'neutral' } as const);

export const partnerStatusNames: Record<PartnerStatus, string> = {
  waiting: 'Waits for approval',
  active: 'Active',
  stopped: 'Stopped',
};
export const partnerModeNames: Record<PartnerMode, string> = {
  live: 'Live',
  test: 'Test',
};
export const deliveryState = {
  pending: { name: 'Tries again', tone: 'warn' },
  sent: { name: 'Delivered', tone: 'ok' },
  failed: { name: 'Failed', tone: 'danger' },
} as const;
/** Tells a person what an application can do for them. */
export const scopeNames: Record<PartnerScope, string> = {
  'needs:read': 'Search and read needs',
  'needs:write': 'Post needs with your name',
  'referrals:read': 'See the status of the referrals that it sends, and of referrals to your needs',
  'referrals:write': 'Refer people, answer referrals, confirm results and open disputes',
  'earnings:read': 'See your rewards from this application',
};
export const scopeText = (scopes: string[]) =>
  PARTNER_SCOPES.filter((scope) => scopes.includes(scope)).map((scope) => scopeNames[scope]);

export const statusTone = {
  waiting: 'warn',
  refused: 'danger',
  active: 'ok',
  verified: 'ok',
  pending: 'warn',
  draft: 'warn',
  unverified: 'neutral',
  suspended: 'danger',
  stopped: 'danger',
  rejected: 'danger',
  deleted: 'neutral',
  pending_approval: 'warn',
  published: 'ok',
  closed: 'neutral',
  sent: 'warn',
  consented: 'warn',
  accepted: 'ok',
  in_progress: 'ok',
  successful: 'ok',
  expired: 'neutral',
  open: 'warn',
  resolved: 'neutral',
  paid: 'ok',
  failed: 'danger',
  refunded: 'neutral',
  reversed: 'danger',
  held: 'warn',
  available: 'ok',
  proposed: 'warn',
  approved: 'ok',
  cancelled: 'neutral',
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
