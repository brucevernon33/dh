import type {
  AdminSignUp,
  AgentCheck,
  AgentCheckKind,
  AgentOrderStatus,
  AgentRule,
  AgentScore,
  AgentTestStatus,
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
  Referral,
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
import { cache } from 'react';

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
  admin:
    'Suspends users, decides appeals, sign-ups and organisation checks, and reads the audit log.',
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
  'user.warned': 'Warned a user',
  'user.country_checked': 'Examined the country of a user',
  'user.credits_changed': 'Changed the credits of a user',
  'user.restored': 'Restored a user',
  'role.granted': 'Granted a role',
  'role.revoked': 'Revoked a role',
  'country.updated': 'Changed a country',
  'organisation.created': 'Created an organisation',
  'organisation.member_invited': 'Invited a member',
  'organisation.invitation_cancelled': 'Cancelled an invitation',
  'organisation.member_joined': 'Joined an organisation',
  'organisation.role_changed': 'Changed the role of a member',
  'organisation.member_removed': 'Removed a member',
  'organisation.budget_changed': 'Changed the budget of a buyer',
  'organisation.logo_changed': 'Changed the logo of an organisation',
  'organisation.check_requested': 'Asked for a check of an organisation',
  'organisation.verified': 'Verified an organisation',
  'organisation.rejected': 'Refused the check of an organisation',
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
  'payment.recorded': 'Recorded a payment of a partner',
  'country.share_changed': 'Changed the income share of two countries',
  'payment.refunded': 'Refunded a payment',
  'payment.reversed': 'Recorded a payment reversal',
  'plan.renewal_accepted': 'Permitted automatic renewal',
  'plan.renewal_stopped': 'Stopped automatic renewal',
  'payout.account_opened': 'Opened a payout account',
  'payout.requested': 'Asked for a payout',
  'payout.held': 'Put a payout on hold',
  'payout.released': 'Released a payout',
  'reward.held': 'Put a reward on hold',
  'reward.released': 'Released a reward',
  'country.settings_changed': 'Changed the price settings of a country',
  'price.levels_changed': 'Changed the price levels',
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
  'promotion.bid': 'Made or changed a bid',
  'promotion.bid_cancelled': 'Cancelled a bid',
  'promotion.bought': 'Selected a sponsored position',
  'promotion.removed': 'Removed a promotion',
  'promotion.city_changed': 'Changed the promotions of a city',
  'agent.created': 'Added an agent',
  'agent.stopped': 'Stopped an agent',
  'agent.key_added': 'Added a key of an agent',
  'agent.key_revoked': 'Removed a key of an agent',
  'agent.test_requested': 'Asked for a test of an agent',
  'agent.offer_added': 'Added an offer of an agent',
  'agent.offer_stopped': 'Stopped an offer of an agent',
  'agent.rule_added': 'Set the limits of an agent',
  'agent.rule_ended': 'Stopped the spending of an agent',
  'agent.order_approved': 'Approved an order of an agent',
  'agent.order_refused': 'Refused an order of an agent',
  'agent.order_held': 'Put a sale of an agent on hold',
  'agent.order_released': 'Released a sale of an agent',
};

export const paymentKindNames: Record<PaymentKind, string> = {
  plan: 'Yearly plan',
  reward: 'Reward',
  promotion: 'Promotion',
  agent_budget: 'Limits of an agent',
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

/** Obeys the same rule as `app.candidate_is_protected` in the database. */
export const isProtected = ({ status, consentedAt }: Pick<Referral, 'status' | 'consentedAt'>) =>
  status !== 'expired' && !(status === 'rejected' && consentedAt === null);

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
  opportunity: 'Opportunity',
  agent: 'Agent',
};
export const opportunityStatusNames = {
  waiting: 'Waiting for consent',
  public: 'Public',
  stopped: 'Stopped',
} as const;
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

/**
 * The time zone of the signed-in user (rule 6.7). `cache` keeps one value for each request on the
 * server. Client components do not have this value: give them the zone as a property.
 */
const requestZone = cache(() => ({ value: 'UTC' }));
export const setRequestZone = (timeZone: string) => {
  requestZone().value = timeZone;
};
const formats = new Map<string, Intl.DateTimeFormat>();
function format(iso: string, kind: 'date' | 'time', zone: string): string {
  const key = `${kind} ${zone}`;
  let found = formats.get(key);
  if (!found) {
    found = new Intl.DateTimeFormat('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      ...(kind === 'time' && { hour: '2-digit', minute: '2-digit', timeZoneName: 'short' }),
      timeZone: zone,
    });
    formats.set(key, found);
  }
  return found.format(new Date(iso));
}

