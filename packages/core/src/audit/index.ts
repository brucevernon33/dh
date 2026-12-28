import { schema, type Tx } from '@dh/db';
import { uuidv7 } from '../uuid.ts';

/** The metadata keys that each action permits. A key that is not here causes an error. */
const METADATA_KEYS = {
  // Database triggers write these two actions. See `0001_security.sql`.
  'user.signed_up': [],
  'user.signed_in_strong': ['authStrength'],
  'user.suspended': ['reason'],
  'user.country_checked': ['from', 'to', 'reason'],
  'user.warned': ['reason', 'isSerious'],
  'user.credits_changed': ['reason', 'change'],
  'user.restored': ['reason'],
  'role.granted': ['role', 'reason'],
  'role.revoked': ['role', 'reason'],
  'country.updated': ['from', 'to', 'reason'],
  'organisation.created': [],
  'organisation.member_invited': ['role'],
  'organisation.invitation_cancelled': [],
  'organisation.member_joined': ['role'],
  'organisation.role_changed': ['from', 'to'],
  'organisation.member_removed': [],
  'organisation.budget_changed': ['monthlyBudget'],
  'organisation.logo_changed': [],
  'organisation.check_requested': [],
  'organisation.verified': ['reason'],
  'organisation.rejected': ['reason'],
  'admin.bootstrapped': ['role'],
  'need.submitted': [],
  'need.published': [],
  'need.returned': ['reason'],
  'need.closed': [],
  'referral.sent': [],
  'referral.consented': [],
  'referral.consent_removed': [],
  'referral.accepted': [],
  'referral.started': [],
  'referral.succeeded': [],
  'referral.rejected': ['reason'],
  'referral.expired': [],
  'dispute.opened': ['reason'],
  'dispute.resolved': ['decidedFor', 'reason'],
  'review.created': [],
  'review.appealed': [],
  'payment.recorded': [],
  'country.share_changed': ['referrerCountry', 'shareBps', 'reason'],
  'payment.refunded': ['reason'],
  'payment.reversed': [],
  'plan.renewal_accepted': [],
  'plan.renewal_stopped': [],
  'payout.account_opened': ['provider'],
  'payout.requested': [],
  'payout.held': ['reason'],
  'payout.released': ['reason'],
  'reward.held': ['reason'],
  'reward.released': ['reason'],
  'country.settings_changed': ['reason'],
  'price.levels_changed': ['reason'],
  'price.proposed': ['planPrice', 'promotionPrice', 'reason'],
  'price.approved': ['planPrice', 'promotionPrice'],
  'price.cancelled': ['reason'],
  'assistant.updated': ['provider', 'model'],
  'item.hidden': ['item', 'reason'],
  'item.deleted': ['item', 'reason'],
  'item.restored': ['item', 'reason'],
  'report.dismissed': ['item', 'reason'],
  'removal.appealed': [],
  'appeal.resolved': ['isAccepted', 'reason'],
  'review.appeal_resolved': ['isAccepted', 'reason'],
  'erasure.requested': ['item', 'reason'],
  'erasure.approved': ['item'],
  'item.erased': ['item'],
  'privacy.exported': [],
  'privacy.requested': ['kind'],
  'privacy.resolved': ['kind', 'isAccepted', 'reason'],
  'sign_up.approved': ['reason'],
  'sign_up.refused': ['reason'],
  'network.exception_added': ['maxAccounts', 'reason'],
  'network.exception_removed': [],
  'partner.requested': ['mode'],
  'partner.approved': ['reason'],
  'partner.stopped': ['reason'],
  'partner.client_requested': [],
  'partner.client_approved': [],
  'partner.client_stopped': [],
  'partner.share_proposed': ['shareBps', 'reason'],
  'partner.share_approved': ['shareBps'],
  'partner.share_cancelled': [],
  'partner.webhook_added': [],
  'partner.webhook_stopped': [],
  'partner.test_user_added': [],
  'promotion.bid': [],
  'promotion.bid_cancelled': [],
  'promotion.bought': [],
  'promotion.removed': ['reason'],
  'promotion.city_changed': ['isOpen', 'reason'],
  'agent.created': [],
  'agent.stopped': ['reason'],
  'agent.key_added': [],
  'agent.key_revoked': [],
  'agent.test_requested': [],
  'agent.offer_added': [],
  'agent.offer_stopped': [],
  'agent.rule_added': [],
  'agent.rule_ended': [],
  'agent.order_approved': [],
  'agent.order_refused': [],
  'agent.order_held': ['reason'],
  'agent.order_released': ['reason'],
} as const satisfies Record<string, readonly string[]>;

export type AuditAction = keyof typeof METADATA_KEYS;
export const AUDIT_ACTIONS = Object.keys(METADATA_KEYS) as [AuditAction, ...AuditAction[]];

type MetadataValue = string | number | boolean | null;
export type AuditMetadata<Action extends AuditAction = AuditAction> = {
  [Key in (typeof METADATA_KEYS)[Action][number]]?: MetadataValue;
};

export type AuditEventInput<Action extends AuditAction = AuditAction> = {
  /** `null` means that the system did the action, or a referred person without an account. */
  actorUserId: string | null;
  actorType?: 'candidate';
  action: Action;
  targetType:
    | 'user'
    | 'country'
    | 'organisation'
    | 'need'
    | 'referral'
    | 'dispute'
    | 'review'
    | 'payment'
    | 'payout'
    | 'reward'
    | 'price'
    | 'assistant'
    | 'removal'
    | 'privacy_request'
    | 'network'
    | 'partner'
    | 'promotion'
    | 'agent'
    | 'opportunity'
    | 'place';
  targetId: string;
  countryCode: string | null;
  requestId: string | null;
  metadata?: AuditMetadata<Action>;
};

const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const ISO_DATE = /\b\d{4}-\d{2}-\d{2}\b/g;
/** Nine or more digits, or a plus sign and seven or more digits, with usual separators. */
const PHONE = /(?:\d[\s().-]*){9,}|\+(?:\d[\s().-]*){7,}/;

export function containsContactData(text: string): boolean {
  return EMAIL.test(text) || PHONE.test(text.replace(ISO_DATE, ' '));
}

const REMOVED = '[removed]';
/** Removes email addresses and phone numbers. Dates stay. */
export function removeContactData(text: string): string {
  const clean = text
    .split(new RegExp(`(${ISO_DATE.source})`, 'g'))
    .map((part, position) =>
      // The odd parts are the dates.
      position % 2 === 1
        ? part
        : part
            .replace(new RegExp(EMAIL.source, 'g'), REMOVED)
            .replace(
              new RegExp(PHONE.source, 'g'),
              (number) => `${REMOVED}${/\s$/.test(number) ? ' ' : ''}`,
            ),
    )
    .join('');
  // A number can have a date in its middle.
  return containsContactData(clean) ? clean.replace(/\d/g, '') : clean;
}

export function checkMetadata<Action extends AuditAction>(
  action: Action,
  metadata: AuditMetadata<Action>,
): Record<string, MetadataValue> {
  const permitted: readonly string[] = METADATA_KEYS[action];
  const entries = Object.entries(metadata) as [string, MetadataValue][];
  for (const [key, value] of entries) {
    if (!permitted.includes(key)) {
      throw new Error(`The audit action ${action} does not permit the key ${key}.`);
    }
    if (typeof value === 'string' && containsContactData(value)) {
      throw new Error(`The audit key ${key} of ${action} has contact data.`);
    }
  }
  return Object.fromEntries(entries);
}

/** Saves an audit event in the transaction of the state change. Returns the id of the event. */
export async function record<Action extends AuditAction>(
  tx: Tx,
  event: AuditEventInput<Action>,
): Promise<string> {
  // The actor possibly cannot read audit rows. Thus, make the id here and not with RETURNING.
  const id = uuidv7();
  await tx.insert(schema.auditEvents).values({
    id,
    actorUserId: event.actorUserId,
    actorType: event.actorType ?? (event.actorUserId === null ? 'system' : 'user'),
    action: event.action,
    targetType: event.targetType,
    targetId: event.targetId,
    countryCode: event.countryCode,
    requestId: event.requestId,
    metadata: checkMetadata(event.action, event.metadata ?? ({} as AuditMetadata<Action>)),
  });
  return id;
}