/** A value without a time, for example "2026-12-28", is the same day in each zone. */
export const formatDate = (iso: string, zone = requestZone().value) =>
  format(iso, 'date', iso.length === 10 ? 'UTC' : zone);
/** The last day of a need or an opportunity ends in UTC. Thus, it is the same day in each zone. */
export const formatLastDay = (iso: string) => formatDate(iso.slice(0, 10));
/** The text contains the name of the zone. */
export const formatTime = (iso: string, zone = requestZone().value) => format(iso, 'time', zone);

/** The time of a period in the time zone of its market, for example "Mon 4 Jan, 14:30". */
export const formatPeriod = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone,
  }).format(new Date(iso));

/** The state of a sponsored position. */
export const positionState = ({
  status,
  isRemoved,
}: {
  status: 'waiting' | 'paid' | 'ended';
  isRemoved: boolean;
}) =>
  isRemoved
    ? ({ name: 'Removed', tone: 'danger' } as const)
    : status === 'waiting'
      ? ({ name: 'Waits for payment', tone: 'warn' } as const)
      : status === 'paid'
        ? ({ name: 'Paid', tone: 'ok' } as const)
        : ({ name: 'Ended', tone: 'neutral' } as const);

type State = { name: string; tone: 'ok' | 'warn' | 'danger' | 'neutral' };

export const agentState = ({
  status,
  testStatus,
}: {
  status: 'active' | 'stopped';
  testStatus: AgentTestStatus;
}): State =>
  status === 'stopped'
    ? { name: 'Stopped', tone: 'danger' }
    : testStatus === 'waiting'
      ? { name: 'In test', tone: 'warn' }
      : testStatus === 'failed'
        ? { name: 'Test failed', tone: 'danger' }
        : { name: 'Active', tone: 'ok' };

export const ruleState = ({ status, settledAt }: Pick<AgentRule, 'status' | 'settledAt'>): State =>
  status === 'waiting'
    ? { name: 'Waits for payment', tone: 'warn' }
    : status === 'active'
      ? { name: 'Active', tone: 'ok' }
      : settledAt
        ? { name: 'Ended', tone: 'neutral' }
        : { name: 'Open orders end first', tone: 'warn' };

export const agentOrderState: Record<AgentOrderStatus, State> = {
  bid: { name: 'Bid', tone: 'warn' },
  approval: { name: 'Waits for approval', tone: 'warn' },
  working: { name: 'In progress', tone: 'warn' },
  passed: { name: 'Passed', tone: 'ok' },
  failed: { name: 'Failed', tone: 'danger' },
  refused: { name: 'Refused', tone: 'neutral' },
  cancelled: { name: 'Cancelled', tone: 'neutral' },
  expired: { name: 'Too late', tone: 'neutral' },
};

const orderReasons: Record<string, string> = {
  seller_refused: 'The seller did not accept the order.',
  seller_stopped: 'The seller agent is stopped.',
  owner_refused: 'The owner refused the order.',
  rule_ended: 'The spending limits ended.',
  payment_reversed: 'The bank took the payment back.',
  too_late: 'The result came too late.',
  no_answer: 'The answer came too late.',
  result_not_correct: 'The result was not a correct JSON object, or it had contact data.',
};
export const orderReasonText = (reason: string) =>
  orderReasons[reason] ??
  (reason.startsWith('check_')
    ? `The field "${reason.slice(6)}" of the result did not pass its check.`
    : reason);

export const agentScoreText = ({ score }: AgentScore) => scoreText({ score });

export const timeLimitText = (minutes: number) => {
  const [value, unit] =
    minutes % 1440 === 0
      ? [minutes / 1440, 'day']
      : minutes % 60 === 0
        ? [minutes / 60, 'hour']
        : [minutes, 'minute'];
  return `${value} ${unit}${value === 1 ? '' : 's'}`;
};

export const checkKindNames: Record<AgentCheckKind, string> = {
  text: 'Text',
  number: 'Number',
  boolean: 'Yes',
  list: 'List',
};
/** Describes one check, for example "summary: text, 100 characters or more". */
export function checkText({ field, kind, min, max }: AgentCheck): string {
  if (kind === 'boolean') return `${field}: must be true`;
  const unit = { text: ' characters', list: ' items', number: '' }[kind];
  const least = min ?? (kind === 'number' ? undefined : 1);
  const limits =
    least !== undefined && max !== undefined
      ? `${least} to ${max}${unit}`
      : least !== undefined
        ? `${least}${unit} or more`
        : max !== undefined
          ? `${max}${unit} or less`
          : 'each value';
  return `${field}: ${checkKindNames[kind].toLowerCase()}, ${limits}`;
}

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

/** The address of a photo or a logo. */
export const imageAddress = (id: string | null) => (id ? `/api/v1/images/${id}` : null);
