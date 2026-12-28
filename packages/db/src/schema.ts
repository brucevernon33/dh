import { relations, sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  customType,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { decrypt, type EncryptedColumn, encryptForLookup, encryptRandom } from './contact-data.ts';

/*
 * The table definitions. The migration `0001_security.sql` adds row-level security,
 * triggers and grants, because Drizzle cannot describe all of them.
 */

const id = () => uuid('id').primaryKey().default(sql`uuidv7()`);
const time = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

/** Text that a query can find with `=` only. The database gets only the encrypted value. */
const encryptedText = (
  name: string,
  column: EncryptedColumn,
  normalise: (text: string) => string = (text) => text,
) =>
  customType<{ data: string; driverData: string }>({
    dataType: () => 'text',
    toDriver: (text) => encryptForLookup(column, normalise(text)),
    fromDriver: (stored) => decrypt(column, stored),
  })(name);
/** Text that no query can find. */
const encryptedValue = (name: string, column: EncryptedColumn) =>
  customType<{ data: string; driverData: string }>({
    dataType: () => 'text',
    toDriver: (text) => encryptRandom(column, text),
    fromDriver: (stored) => decrypt(column, stored),
  })(name);
/** A point on the earth. The migrations and queries write it with PostGIS functions. */
const geography = customType<{ data: string }>({ dataType: () => 'geography(point, 4326)' });
const createdAt = () => time('created_at').notNull().defaultNow();
const updatedAt = () => time('updated_at').notNull().defaultNow();

export const userStatus = pgEnum('user_status', ['active', 'suspended', 'deleted']);
export const authStrength = pgEnum('auth_strength', ['password', 'mfa', 'passkey']);
export const countryStatus = pgEnum('country_status', ['draft', 'active', 'stopped']);
export const platformRole = pgEnum('platform_role', [
  'moderator',
  'admin',
  'global_superadmin',
  'country_superadmin',
  'country_developer',
]);
export const organisationRole = pgEnum('organisation_role', [
  'owner',
  'admin',
  'poster',
  'approver',
  'buyer',
  'finance',
  'viewer',
]);
export const verificationStatus = pgEnum('verification_status', [
  'unverified',
  'pending',
  'verified',
  'rejected',
]);
export const organisationStatus = pgEnum('organisation_status', ['active', 'suspended', 'deleted']);
/** A `candidate` is a referred person without an account. */
export const auditActorType = pgEnum('audit_actor_type', ['user', 'system', 'candidate']);
export const needType = pgEnum('need_type', ['service', 'lead', 'job', 'referral', 'other']);
export const rewardType = pgEnum('reward_type', ['accepted', 'success', 'both']);
export const needStatus = pgEnum('need_status', [
  'draft',
  'pending_approval',
  'published',
  'closed',
]);
export const referralStatus = pgEnum('referral_status', [
  'sent',
  'consented',
  'accepted',
  'in_progress',
  'successful',
  'rejected',
  'expired',
]);
export const referralSource = pgEnum('referral_source', ['direct', 'link']);
export const referralParty = pgEnum('referral_party', [
  'requester',
  'referrer',
  'candidate',
  'administrator',
  'system',
]);
export const disputeStatus = pgEnum('dispute_status', ['open', 'resolved']);

export const moderationTarget = pgEnum('moderation_target', [
  'need',
  'review',
  'user',
  'organisation',
  'opportunity',
  'agent',
]);
export const removalKind = pgEnum('removal_kind', ['hidden', 'deleted']);
export const reportReason = pgEnum('report_reason', [
  'spam',
  'false_information',
  'illegal',
  'hateful',
  'no_consent',
  'fraud',
  'other',
]);
/** The deletion is 30 days old, or a rule permits an earlier erasure (rule 17.7). */
export const erasureReason = pgEnum('erasure_reason', ['time', 'privacy', 'illegal']);

export const privacyKind = pgEnum('privacy_kind', ['correct', 'delete']);
/** `unknown`: the check did not answer. */
export const networkResult = pgEnum('network_result', ['clear', 'blocked', 'unknown']);
/** `waiting`: a person must examine the sign-up first (rules 21.4.3 and 21.5.12). */
export const signUpStatus = pgEnum('sign_up_status', ['approved', 'waiting', 'refused']);

export const priceStatus = pgEnum('price_status', ['proposed', 'approved', 'cancelled']);
export const paymentKind = pgEnum('payment_kind', ['plan', 'reward', 'promotion', 'agent_budget']);
export const paymentStatus = pgEnum('payment_status', [
  'pending',
  'paid',
  'failed',
  'expired',
  'refunded',
  'reversed',
]);
export const rewardKind = pgEnum('reward_kind', ['accepted', 'success']);
export const rewardStatus = pgEnum('reward_status', ['held', 'available', 'paid', 'refunded']);
export const transferStatus = pgEnum('transfer_status', ['pending', 'sent', 'failed']);
export const ledgerAccount = pgEnum('ledger_account', [
  'provider',
  'plan_income',
  'tax_payable',
  'held_rewards',
  'referrer_payable',
  'commission_income',
  'refund_payable',
  'payout_payable',
  'reversals',
  'partner_payable',
  'promotion_income',
  'agent_budgets',
]);

export const partnerStatus = pgEnum('partner_status', ['waiting', 'active', 'stopped']);
export const partnerMode = pgEnum('partner_mode', ['live', 'test']);
export const webhookStatus = pgEnum('webhook_status', ['active', 'stopped']);
export const deliveryStatus = pgEnum('delivery_status', ['pending', 'sent', 'failed']);
export const partnerChannel = pgEnum('partner_channel', ['api', 'mcp']);

export const bidStatus = pgEnum('bid_status', ['active', 'won', 'lost', 'cancelled']);
/** `waiting`: the buyer did not pay yet. `ended`: the position is free for a different buyer. */
export const positionStatus = pgEnum('position_status', ['waiting', 'paid', 'ended']);

/** A stopped agent does not start again. */
export const agentStatus = pgEnum('agent_status', ['active', 'stopped']);
/** `none`: the agent has no address, thus it cannot sell. */
export const agentTestStatus = pgEnum('agent_test_status', ['none', 'waiting', 'passed', 'failed']);
/** `waiting`: the owner did not pay the total yet. */
export const agentRuleStatus = pgEnum('agent_rule_status', ['waiting', 'active', 'ended']);
export const agentOrderStatus = pgEnum('agent_order_status', [
  'bid',
  'approval',
  'working',
  'passed',
  'failed',
  'refused',
  'cancelled',
  'expired',
]);
/** `sent`: the seller got the task and works on it. */
export const agentTaskStatus = pgEnum('agent_task_status', ['pending', 'sent', 'done', 'failed']);

export const countries = pgTable(
  'countries',
  {
    code: text('code').primaryKey(),
    name: text('name').notNull(),
    currency: text('currency').notNull(),
    defaultLocale: text('default_locale').notNull(),
    timeZone: text('time_zone').notNull(),
    /** The start of a phone number, for example 91. Two countries can have the same code. */
    callingCode: text('calling_code'),
    status: countryStatus('status').notNull().default('draft'),
    /** Limits of the plan price, in the smallest unit of the currency (rule 22.6). */
    minPlanPrice: bigint('min_plan_price', { mode: 'number' }).notNull().default(500),
    maxPlanPrice: bigint('max_plan_price', { mode: 'number' }).notNull().default(1_000_000),
    /** The smallest payment that the provider accepts (rule 21.3.3). */
    providerMinimum: bigint('provider_minimum', { mode: 'number' }).notNull().default(100),
    freeActionEnabled: boolean('free_action_enabled').notNull().default(true),
    /** The public refund rules of this country (rule 24.5). */
    refundRules: text('refund_rules'),
    /** The name, the address and the tax number of the company that sells in this country (rule 25.3). */
    invoiceSeller: text('invoice_seller'),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      'countries_price_limits',
      sql`${t.minPlanPrice} > 0 and ${t.maxPlanPrice} >= ${t.minPlanPrice} and ${t.providerMinimum} > 0`,
    ),
    check('countries_invoice_seller', sql`length(${t.invoiceSeller}) between 10 and 1000`),
    check('countries_refund_rules', sql`length(${t.refundRules}) between 20 and 4000`),
    check('countries_code_format', sql`${t.code} ~ '^[A-Z]{2}$'`),
    check('countries_currency_format', sql`${t.currency} ~ '^[A-Z]{3}$'`),
  ],
);

// ---------------------------------------------------------------------------
// Identity tables. Better Auth uses them in the `identity` context.
// ---------------------------------------------------------------------------

/** Cities with their center. A need never has a home address (rule 6.6). */
export const places = pgTable(
  'places',
  {
    id: id(),
    countryCode: text('country_code')
      .notNull()
      .references(() => countries.code),
    state: text('state').notNull(),
    city: text('city').notNull(),
    timeZone: text('time_zone').notNull(),
    point: geography('point').notNull(),
  },
  (t) => [
    uniqueIndex('places_name_idx').on(t.countryCode, t.state, t.city),
    index('places_point_idx').using('gist', t.point),
  ],
);

export const users = pgTable(
  'users',
  {
    id: id(),
    name: text('name').notNull(),
    // Two spellings of one address must give the same value.
    email: encryptedText('email', 'users.email', (email) => email.toLowerCase())
      .notNull()
      .unique(),
    emailVerified: boolean('email_verified').notNull().default(false),
    image: text('image'),
    phoneNumber: encryptedText('phone_number', 'users.phone_number').unique(),
    phoneNumberVerified: boolean('phone_number_verified').notNull().default(false),
    countryCode: text('country_code')
      .notNull()
      .references(() => countries.code),
    ageConfirmed: boolean('age_confirmed').notNull().default(false),
    status: userStatus('status').notNull().default('active'),
    twoFactorEnabled: boolean('two_factor_enabled').notNull().default(false),
    /** The choice of the user. `null`: the time zone of the country (rule 6.7). */
    timeZone: text('time_zone'),
    /** Only for a test user. This person sees only the test data of this partner (rule 10.17). */
    testPartnerId: uuid('test_partner_id').references((): AnyPgColumn => partners.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('users_country_status_id_idx').on(t.countryCode, t.status, t.id),
    index('users_status_id_idx').on(t.status, t.id),
    // These checks refuse plain text from code that does not use this schema.
    check('users_email_encrypted', sql`${t.email} ~ '^v1[.]'`),
    check('users_phone_number_encrypted', sql`${t.phoneNumber} ~ '^v1[.]'`),
  ],
);

export const sessions = pgTable(
  'sessions',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    token: text('token').notNull().unique(),
    expiresAt: time('expires_at').notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    authStrength: authStrength('auth_strength').notNull().default('password'),
    /** The session that this session replaced, for example after a password change. */
    replacedSessionId: uuid('replaced_session_id'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('sessions_user_id_idx').on(t.userId),
    index('sessions_expires_at_idx').on(t.expiresAt),
  ],
);

export const accounts = pgTable(
  'accounts',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: time('access_token_expires_at'),
    refreshTokenExpiresAt: time('refresh_token_expires_at'),
    scope: text('scope'),
    password: text('password'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('accounts_user_id_idx').on(t.userId),
    uniqueIndex('accounts_provider_account_idx').on(t.providerId, t.accountId),
  ],
);

export const verifications = pgTable(
  'verifications',
  {
    id: id(),
    // The identifier can contain a phone number, and the value can contain an email address.
    identifier: encryptedText('identifier', 'verifications.identifier').notNull(),
    value: encryptedValue('value', 'verifications.value').notNull(),
    expiresAt: time('expires_at').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('verifications_identifier_idx').on(t.identifier),
    index('verifications_expires_at_idx').on(t.expiresAt),
    check('verifications_encrypted', sql`${t.identifier} ~ '^v1[.]' and ${t.value} ~ '^v1[.]'`),
  ],
);

export const twoFactors = pgTable(
  'two_factors',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .unique()
      .references(() => users.id, { onDelete: 'cascade' }),
    secret: text('secret').notNull(),
    backupCodes: text('backup_codes').notNull(),
    verified: boolean('verified').notNull().default(false),
    failedVerificationCount: integer('failed_verification_count').notNull().default(0),
    lockedUntil: time('locked_until'),
    createdAt: createdAt(),
  },
  (t) => [index('two_factors_secret_idx').on(t.secret)],
);

export const passkeys = pgTable(
  'passkeys',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name'),
    publicKey: text('public_key').notNull(),
    credentialID: text('credential_id').notNull().unique(),
    counter: bigint('counter', { mode: 'number' }).notNull(),
    deviceType: text('device_type').notNull(),
    backedUp: boolean('backed_up').notNull(),
    transports: text('transports'),
    aaguid: text('aaguid'),
    createdAt: createdAt(),
  },
  (t) => [index('passkeys_user_id_idx').on(t.userId)],
);

/** Request limits of Better Auth and of `packages/core/identity`. */
export const rateLimits = pgTable('rate_limits', {
  id: id(),
  key: text('key').notNull().unique(),
  count: integer('count').notNull(),
  lastRequest: bigint('last_request', { mode: 'number' }).notNull(),
  createdAt: createdAt(),
});

// ---------------------------------------------------------------------------
// Access, organisations, audit and outbox.
// ---------------------------------------------------------------------------

export const roleAssignments = pgTable(
  'role_assignments',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    role: platformRole('role').notNull(),
    countryCode: text('country_code').references(() => countries.code),
    grantedBy: uuid('granted_by').references(() => users.id),
    revokedBy: uuid('revoked_by').references(() => users.id),
    revokedAt: time('revoked_at'),
    createdAt: createdAt(),
  },
  (t) => [
    // `coalesce` makes two global rows equal, because NULL is not equal to NULL.
    uniqueIndex('role_assignments_active_idx')
      .on(t.userId, t.role, sql`coalesce(${t.countryCode}, '')`)
      .where(sql`${t.revokedAt} is null`),
    index('role_assignments_country_idx').on(t.countryCode, t.id),
    check(
      'role_assignments_scope',
      sql`case ${t.role}
        when 'global_superadmin' then ${t.countryCode} is null
        when 'country_superadmin' then ${t.countryCode} is not null
        when 'country_developer' then ${t.countryCode} is not null
        else true end`,
    ),
  ],
);

export const organisations = pgTable(
  'organisations',
  {
    id: id(),
    name: text('name').notNull(),
    countryCode: text('country_code')
      .notNull()
      .references(() => countries.code),
    registrationNumber: text('registration_number'),
    taxNumber: text('tax_number'),
    verificationStatus: verificationStatus('verification_status').notNull().default('unverified'),
    /** Why an administrator refused the check. */
    verificationReason: text('verification_reason'),
    status: organisationStatus('status').notNull().default('active'),
    createdAt: createdAt(),
  },
  (t) => [index('organisations_country_idx').on(t.countryCode, t.id)],
);

export const organisationMembers = pgTable(
  'organisation_members',
  {
    id: id(),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    role: organisationRole('role').notNull(),
    /** Only for a buyer, in the currency of the organisation. No value: no spending (rule 4.7). */
    monthlyBudget: bigint('monthly_budget', { mode: 'number' }),
    removedAt: time('removed_at'),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      'organisation_members_budget',
      sql`${t.monthlyBudget} is null or (${t.role} = 'buyer' and ${t.monthlyBudget} >= 0)`,
    ),
    uniqueIndex('organisation_members_active_idx')
      .on(t.organisationId, t.userId)
      .where(sql`${t.removedAt} is null`),
    index('organisation_members_user_idx').on(t.userId, t.organisationId),
  ],
);

export const invitationStatus = pgEnum('invitation_status', [
  'pending',
  'accepted',
  'declined',
  'cancelled',
]);

/** Asks a person with a verified address to become a member. */
export const organisationInvitations = pgTable(
  'organisation_invitations',
  {
    id: id(),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id),
    /** Encrypted as `users.email`, so the database can compare the two. Empty after the end. */
    email: encryptedText('email', 'users.email', (email) => email.toLowerCase()),
    role: organisationRole('role').notNull(),
    status: invitationStatus('status').notNull().default('pending'),
    invitedBy: uuid('invited_by')
      .notNull()
      .references(() => users.id),
    expiresAt: time('expires_at').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('organisation_invitations_pending_idx').on(t.organisationId, t.email),
    index('organisation_invitations_email_idx').on(t.email),
    check(
      'organisation_invitations_email',
      sql`(${t.status} = 'pending') = (${t.email} is not null)`,
    ),
    check('organisation_invitations_encrypted', sql`${t.email} ~ '^v1[.]'`),
  ],
);

export type AuditMetadata = Record<string, string | number | boolean | null>;

export const auditEvents = pgTable(
  'audit_events',
  {
    id: id(),
    occurredAt: time('occurred_at').notNull().defaultNow(),
    // No foreign key: an audit row must stay when its user is erased.
    actorUserId: uuid('actor_user_id'),
    actorType: auditActorType('actor_type').notNull(),
    action: text('action').notNull(),
    targetType: text('target_type').notNull(),
    targetId: text('target_id').notNull(),
    countryCode: text('country_code').references(() => countries.code),
    requestId: text('request_id'),
    metadata: jsonb('metadata').$type<AuditMetadata>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [
    index('audit_events_country_idx').on(t.countryCode, t.id),
    index('audit_events_actor_idx').on(t.actorUserId, t.id),
    index('audit_events_action_idx').on(t.action, t.id),
    check('audit_events_actor', sql`(${t.actorType} = 'user') = (${t.actorUserId} is not null)`),
  ],
);

export const outboxEvents = pgTable(
  'outbox_events',
  {
    id: id(),
    topic: text('topic').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    idempotencyKey: text('idempotency_key').notNull().unique(),
    publishedAt: time('published_at'),
    createdAt: createdAt(),
  },
  (t) => [index('outbox_events_pending_idx').on(t.id).where(sql`${t.publishedAt} is null`)],
);

// ---------------------------------------------------------------------------
// Needs and referrals. See docs/architecture/step-2-referral-core.md.
// ---------------------------------------------------------------------------

export const needs = pgTable(
  'needs',
  {
    id: id(),
    authorId: uuid('author_id')
      .notNull()
      .references(() => users.id),
    /** `null` if the author posts as an individual. */
    organisationId: uuid('organisation_id').references(() => organisations.id),
    type: needType('type').notNull(),
    title: text('title').notNull(),
    description: text('description').notNull(),
    category: text('category').notNull(),
    countryCode: text('country_code')
      .notNull()
      .references(() => countries.code),
    city: text('city'),
    placeId: uuid('place_id').references(() => places.id),
    locality: text('locality'),
    remote: boolean('remote').notNull().default(false),
    rewardType: rewardType('reward_type').notNull(),
    /** Fees are in the smallest unit of the currency, for example paise or cents. */
    acceptedFee: bigint('accepted_fee', { mode: 'number' }),
    successFee: bigint('success_fee', { mode: 'number' }),
    currency: text('currency').notNull(),
    successConditions: text('success_conditions').notNull(),
    protectionDays: integer('protection_days').notNull().default(180),
    endsAt: time('ends_at').notNull(),
    status: needStatus('status').notNull().default('draft'),
    returnReason: text('return_reason'),
    paymentConfirmedAt: time('payment_confirmed_at'),
    approvedBy: uuid('approved_by').references(() => users.id),
    publishedAt: time('published_at'),
    /** Only the trigger of `removals` changes this value. */
    hiddenAt: time('hidden_at'),
    /** A trigger copies this value from the author. */
    testPartnerId: uuid('test_partner_id').references((): AnyPgColumn => partners.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('needs_status_id_idx').on(t.status, t.id),
    index('needs_country_status_id_idx').on(t.countryCode, t.status, t.id),
    index('needs_place_idx').on(t.placeId),
    // The list of the newest needs reads this index in its order.
    index('needs_newest_idx').on(t.publishedAt.desc().nullsFirst(), t.id.desc().nullsFirst()),
    index('needs_words_idx').using(
      'gin',
      sql`to_tsvector('simple', ${t.title} || ' ' || ${t.category} || ' ' || ${t.description})`,
    ),
    index('needs_author_idx').on(t.authorId, t.id),
    index('needs_organisation_idx').on(t.organisationId, t.id),
    check(
      'needs_reward',
      sql`(${t.acceptedFee} is not null) = (${t.rewardType} in ('accepted', 'both'))
        and (${t.successFee} is not null) = (${t.rewardType} in ('success', 'both'))
        and coalesce(${t.acceptedFee}, 1) > 0 and coalesce(${t.successFee}, 1) > 0`,
    ),
    check('needs_protection_days', sql`${t.protectionDays} between 1 and 730`),
    check(
      'needs_published',
      sql`${t.status} <> 'published' or ${t.paymentConfirmedAt} is not null`,
    ),
  ],
);

export const referralLinks = pgTable(
  'referral_links',
  {
    id: id(),
    needId: uuid('need_id')
      .notNull()
      .references(() => needs.id),
    referrerId: uuid('referrer_id')
      .notNull()
      .references(() => users.id),
    code: text('code').notNull().unique(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('referral_links_need_referrer_idx').on(t.needId, t.referrerId),
    index('referral_links_referrer_idx').on(t.referrerId),
  ],
);

export const referrals = pgTable(
  'referrals',
  {
    id: id(),
    needId: uuid('need_id')
      .notNull()
      .references(() => needs.id),
    referrerId: uuid('referrer_id')
      .notNull()
      .references(() => users.id),
    /** The country of the need. Row-level security uses it for administrators. */
    countryCode: text('country_code')
      .notNull()
      .references(() => countries.code),
    status: referralStatus('status').notNull(),
    source: referralSource('source').notNull(),
    linkId: uuid('link_id').references(() => referralLinks.id),
    /** The partner that sent the referral (rule 10.9). */
    partnerId: uuid('partner_id').references((): AnyPgColumn => partners.id),
    /** Only for a candidate who answered a referral link with an account. */
    candidateUserId: uuid('candidate_user_id').references(() => users.id),
    /** A keyed hash of the email address. It finds duplicates and does not show the address. */
    candidateKey: text('candidate_key').notNull(),
    /** A keyed hash of the token in the consent link. */
    consentKey: text('consent_key').unique(),
    note: text('note'),
    reason: text('reason'),
    closedBy: referralParty('closed_by'),
    /** The end of the time for the next answer. */
    expiresAt: time('expires_at').notNull(),
    protectedUntil: time('protected_until').notNull(),
    consentedAt: time('consented_at'),
    consentRemovedAt: time('consent_removed_at'),
    acceptedAt: time('accepted_at'),
    statusChangedAt: time('status_changed_at').notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    // The first valid referral wins, also if two requests come at the same time (rule 2.6).
    uniqueIndex('referrals_candidate_idx')
      .on(t.needId, t.candidateKey)
      .where(sql`${t.status} <> 'expired'`),
    index('referrals_need_idx').on(t.needId, t.id),
    index('referrals_referrer_idx').on(t.referrerId, t.id),
    index('referrals_candidate_user_idx').on(t.candidateUserId, t.id),
    index('referrals_candidate_key_idx').on(t.candidateKey),
    index('referrals_partner_idx').on(t.partnerId, t.id),
    index('referrals_country_idx').on(t.countryCode, t.id),
    index('referrals_expiry_idx').on(t.expiresAt).where(sql`${t.status} in ('sent', 'consented')`),
  ],
);

/** The data that the requester gets only after consent and acceptance (rules 2.5 and 7.4). */
export const referralCandidates = pgTable(
  'referral_candidates',
  {
    referralId: uuid('referral_id')
      .primaryKey()
      .references(() => referrals.id),
    name: encryptedValue('name', 'referral_candidates.name').notNull(),
    email: encryptedValue('email', 'referral_candidates.email').notNull(),
    phoneNumber: encryptedValue('phone_number', 'referral_candidates.phone_number'),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      'referral_candidates_encrypted',
      sql`${t.name} ~ '^v1[.]' and ${t.email} ~ '^v1[.]'
        and coalesce(${t.phoneNumber}, 'v1.') ~ '^v1[.]'`,
    ),
  ],
);

/** Who saw the contact data of a referral (rule 21.5.11). Only a database function writes it. */
export const contactViews = pgTable(
  'contact_views',
  {
    referralId: uuid('referral_id')
      .notNull()
      .references(() => referrals.id),
    viewerId: uuid('viewer_id')
      .notNull()
      .references(() => users.id),
    views: integer('views').notNull().default(1),
    firstViewedAt: time('first_viewed_at').notNull().defaultNow(),
    lastViewedAt: time('last_viewed_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.referralId, t.viewerId] })],
);

export const consentCodes = pgTable('consent_codes', {
  referralId: uuid('referral_id')
    .primaryKey()
    .references(() => referrals.id),
  codeHash: text('code_hash').notNull(),
  expiresAt: time('expires_at').notNull(),
  attempts: integer('attempts').notNull().default(0),
  /** The number of codes that went out in the window. */
  sentCount: integer('sent_count').notNull().default(1),
  windowEndsAt: time('window_ends_at').notNull(),
  createdAt: createdAt(),
});

export const opportunityStatus = pgEnum('opportunity_status', ['waiting', 'public', 'stopped']);
export const opportunityRequestStatus = pgEnum('opportunity_request_status', [
  'waiting',
  'accepted',
  'refused',
]);

/** A referrer offers an opportunity before a requester asks for it (rules 2.3 and 5.4 to 5.6). */
export const opportunities = pgTable(
  'opportunities',
  {
    id: id(),
    authorId: uuid('author_id')
      .notNull()
      .references(() => users.id),
    countryCode: text('country_code')
      .notNull()
      .references(() => countries.code),
    title: text('title').notNull(),
    description: text('description').notNull(),
    category: text('category').notNull(),
    city: text('city'),
    /** The opportunity is about a person. It is hidden until this person gives consent. */
    namesPerson: boolean('names_person').notNull(),
    status: opportunityStatus('status').notNull(),
    /** The hash of the consent link. */
    consentKey: text('consent_key').unique(),
    consentedAt: time('consented_at'),
    endsAt: time('ends_at').notNull(),
    stoppedAt: time('stopped_at'),
    /** The party that stopped it: `author`, `candidate` or `system`. */
    stoppedBy: text('stopped_by'),
    /** Only the trigger of `removals` changes this value. */
    hiddenAt: time('hidden_at'),
    createdAt: createdAt(),
  },
  (t) => [
    index('opportunities_status_idx').on(t.status, t.id),
    index('opportunities_author_idx').on(t.authorId, t.id),
    check(
      'opportunities_consent',
      sql`not ${t.namesPerson} or ${t.status} <> 'public' or ${t.consentedAt} is not null`,
    ),
    check('opportunities_stopped', sql`(${t.status} = 'stopped') = (${t.stoppedAt} is not null)`),
  ],
);

/** The person of an opportunity, and the code of the consent page. The row goes away at the stop. */
export const opportunityCandidates = pgTable(
  'opportunity_candidates',
  {
    opportunityId: uuid('opportunity_id')
      .primaryKey()
      .references(() => opportunities.id),
    name: encryptedValue('name', 'opportunity_candidates.name').notNull(),
    email: encryptedValue('email', 'opportunity_candidates.email').notNull(),
    codeHash: text('code_hash'),
    codeExpiresAt: time('code_expires_at'),
    codeAttempts: integer('code_attempts').notNull().default(0),
    codesSent: integer('codes_sent').notNull().default(0),
    codesUntil: time('codes_until'),
    createdAt: createdAt(),
  },
  (t) => [
    check('opportunity_candidates_encrypted', sql`${t.name} ~ '^v1[.]' and ${t.email} ~ '^v1[.]'`),
  ],
);

/** A requester asks for an opportunity with one of the published needs. */
export const opportunityRequests = pgTable(
  'opportunity_requests',
  {
    id: id(),
    opportunityId: uuid('opportunity_id')
      .notNull()
      .references(() => opportunities.id),
    needId: uuid('need_id')
      .notNull()
      .references(() => needs.id),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    status: opportunityRequestStatus('status').notNull().default('waiting'),
    /** The referral that the accepted request made. */
    referralId: uuid('referral_id').references(() => referrals.id),
    decidedAt: time('decided_at'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('opportunity_requests_need_idx').on(t.opportunityId, t.needId),
    index('opportunity_requests_person_idx').on(t.createdBy, t.createdAt),
  ],
);

export const disputes = pgTable(
  'disputes',
  {
    id: id(),
    referralId: uuid('referral_id')
      .notNull()
      .unique()
      .references(() => referrals.id),
    openedBy: uuid('opened_by')
      .notNull()
      .references(() => users.id),
    openedAs: referralParty('opened_as').notNull(),
    countryCode: text('country_code')
      .notNull()
      .references(() => countries.code),
    reason: text('reason').notNull(),
    status: disputeStatus('status').notNull().default('open'),
    /** The party that the decision supports. */
    decidedFor: referralParty('decided_for'),
    decision: text('decision'),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: time('decided_at'),
    createdAt: createdAt(),
  },
  (t) => [
    index('disputes_country_status_idx').on(t.countryCode, t.status, t.id),
    check('disputes_opened_as', sql`${t.openedAs} in ('requester', 'referrer')`),
    check(
      'disputes_decided_for',
      sql`${t.decidedFor} is null or ${t.decidedFor} in ('requester', 'referrer')`,
    ),
  ],
);

/** The outbox events that a consumer completed. Delivery is at least once. */
export const eventDeliveries = pgTable(
  'event_deliveries',
  {
    eventId: uuid('event_id').notNull(),
    consumer: text('consumer').notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.eventId, t.consumer] })],
);

// ---------------------------------------------------------------------------
// Money. See docs/architecture/step-3-money.md. Only the `system` context can write these tables.
// Amounts are in the smallest unit of the currency. Commission and tax are in basis points.
// ---------------------------------------------------------------------------

const amount = (name: string) => bigint(name, { mode: 'number' });
const countryCode = () =>
  text('country_code')
    .notNull()
    .references(() => countries.code);

export const countryPrices = pgTable(
  'country_prices',
  {
    id: id(),
    countryCode: countryCode(),
    planPrice: amount('plan_price').notNull(),
    commissionBps: integer('commission_bps').notNull(),
    taxBps: integer('tax_bps').notNull(),
    /** The base price of a sponsored position for one hour (rule 22.2). */
    promotionPrice: amount('promotion_price').notNull().default(500),
    startsAt: time('starts_at').notNull(),
    status: priceStatus('status').notNull().default('proposed'),
    reason: text('reason').notNull(),
    /** `null` for the first price, which the seed command adds. */
    proposedBy: uuid('proposed_by').references(() => users.id),
    approvedBy: uuid('approved_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index('country_prices_current_idx').on(t.countryCode, t.status, t.startsAt),
    check(
      'country_prices_values',
      sql`${t.planPrice} > 0 and ${t.promotionPrice} > 0 and ${t.commissionBps} between 0 and 5000 and ${t.taxBps} between 0 and 5000`,
    ),
    // A price change needs a second person.
    check(
      'country_prices_second_person',
      sql`${t.status} <> 'approved' or ${t.approvedBy} is distinct from ${t.proposedBy} or ${t.proposedBy} is null`,
    ),
  ],
);

/** The price of a country grows with its number of active paid users (rules 23.1 to 23.3). */
export const priceLevels = pgTable(
  'price_levels',
  {
    countryCode: countryCode(),
    minPaidUsers: integer('min_paid_users').notNull(),
    planPrice: amount('plan_price').notNull(),
    /** The worker proposes the price of a level one time. */
    proposedAt: time('proposed_at'),
  },
  (t) => [
    primaryKey({ columns: [t.countryCode, t.minPaidUsers] }),
    check('price_levels_values', sql`${t.minPaidUsers} > 0 and ${t.planPrice} > 0`),
  ],
);

export const payments = pgTable(
  'payments',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    kind: paymentKind('kind').notNull(),
    referralId: uuid('referral_id').references(() => referrals.id),
    positionId: uuid('position_id').references((): AnyPgColumn => promotionPositions.id),
    ruleId: uuid('rule_id').references((): AnyPgColumn => agentRules.id),
    /** The organisation that gets the need or the agent. A trigger sets it. */
    organisationId: uuid('organisation_id').references(() => organisations.id),
    priceId: uuid('price_id')
      .notNull()
      .references(() => countryPrices.id),
    countryCode: countryCode(),
    /** The full amount, with the tax. */
    amount: amount('amount').notNull(),
    tax: amount('tax').notNull().default(0),
    currency: text('currency').notNull(),
    status: paymentStatus('status').notNull().default('pending'),
    provider: text('provider').notNull(),
    providerRef: text('provider_ref'),
    /** The charge at the provider. A refund and a reversal need it. */
    chargeRef: text('charge_ref'),
    /**
     * `consent`: the person pays a plan and permits automatic renewals (rule 24.2).
     * `charge`: an automatic renewal.
     */
    renewal: text('renewal').$type<'consent' | 'charge'>(),
    checkoutUrl: text('checkout_url'),
    expiresAt: time('expires_at').notNull(),
    paidAt: time('paid_at'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('payments_provider_ref_idx').on(t.provider, t.providerRef),
    uniqueIndex('payments_charge_ref_idx').on(t.provider, t.chargeRef),
    index('payments_user_idx').on(t.userId, t.id),
    index('payments_referral_idx').on(t.referralId),
    index('payments_position_idx').on(t.positionId),
    index('payments_rule_idx').on(t.ruleId),
    index('payments_organisation_idx')
      .on(t.organisationId, t.userId)
      .where(sql`${t.organisationId} is not null`),
    index('payments_country_idx').on(t.countryCode, t.id),
    index('payments_pending_idx').on(t.expiresAt).where(sql`${t.status} = 'pending'`),
    check('payments_amount', sql`${t.amount} > 0 and ${t.tax} >= 0 and ${t.tax} < ${t.amount}`),
    check(
      'payments_renewal',
      sql`${t.renewal} is null or (${t.kind} = 'plan' and ${t.renewal} in ('consent', 'charge'))`,
    ),
    check('payments_subject', sql`(${t.kind} = 'reward') = (${t.referralId} is not null)`),
    // As text, because one transaction cannot add a value to a type and also use it.
    check(
      'payments_position',
      sql`(${t.kind}::text = 'promotion') = (${t.positionId} is not null)`,
    ),
    check('payments_rule', sql`(${t.kind}::text = 'agent_budget') = (${t.ruleId} is not null)`),
  ],
);

/** The events that the core completed. A provider can send one event many times (rule 19.3). */
export const providerEvents = pgTable(
  'provider_events',
  {
    provider: text('provider').notNull(),
    eventId: text('event_id').notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.provider, t.eventId] })],
);

export const subscriptions = pgTable(
  'subscriptions',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    paymentId: uuid('payment_id')
      .notNull()
      .unique()
      .references(() => payments.id),
    countryCode: countryCode(),
    startsAt: time('starts_at').notNull(),
    endsAt: time('ends_at').notNull(),
    /** A refund or a payment reversal stops the plan. */
    stoppedAt: time('stopped_at'),
    remindedAt: time('reminded_at'),
    createdAt: createdAt(),
  },
  (t) => [
    index('subscriptions_user_idx').on(t.userId, t.endsAt),
    index('subscriptions_country_idx').on(t.countryCode, t.endsAt),
    check('subscriptions_period', sql`${t.endsAt} > ${t.startsAt}`),
  ],
);

/** The number of each payment (rule 7.6). A trigger adds the row. The numbers have no gap. */
export const invoices = pgTable(
  'invoices',
  {
    paymentId: uuid('payment_id')
      .primaryKey()
      .references(() => payments.id),
    countryCode: countryCode(),
    year: integer('year').notNull(),
    number: integer('number').notNull(),
    /** The seller at the time of the payment. */
    seller: text('seller'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('invoices_number_idx').on(t.countryCode, t.year, t.number)],
);

const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });

/** A profile photo or a logo (section 26). It is a small WebP copy without hidden data. */
export const images = pgTable(
  'images',
  {
    id: id(),
    userId: uuid('user_id')
      .unique()
      .references(() => users.id),
    organisationId: uuid('organisation_id')
      .unique()
      .references(() => organisations.id),
    content: bytea('content').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    check('images_owner', sql`num_nonnulls(${t.userId}, ${t.organisationId}) = 1`),
    check('images_size', sql`length(${t.content}) between 1 and 200000`),
  ],
);

/** The consent of a person to an automatic renewal (rule 24.2). No value here is card data. */
export const planRenewals = pgTable(
  'plan_renewals',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id),
    provider: text('provider').notNull(),
    /** The charge that saved the payment method at the provider. */
    chargeRef: text('charge_ref').notNull(),
    /** The person accepted this amount. A higher price needs a new payment by the person. */
    maxAmount: amount('max_amount').notNull(),
    currency: text('currency').notNull(),
    consentedAt: time('consented_at').notNull(),
    nextAttemptAt: time('next_attempt_at').notNull().defaultNow(),
    stoppedAt: time('stopped_at'),
  },
  (t) => [
    index('plan_renewals_due_idx').on(t.nextAttemptAt).where(sql`${t.stoppedAt} is null`),
    check('plan_renewals_amount', sql`${t.maxAmount} > 0`),
  ],
);

/** The account of a person at a provider, for payouts. The provider keeps the bank data. */
export const payoutAccounts = pgTable(
  'payout_accounts',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    provider: text('provider').notNull(),
    accountRef: text('account_ref').notNull(),
    isReady: boolean('is_ready').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.provider] }),
    uniqueIndex('payout_accounts_ref_idx').on(t.provider, t.accountRef),
  ],
);

/** One free post for each person, phone number and organisation (rule 21.6). */
/** One free need or one free referral for each new user (rule 21.6). */
export const freeActions = pgTable(
  'free_actions',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id),
    needId: uuid('need_id')
      .unique()
      .references(() => needs.id),
    /** The need that got the free referral. */
    bidNeedId: uuid('bid_need_id').references(() => needs.id),
    organisationId: uuid('organisation_id')
      .unique()
      .references(() => organisations.id),
    /** Keyed hashes. They stay when the account is deleted. */
    emailKey: text('email_key').notNull().unique(),
    phoneKey: text('phone_key').unique(),
    /** A serious violation removed the free action (rule 21.6.7). */
    revokedAt: time('revoked_at'),
    createdAt: createdAt(),
  },
  (t) => [
    index('free_actions_bid_need_idx').on(t.bidNeedId),
    check(
      'free_actions_use',
      sql`num_nonnulls(${t.needId}, ${t.bidNeedId}) = 1
        or (${t.revokedAt} is not null and num_nonnulls(${t.needId}, ${t.bidNeedId}) = 0)`,
    ),
  ],
);

/** Platform credits (rule 14.1). One credit is one need or one referral without a plan. */
export const creditEntries = pgTable(
  'credit_entries',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    countryCode: countryCode(),
    change: integer('change').notNull(),
    /** An administrator gives or removes credits, and writes the reason. */
    createdBy: uuid('created_by').references(() => users.id),
    reason: text('reason'),
    needId: uuid('need_id')
      .unique()
      .references(() => needs.id),
    bidNeedId: uuid('bid_need_id').references(() => needs.id),
    createdAt: createdAt(),
  },
  (t) => [
    index('credit_entries_user_idx').on(t.userId, t.id),
    index('credit_entries_bid_need_idx').on(t.bidNeedId),
    check(
      'credit_entries_source',
      sql`(${t.change} = -1 and ${t.createdBy} is null
          and num_nonnulls(${t.needId}, ${t.bidNeedId}) = 1)
        or (${t.change} between -1000 and 1000 and ${t.change} <> 0
          and ${t.createdBy} is not null and ${t.reason} is not null
          and num_nonnulls(${t.needId}, ${t.bidNeedId}) = 0)`,
    ),
  ],
);

/** The phone number or the payment method is from a different country (rule 21.3.6). */
export const countryChecks = pgTable(
  'country_checks',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    /** The country of the account at the time of the check. */
    countryCode: countryCode(),
    source: text('source').$type<'phone' | 'payment'>().notNull(),
    /** `ZZ`: a different country that the platform does not know. */
    foundCountry: text('found_country').notNull(),
    decision: text('decision').$type<'keep' | 'move'>(),
    reason: text('reason'),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: time('decided_at'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('country_checks_open_idx')
      .on(t.userId, t.source)
      .where(sql`${t.decidedAt} is null`),
    index('country_checks_country_idx').on(t.countryCode, t.id),
    check('country_checks_source', sql`${t.source} in ('phone', 'payment')`),
    check('country_checks_found', sql`${t.foundCountry} ~ '^[A-Z]{2}$'`),
    check(
      'country_checks_decision',
      sql`(${t.decision} is null) = (${t.decidedAt} is null)
        and (${t.decision} is null or ${t.decision} in ('keep', 'move'))`,
    ),
  ],
);

/** A moderator warns a user (rule 3.4). */
export const warnings = pgTable(
  'warnings',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    countryCode: countryCode(),
    reason: text('reason').notNull(),
    /** The violation is serious, and the user loses the free action (rule 21.6.7). */
    isSerious: boolean('is_serious').notNull().default(false),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index('warnings_user_idx').on(t.userId, t.id)],
);

export const payouts = pgTable(
  'payouts',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    countryCode: countryCode(),
    amount: amount('amount').notNull(),
    currency: text('currency').notNull(),
    status: transferStatus('status').notNull().default('pending'),
    onHold: boolean('on_hold').notNull().default(false),
    provider: text('provider').notNull(),
    providerRef: text('provider_ref'),
    sentAt: time('sent_at'),
    createdAt: createdAt(),
  },
  (t) => [
    index('payouts_user_idx').on(t.userId, t.id),
    index('payouts_country_idx').on(t.countryCode, t.id),
    index('payouts_pending_idx').on(t.id).where(sql`${t.status} = 'pending'`),
    check('payouts_amount', sql`${t.amount} > 0`),
  ],
);

export const rewards = pgTable(
  'rewards',
  {
    id: id(),
    referralId: uuid('referral_id')
      .notNull()
      .references(() => referrals.id),
    paymentId: uuid('payment_id')
      .notNull()
      .references(() => payments.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    kind: rewardKind('kind').notNull(),
    countryCode: countryCode(),
    amount: amount('amount').notNull(),
    commission: amount('commission').notNull(),
    /** The part of the commission that the partner gets (rule 10.10). */
    partnerId: uuid('partner_id').references((): AnyPgColumn => partners.id),
    partnerShare: amount('partner_share').notNull().default(0),
    currency: text('currency').notNull(),
    status: rewardStatus('status').notNull().default('held'),
    onHold: boolean('on_hold').notNull().default(false),
    payoutId: uuid('payout_id').references(() => payouts.id),
    availableAt: time('available_at'),
    createdAt: createdAt(),
  },
  (t) => [
    // A second payment cannot make a second reward.
    uniqueIndex('rewards_referral_kind_idx').on(t.referralId, t.kind),
    index('rewards_user_idx').on(t.userId, t.id),
    index('rewards_payment_idx').on(t.paymentId),
    index('rewards_payout_idx').on(t.payoutId),
    index('rewards_held_idx').on(t.id).where(sql`${t.status} = 'held'`),
    check(
      'rewards_amount',
      sql`${t.amount} > 0 and ${t.commission} >= 0 and ${t.commission} < ${t.amount}`,
    ),
    check(
      'rewards_partner_share',
      sql`${t.partnerShare} between 0 and ${t.commission}
        and (${t.partnerShare} = 0 or ${t.partnerId} is not null)`,
    ),
    check('rewards_payout', sql`(${t.status} = 'paid') = (${t.payoutId} is not null)`),
  ],
);

export const refunds = pgTable(
  'refunds',
  {
    id: id(),
    paymentId: uuid('payment_id')
      .notNull()
      .references(() => payments.id),
    /** `null` if the refund is for the full payment. */
    rewardId: uuid('reward_id')
      .unique()
      .references(() => rewards.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    countryCode: countryCode(),
    amount: amount('amount').notNull(),
    currency: text('currency').notNull(),
    reason: text('reason').notNull(),
    status: transferStatus('status').notNull().default('pending'),
    providerRef: text('provider_ref'),
    sentAt: time('sent_at'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('refunds_full_payment_idx').on(t.paymentId).where(sql`${t.rewardId} is null`),
    index('refunds_payment_idx').on(t.paymentId),
    index('refunds_user_idx').on(t.userId, t.id),
    index('refunds_pending_idx').on(t.id).where(sql`${t.status} = 'pending'`),
    check('refunds_amount', sql`${t.amount} > 0`),
  ],
);

/** Each transaction adds to zero. A positive amount is a debit. Nobody can change an entry. */
export const ledgerEntries = pgTable(
  'ledger_entries',
  {
    id: id(),
    transactionId: uuid('transaction_id').notNull(),
    account: ledgerAccount('account').notNull(),
    /** Only for `referrer_payable` and `payout_payable`. */
    userId: uuid('user_id').references(() => users.id),
    /** Only for `partner_payable`. */
    partnerId: uuid('partner_id').references((): AnyPgColumn => partners.id),
    countryCode: countryCode(),
    amount: amount('amount').notNull(),
    currency: text('currency').notNull(),
    paymentId: uuid('payment_id').references(() => payments.id),
    rewardId: uuid('reward_id').references(() => rewards.id),
    payoutId: uuid('payout_id').references(() => payouts.id),
    createdAt: createdAt(),
  },
  (t) => [
    index('ledger_entries_transaction_idx').on(t.transactionId),
    index('ledger_entries_account_idx').on(t.account, t.countryCode, t.id),
    index('ledger_entries_payment_idx').on(t.paymentId),
    check('ledger_entries_amount', sql`${t.amount} <> 0`),
  ],
);

// ---------------------------------------------------------------------------
// Discovery: saved searches, reviews, scores and the settings of the assistant.
// ---------------------------------------------------------------------------

export const savedSearches = pgTable(
  'saved_searches',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    name: text('name').notNull(),
    filters: jsonb('filters').notNull(),
    alerts: boolean('alerts').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [index('saved_searches_user_idx').on(t.userId, t.id)],
);

/** One row for each alert. The key stops a second alert for the same need and person. */
export const searchAlerts = pgTable(
  'search_alerts',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    needId: uuid('need_id')
      .notNull()
      .references(() => needs.id),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.needId] }),
    index('search_alerts_user_time_idx').on(t.userId, t.createdAt),
  ],
);

export const reviews = pgTable(
  'reviews',
  {
    id: id(),
    referralId: uuid('referral_id')
      .notNull()
      .references(() => referrals.id),
    authorId: uuid('author_id')
      .notNull()
      .references(() => users.id),
    /** The subject is one person or one organisation. */
    subjectUserId: uuid('subject_user_id').references(() => users.id),
    subjectOrganisationId: uuid('subject_organisation_id').references(() => organisations.id),
    countryCode: text('country_code')
      .notNull()
      .references(() => countries.code),
    stars: smallint('stars').notNull(),
    body: text('body').notNull(),
    reply: text('reply'),
    repliedAt: time('replied_at'),
    hiddenAt: time('hidden_at'),
    createdAt: createdAt(),
  },
  (t) => [
    // One review for each side of a referral, also if an organisation has many members.
    uniqueIndex('reviews_referral_subject_idx').on(
      t.referralId,
      sql`coalesce(${t.subjectUserId}, ${t.subjectOrganisationId})`,
    ),
    index('reviews_subject_user_idx').on(t.subjectUserId, t.id),
    index('reviews_subject_organisation_idx').on(t.subjectOrganisationId, t.id),
    check('reviews_subject', sql`num_nonnulls(${t.subjectUserId}, ${t.subjectOrganisationId}) = 1`),
    check('reviews_stars', sql`${t.stars} between 1 and 5`),
  ],
);

export const reviewAppeals = pgTable(
  'review_appeals',
  {
    id: id(),
    reviewId: uuid('review_id')
      .notNull()
      .unique()
      .references(() => reviews.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    countryCode: text('country_code')
      .notNull()
      .references(() => countries.code),
    reason: text('reason').notNull(),
    status: disputeStatus('status').notNull().default('open'),
    isAccepted: boolean('is_accepted'),
    decision: text('decision'),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: time('decided_at'),
    createdAt: createdAt(),
  },
  (t) => [index('review_appeals_status_idx').on(t.status, t.id)],
);

/** The system calculates a score again after each final result or review. */
export const scores = pgTable(
  'scores',
  {
    id: id(),
    userId: uuid('user_id')
      .unique()
      .references(() => users.id),
    organisationId: uuid('organisation_id')
      .unique()
      .references(() => organisations.id),
    completed: integer('completed').notNull().default(0),
    successful: integer('successful').notNull().default(0),
    reviews: integer('reviews').notNull().default(0),
    stars: real('stars'),
    /** The lower limit of the Wilson interval, from 0 to 1 (rule 12.4). */
    rank: real('rank').notNull().default(0),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('scores_subject', sql`num_nonnulls(${t.userId}, ${t.organisationId}) = 1`),
    check('scores_values', sql`${t.successful} between 0 and ${t.completed}`),
  ],
);

/** The newest row is the active setting. The keys of the providers stay in the environment. */
export const aiSettings = pgTable('ai_settings', {
  id: id(),
  provider: text('provider').notNull(),
  model: text('model').notNull(),
  endpoint: text('endpoint'),
  isEnabled: boolean('is_enabled').notNull().default(true),
  updatedBy: uuid('updated_by')
    .notNull()
    .references(() => users.id),
  createdAt: createdAt(),
});

// Better Auth reads a session and its user in one query with these relations.
export const usersRelations = relations(users, ({ many }) => ({
  sessions: many(sessions),
  accounts: many(accounts),
}));
export const sessionsRelations = relations(sessions, ({ one }) => ({
  user: one(users, { fields: [sessions.userId], references: [users.id] }),
}));
export const accountsRelations = relations(accounts, ({ one }) => ({
  user: one(users, { fields: [accounts.userId], references: [users.id] }),
}));

// ---------------------------------------------------------------------------
// Moderation. See docs/architecture/step-5-admin-safety.md.
// ---------------------------------------------------------------------------

/** The person who decides, and the decision. */
const decision = () => ({
  status: disputeStatus('status').notNull().default('open'),
  isAccepted: boolean('is_accepted'),
  decision: text('decision'),
  decidedBy: uuid('decided_by').references(() => users.id),
  decidedAt: time('decided_at'),
});

/** A target has no foreign key, because it can be in one of four tables. */
export const reports = pgTable(
  'reports',
  {
    id: id(),
    reporterId: uuid('reporter_id')
      .notNull()
      .references(() => users.id),
    targetType: moderationTarget('target_type').notNull(),
    targetId: uuid('target_id').notNull(),
    countryCode: countryCode(),
    reason: reportReason('reason').notNull(),
    details: text('details'),
    ...decision(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('reports_open_idx')
      .on(t.reporterId, t.targetType, t.targetId)
      .where(sql`${t.status} = 'open'`),
    index('reports_target_idx').on(t.targetType, t.targetId),
    index('reports_country_status_idx').on(t.countryCode, t.status, t.id),
  ],
);

/** Each hidden or deleted item. A trigger applies the row to the item. */
export const removals = pgTable(
  'removals',
  {
    id: id(),
    targetType: moderationTarget('target_type').notNull(),
    targetId: uuid('target_id').notNull(),
    countryCode: countryCode(),
    kind: removalKind('kind').notNull(),
    reason: text('reason').notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    /** The state of the user or organisation before the deletion. The trigger writes it. */
    previousStatus: text('previous_status'),
    endedAt: time('ended_at'),
    endedBy: uuid('ended_by').references(() => users.id),
    erasureReason: erasureReason('erasure_reason'),
    erasureRequestedBy: uuid('erasure_requested_by').references(() => users.id),
    erasureApprovedBy: uuid('erasure_approved_by').references(() => users.id),
    erasedAt: time('erased_at'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('removals_active_idx')
      .on(t.targetType, t.targetId)
      .where(sql`${t.endedAt} is null`),
    index('removals_country_idx').on(t.countryCode, t.id),
    index('removals_erasure_idx')
      .on(t.createdAt)
      .where(sql`${t.erasureApprovedBy} is not null and ${t.erasedAt} is null`),
    check(
      'removals_kind',
      sql`${t.kind} = 'deleted' or ${t.targetType}::text in ('need', 'review', 'opportunity')`,
    ),
    check(
      'removals_erasure',
      sql`(${t.erasureReason} is null) = (${t.erasureRequestedBy} is null)
        and (${t.erasureRequestedBy} is null or ${t.kind} = 'deleted')
        and (${t.erasureApprovedBy} is null or ${t.erasureRequestedBy} is not null)
        and (${t.erasedAt} is null or (${t.erasureApprovedBy} is not null and ${t.endedAt} is null))`,
    ),
    // Permanent erasure needs a second administrator (rule 17.9).
    check('removals_second_person', sql`${t.erasureApprovedBy} <> ${t.erasureRequestedBy}`),
  ],
);

export const appeals = pgTable(
  'appeals',
  {
    id: id(),
    removalId: uuid('removal_id')
      .notNull()
      .unique()
      .references(() => removals.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    countryCode: countryCode(),
    reason: text('reason').notNull(),
    ...decision(),
    createdAt: createdAt(),
  },
  (t) => [index('appeals_status_idx').on(t.status, t.id)],
);

/** A person asks for a correction or a deletion of their data (rule 15.10). */
export const privacyRequests = pgTable(
  'privacy_requests',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    countryCode: countryCode(),
    kind: privacyKind('kind').notNull(),
    details: text('details'),
    ...decision(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('privacy_requests_open_idx').on(t.userId, t.kind).where(sql`${t.status} = 'open'`),
    index('privacy_requests_country_status_idx').on(t.countryCode, t.status, t.id),
  ],
);

/** One row for each sign-up. A row without a person is a reservation for some minutes. */
export const signUps = pgTable(
  'sign_ups',
  {
    id: id(),
    userId: uuid('user_id')
      .unique()
      .references(() => users.id),
    /** The encrypted address. The trigger of `users` finds the reservation with it. */
    email: text('email'),
    /** A keyed hash of the IP address. The table does not show the address. */
    ipKey: text('ip_key'),
    network: networkResult('network').notNull(),
    status: signUpStatus('status').notNull(),
    decision: text('decision'),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: time('decided_at'),
    createdAt: createdAt(),
  },
  (t) => [
    index('sign_ups_ip_idx').on(t.ipKey),
    index('sign_ups_email_idx').on(t.email).where(sql`${t.userId} is null`),
    index('sign_ups_waiting_idx').on(t.id).where(sql`${t.status} = 'waiting'`),
  ],
);

/** An address with many true users, for example an office or a school (rule 21.4.4). */
export const networkExceptions = pgTable(
  'network_exceptions',
  {
    ipKey: text('ip_key').primaryKey(),
    countryCode: countryCode(),
    maxAccounts: integer('max_accounts').notNull(),
    reason: text('reason').notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [check('network_exceptions_max', sql`${t.maxAccounts} between 6 and 10000`)],
);

// ---------------------------------------------------------------------------
// Partners. See docs/architecture/step-6-partners.md.
// ---------------------------------------------------------------------------

export const partners = pgTable(
  'partners',
  {
    id: id(),
    name: text('name').notNull(),
    website: text('website').notNull(),
    countryCode: countryCode(),
    /** The person who controls the clients and the webhooks. */
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id),
    mode: partnerMode('mode').notNull(),
    status: partnerStatus('status').notNull().default('waiting'),
    decision: text('decision'),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: time('decided_at'),
    createdAt: createdAt(),
  },
  (t) => [
    index('partners_owner_idx').on(t.ownerId, t.id),
    index('partners_country_idx').on(t.countryCode, t.id),
  ],
);

/** The share of the platform commission. The newest approved row is active. */
export const partnerShares = pgTable(
  'partner_shares',
  {
    id: id(),
    partnerId: uuid('partner_id')
      .notNull()
      .references(() => partners.id),
    shareBps: integer('share_bps').notNull(),
    status: priceStatus('status').notNull().default('proposed'),
    reason: text('reason').notNull(),
    proposedBy: uuid('proposed_by')
      .notNull()
      .references(() => users.id),
    approvedBy: uuid('approved_by').references(() => users.id),
    approvedAt: time('approved_at'),
    createdAt: createdAt(),
  },
  (t) => [
    index('partner_shares_current_idx').on(t.partnerId, t.status, t.approvedAt),
    check('partner_shares_value', sql`${t.shareBps} between 0 and 10000`),
    // A change needs a second person, as for a price.
    check(
      'partner_shares_second_person',
      sql`(${t.status} = 'approved') = (${t.approvedBy} is not null and ${t.approvedAt} is not null)
        and ${t.approvedBy} is distinct from ${t.proposedBy}`,
    ),
  ],
);

/** The payments that a partner collected in one month, as the partner reports them (rule 24.4). */
export const partnerReports = pgTable(
  'partner_reports',
  {
    id: id(),
    partnerId: uuid('partner_id')
      .notNull()
      .references(() => partners.id),
    countryCode: countryCode(),
    /** For example "2027-01". The newest report of a month is the valid one. */
    month: text('month').notNull(),
    currency: text('currency').notNull(),
    lines: jsonb('lines').$type<{ reference: string; amount: number }[]>().notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index('partner_reports_month_idx').on(t.partnerId, t.month, t.id),
    check('partner_reports_month', sql`${t.month} ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'`),
  ],
);

/** The part of the income that the country of the requester gets (rule 25.9). The newest row is active. */
export const countryShares = pgTable(
  'country_shares',
  {
    id: id(),
    requesterCountry: text('requester_country')
      .notNull()
      .references(() => countries.code),
    referrerCountry: text('referrer_country')
      .notNull()
      .references(() => countries.code),
    shareBps: integer('share_bps').notNull(),
    reason: text('reason').notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index('country_shares_pair_idx').on(t.requesterCountry, t.referrerCountry, t.createdAt),
    check('country_shares_value', sql`${t.shareBps} between 0 and 10000`),
    check('country_shares_pair', sql`${t.requesterCountry} <> ${t.referrerCountry}`),
  ],
);

/** An OAuth client of a partner. An administrator approves it (rule 10.7). */
export const partnerClients = pgTable(
  'partner_clients',
  {
    id: id(),
    partnerId: uuid('partner_id')
      .notNull()
      .references(() => partners.id),
    clientId: text('client_id')
      .notNull()
      .unique()
      .references(() => oauthClients.clientId),
    name: text('name').notNull(),
    redirectUris: text('redirect_uris').array().notNull(),
    scopes: text('scopes').array().notNull(),
    hasSecret: boolean('has_secret').notNull(),
    status: partnerStatus('status').notNull().default('waiting'),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: time('decided_at'),
    createdAt: createdAt(),
  },
  (t) => [index('partner_clients_partner_idx').on(t.partnerId, t.id)],
);

export const webhooks = pgTable(
  'webhooks',
  {
    id: id(),
    partnerId: uuid('partner_id')
      .notNull()
      .references(() => partners.id),
    url: text('url').notNull(),
    secret: encryptedValue('secret', 'webhooks.secret').notNull(),
    status: webhookStatus('status').notNull().default('active'),
    createdAt: createdAt(),
  },
  (t) => [
    index('webhooks_partner_idx').on(t.partnerId, t.id),
    check('webhooks_encrypted', sql`${t.secret} ~ '^v1[.]'`),
  ],
);

/** One message to one webhook. It has no contact data. */
export const webhookDeliveries = pgTable(
  'webhook_deliveries',
  {
    id: id(),
    webhookId: uuid('webhook_id')
      .notNull()
      .references(() => webhooks.id),
    /** The outbox event. The receiver finds a repeated message with it. */
    eventId: uuid('event_id').notNull(),
    referralId: uuid('referral_id')
      .notNull()
      .references(() => referrals.id),
    referralStatus: referralStatus('referral_status').notNull(),
    occurredAt: time('occurred_at').notNull(),
    status: deliveryStatus('status').notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: time('next_attempt_at').notNull().defaultNow(),
    /** A short code, for example `status_500` or `address_not_permitted`. */
    result: text('result'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('webhook_deliveries_event_idx').on(t.webhookId, t.eventId),
    index('webhook_deliveries_due_idx').on(t.nextAttemptAt).where(sql`${t.status} = 'pending'`),
    index('webhook_deliveries_created_idx').on(t.createdAt),
  ],
);

/** The first result of a request. A repeated request makes no second record (rule 10.15). */
export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    partnerId: uuid('partner_id')
      .notNull()
      .references(() => partners.id),
    key: text('key').notNull(),
    /** A keyed hash of the operation and its input. */
    requestHash: text('request_hash').notNull(),
    /** The need or the referral. The table does not have the content of the answer. */
    resultId: uuid('result_id').notNull(),
    expiresAt: time('expires_at').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.partnerId, t.key] }),
    index('idempotency_keys_expiry_idx').on(t.expiresAt),
  ],
);

/** Each call of a partner (rule 10.14). It has no input text. */
export const partnerCalls = pgTable(
  'partner_calls',
  {
    id: id(),
    partnerId: uuid('partner_id')
      .notNull()
      .references(() => partners.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    clientId: text('client_id').notNull(),
    channel: partnerChannel('channel').notNull(),
    operation: text('operation').notNull(),
    /** `ok` or the code of the error. */
    result: text('result').notNull(),
    milliseconds: integer('milliseconds').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('partner_calls_partner_idx').on(t.partnerId, t.id),
    index('partner_calls_created_idx').on(t.createdAt),
  ],
);

// ---------------------------------------------------------------------------
// The OAuth server. Better Auth selects the names of the fields. Only the `identity` context
// can use these tables.
// ---------------------------------------------------------------------------

export const jwks = pgTable('jwks', {
  id: id(),
  publicKey: text('public_key').notNull(),
  /** Better Auth encrypts this key with its secret. */
  privateKey: text('private_key').notNull(),
  createdAt: createdAt(),
  expiresAt: time('expires_at'),
  alg: text('alg'),
  crv: text('crv'),
});

export const oauthClients = pgTable('oauth_clients', {
  id: id(),
  clientId: text('client_id').notNull().unique(),
  clientSecret: text('client_secret'),
  clientDiscoveryId: text('client_discovery_id'),
  /** A trigger sets this value from the state of the partner and its client. */
  disabled: boolean('disabled').notNull().default(true),
  skipConsent: boolean('skip_consent'),
  enableEndSession: boolean('enable_end_session'),
  subjectType: text('subject_type'),
  scopes: text('scopes').array(),
  clientCredentialsScopes: text('client_credentials_scopes').array(),
  userId: uuid('user_id').references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  name: text('name'),
  uri: text('uri'),
  icon: text('icon'),
  contacts: text('contacts').array(),
  tos: text('tos'),
  policy: text('policy'),
  softwareId: text('software_id'),
  softwareVersion: text('software_version'),
  softwareStatement: text('software_statement'),
  redirectUris: text('redirect_uris').array().notNull(),
  postLogoutRedirectUris: text('post_logout_redirect_uris').array(),
  backchannelLogoutUri: text('backchannel_logout_uri'),
  backchannelLogoutSessionRequired: boolean('backchannel_logout_session_required'),
  tokenEndpointAuthMethod: text('token_endpoint_auth_method'),
  applicationType: text('application_type'),
  jwks: text('jwks'),
  jwksUri: text('jwks_uri'),
  grantTypes: text('grant_types').array(),
  responseTypes: text('response_types').array(),
  requirePKCE: boolean('require_pkce'),
  dpopBoundAccessTokens: boolean('dpop_bound_access_tokens').default(false),
  referenceId: text('reference_id'),
  metadata: jsonb('metadata'),
});

export const oauthResources = pgTable('oauth_resources', {
  id: id(),
  identifier: text('identifier').notNull().unique(),
  name: text('name').notNull(),
  accessTokenTtl: integer('access_token_ttl'),
  refreshTokenTtl: integer('refresh_token_ttl'),
  signingAlgorithm: text('signing_algorithm'),
  signingKeyId: text('signing_key_id'),
  allowedScopes: text('allowed_scopes').array(),
  customClaims: jsonb('custom_claims'),
  dpopBoundAccessTokensRequired: boolean('dpop_bound_access_tokens_required').default(false),
  disabled: boolean('disabled').default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  policyVersion: integer('policy_version').default(1),
  metadata: jsonb('metadata'),
});

export const oauthClientResources = pgTable(
  'oauth_client_resources',
  {
    id: id(),
    clientId: text('client_id')
      .notNull()
      .references(() => oauthClients.clientId, { onDelete: 'cascade' }),
    resourceId: text('resource_id')
      .notNull()
      .references(() => oauthResources.identifier, { onDelete: 'cascade' }),
    metadata: jsonb('metadata'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('oauth_client_resources_idx').on(t.clientId, t.resourceId)],
);

/** The columns that both kinds of token have. The table contains only a hash of the token. */
const oauthToken = () => ({
  id: id(),
  token: text('token').notNull().unique(),
  clientId: text('client_id')
    .notNull()
    .references(() => oauthClients.clientId),
  sessionId: uuid('session_id').references(() => sessions.id, { onDelete: 'set null' }),
  referenceId: text('reference_id'),
  authorizationCodeId: text('authorization_code_id'),
  resources: text('resources').array(),
  requestedUserInfoClaims: text('requested_user_info_claims').array(),
  expiresAt: time('expires_at').notNull(),
  createdAt: createdAt(),
  revoked: time('revoked'),
  confirmation: jsonb('confirmation'),
  scopes: text('scopes').array().notNull(),
});

export const oauthRefreshTokens = pgTable(
  'oauth_refresh_tokens',
  {
    ...oauthToken(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    rotatedAt: time('rotated_at'),
    rotationReplayResponse: text('rotation_replay_response'),
    rotationReplayExpiresAt: time('rotation_replay_expires_at'),
    authTime: time('auth_time'),
  },
  (t) => [
    index('oauth_refresh_tokens_user_idx').on(t.userId, t.clientId),
    index('oauth_refresh_tokens_client_idx').on(t.clientId),
    index('oauth_refresh_tokens_session_idx').on(t.sessionId),
    index('oauth_refresh_tokens_code_idx').on(t.authorizationCodeId),
  ],
);

export const oauthAccessTokens = pgTable(
  'oauth_access_tokens',
  {
    ...oauthToken(),
    userId: uuid('user_id').references(() => users.id),
    refreshId: uuid('refresh_id').references(() => oauthRefreshTokens.id, { onDelete: 'cascade' }),
  },
  (t) => [
    index('oauth_access_tokens_user_idx').on(t.userId, t.clientId),
    index('oauth_access_tokens_client_idx').on(t.clientId),
    index('oauth_access_tokens_session_idx').on(t.sessionId),
    index('oauth_access_tokens_refresh_idx').on(t.refreshId),
    index('oauth_access_tokens_code_idx').on(t.authorizationCodeId),
  ],
);

export const oauthConsents = pgTable(
  'oauth_consents',
  {
    id: id(),
    clientId: text('client_id')
      .notNull()
      .references(() => oauthClients.clientId),
    userId: uuid('user_id').references(() => users.id),
    referenceId: text('reference_id'),
    resources: text('resources').array(),
    requestedUserInfoClaims: text('requested_user_info_claims').array(),
    scopes: text('scopes').array().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('oauth_consents_user_idx').on(t.userId, t.clientId)],
);

export const oauthClientAssertions = pgTable('oauth_client_assertions', {
  // Better Auth uses the hash of the assertion as the id.
  id: text('id').primaryKey(),
  expiresAt: time('expires_at').notNull(),
});

// ---------------------------------------------------------------------------
// Promotions: the sponsored positions. Only the `system` context writes these tables.
// ---------------------------------------------------------------------------

/** The cities that have their own positions (rule 13.3). A country always has positions. */
export const promotionCities = pgTable(
  'promotion_cities',
  {
    placeId: uuid('place_id')
      .primaryKey()
      .references(() => places.id),
    countryCode: countryCode(),
    isOpen: boolean('is_open').notNull().default(true),
    changedBy: uuid('changed_by')
      .notNull()
      .references(() => users.id),
    updatedAt: updatedAt(),
  },
  (t) => [index('promotion_cities_country_idx').on(t.countryCode)],
);

/** One hour in one market. The first bid or purchase makes the row and fixes the price. */
export const promotionPeriods = pgTable(
  'promotion_periods',
  {
    id: id(),
    countryCode: countryCode(),
    /** `null`: the positions of the country. */
    placeId: uuid('place_id').references(() => places.id),
    startsAt: time('starts_at').notNull(),
    priceId: uuid('price_id')
      .notNull()
      .references(() => countryPrices.id),
    minimumPrice: amount('minimum_price').notNull(),
    priceStep: amount('price_step').notNull(),
    currency: text('currency').notNull(),
    /** The time when the worker selected the winners. */
    closedAt: time('closed_at'),
    createdAt: createdAt(),
  },
  (t) => [
    unique('promotion_periods_market_idx')
      .on(t.countryCode, t.placeId, t.startsAt)
      .nullsNotDistinct(),
    index('promotion_periods_open_idx').on(t.startsAt).where(sql`${t.closedAt} is null`),
    check('promotion_periods_price', sql`${t.minimumPrice} > 0 and ${t.priceStep} > 0`),
  ],
);

export const promotionBids = pgTable(
  'promotion_bids',
  {
    id: id(),
    periodId: uuid('period_id')
      .notNull()
      .references(() => promotionPeriods.id),
    /** Equal to the start of the period. The unique index needs it. */
    startsAt: time('starts_at').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    needId: uuid('need_id')
      .notNull()
      .references(() => needs.id),
    /** The highest price that the person pays, without tax. */
    amount: amount('amount').notNull(),
    status: bidStatus('status').notNull().default('active'),
    /** The first of two equal bids wins. A higher bid gets a new time. */
    bidAt: time('bid_at').notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    // One position for each person and hour, in all markets together (rule 13.10).
    uniqueIndex('promotion_bids_person_idx')
      .on(t.userId, t.startsAt)
      .where(sql`${t.status} = 'active'`),
    index('promotion_bids_period_idx').on(t.periodId, t.status),
    index('promotion_bids_user_idx').on(t.userId, t.id),
    check('promotion_bids_amount', sql`${t.amount} > 0`),
  ],
);

export const promotionPositions = pgTable(
  'promotion_positions',
  {
    id: id(),
    periodId: uuid('period_id')
      .notNull()
      .references(() => promotionPeriods.id),
    startsAt: time('starts_at').notNull(),
    number: smallint('number').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    needId: uuid('need_id')
      .notNull()
      .references(() => needs.id),
    /** `null`: the person bought a free position. */
    bidId: uuid('bid_id')
      .unique()
      .references(() => promotionBids.id),
    price: amount('price').notNull(),
    status: positionStatus('status').notNull().default('waiting'),
    /** The position becomes free if there is no payment before this time. */
    payBefore: time('pay_before').notNull(),
    /** An administrator removed the promotion (rule 17.3). */
    removedAt: time('removed_at'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('promotion_positions_number_idx')
      .on(t.periodId, t.number)
      .where(sql`${t.status} <> 'ended'`),
    uniqueIndex('promotion_positions_person_idx')
      .on(t.userId, t.startsAt)
      .where(sql`${t.status} <> 'ended'`),
    index('promotion_positions_user_idx').on(t.userId, t.id),
    index('promotion_positions_waiting_idx').on(t.payBefore).where(sql`${t.status} = 'waiting'`),
    check('promotion_positions_number', sql`${t.number} between 1 and 5`),
    check('promotion_positions_price', sql`${t.price} > 0`),
  ],
);

// ---------------------------------------------------------------------------
// Agents. See docs/architecture/step-7-agents-promotions.md. Only the `system` context writes these
// tables. The triggers of `0020_agent_security.sql` control the money of a rule.
// ---------------------------------------------------------------------------

export const agents = pgTable(
  'agents',
  {
    id: id(),
    /** The person who made the agent. The agent uses the plan of this person (rule 21.5.10). */
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    /** `null`: the person is the owner. */
    organisationId: uuid('organisation_id').references(() => organisations.id),
    countryCode: countryCode(),
    name: text('name').notNull(),
    description: text('description').notNull(),
    status: agentStatus('status').notNull().default('active'),
    /** The A2A address of a seller. A buyer has no value. */
    endpointUrl: text('endpoint_url'),
    /** Signs the messages to the address. */
    secret: encryptedValue('secret', 'agents.secret'),
    testStatus: agentTestStatus('test_status').notNull().default('none'),
    testedAt: time('tested_at'),
    stoppedAt: time('stopped_at'),
    /** The reason of an administrator. `null`: the owner stopped the agent. */
    stopReason: text('stop_reason'),
    createdAt: createdAt(),
  },
  (t) => [
    index('agents_user_idx').on(t.userId, t.id),
    index('agents_organisation_idx').on(t.organisationId),
    index('agents_country_idx').on(t.countryCode, t.id),
    check('agents_seller', sql`(${t.endpointUrl} is null) = (${t.secret} is null)`),
    check('agents_test', sql`(${t.endpointUrl} is null) = (${t.testStatus} = 'none')`),
    check('agents_encrypted', sql`${t.secret} ~ '^v1[.]'`),
    check('agents_stopped', sql`(${t.status} = 'stopped') = (${t.stoppedAt} is not null)`),
  ],
);

/** The database has only a keyed hash of the key. */
export const agentKeys = pgTable(
  'agent_keys',
  {
    id: id(),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id),
    keyHash: text('key_hash').notNull().unique(),
    /** The last characters. The owner finds the key in a list with them. */
    hint: text('hint').notNull(),
    revokedAt: time('revoked_at'),
    lastUsedAt: time('last_used_at'),
    createdAt: createdAt(),
  },
  (t) => [index('agent_keys_agent_idx').on(t.agentId, t.id)],
);

/** One simple rule for one field of a result. It never contains code or a pattern (rule 11.8). */
export type AgentCheck = {
  field: string;
  /** The limits are for the characters, the value or the items. */
  kind: 'text' | 'number' | 'list' | 'boolean';
  min?: number;
  max?: number;
};

/** The terms of an offer do not change, because an order refers to them. */
export const agentOffers = pgTable(
  'agent_offers',
  {
    id: id(),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id),
    countryCode: countryCode(),
    title: text('title').notNull(),
    description: text('description').notNull(),
    category: text('category').notNull(),
    /** What the agent does not do (rule 11.2). */
    limits: text('limits').notNull(),
    price: amount('price').notNull(),
    currency: text('currency').notNull(),
    timeLimitMinutes: integer('time_limit_minutes').notNull(),
    checks: jsonb('checks').$type<AgentCheck[]>().notNull(),
    stoppedAt: time('stopped_at'),
    createdAt: createdAt(),
  },
  (t) => [
    index('agent_offers_agent_idx').on(t.agentId, t.id),
    index('agent_offers_search_idx')
      .on(t.currency, t.category, t.price)
      .where(sql`${t.stoppedAt} is null`),
    check('agent_offers_price', sql`${t.price} > 0`),
    check('agent_offers_time', sql`${t.timeLimitMinutes} between 5 and 10080`),
    check(
      'agent_offers_checks',
      sql`jsonb_typeof(${t.checks}) = 'array' and jsonb_array_length(${t.checks}) between 1 and 20`,
    ),
  ],
);

/** The spending rule of a buyer agent (rules 10.13 and 11.5). */
export const agentRules = pgTable(
  'agent_rules',
  {
    id: id(),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id),
    /** The person who pays, and who gets the refund. */
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    countryCode: countryCode(),
    priceId: uuid('price_id')
      .notNull()
      .references(() => countryPrices.id),
    categories: text('categories').array().notNull(),
    orderLimit: amount('order_limit').notNull(),
    total: amount('total').notNull(),
    /** The owner approves an order with a higher price (rule 11.6). */
    approvalAbove: amount('approval_above').notNull(),
    currency: text('currency').notNull(),
    /** Only a trigger changes these two values. */
    reserved: amount('reserved').notNull().default(0),
    spent: amount('spent').notNull().default(0),
    status: agentRuleStatus('status').notNull().default('waiting'),
    endsAt: time('ends_at').notNull(),
    endedAt: time('ended_at'),
    /** The time when the money that is not used went back. */
    settledAt: time('settled_at'),
    createdAt: createdAt(),
  },
  (t) => [
    // One rule at a time. Thus, an order never has two possible rules.
    uniqueIndex('agent_rules_agent_idx').on(t.agentId).where(sql`${t.status} <> 'ended'`),
    index('agent_rules_user_idx').on(t.userId, t.id),
    index('agent_rules_open_idx').on(t.endsAt).where(sql`${t.settledAt} is null`),
    check(
      'agent_rules_limits',
      sql`${t.orderLimit} > 0 and ${t.total} >= ${t.orderLimit} and ${t.approvalAbove} >= 0
        and cardinality(${t.categories}) between 1 and 20`,
    ),
    check(
      'agent_rules_money',
      sql`${t.reserved} >= 0 and ${t.spent} >= 0 and ${t.reserved} + ${t.spent} <= ${t.total}`,
    ),
    // A provider holds money for a maximum of 90 days.
    check('agent_rules_period', sql`${t.endsAt} <= ${t.createdAt} + interval '61 days'`),
    check('agent_rules_ended', sql`(${t.status} = 'ended') = (${t.endedAt} is not null)`),
    check(
      'agent_rules_settled',
      sql`${t.settledAt} is null or (${t.status} = 'ended' and ${t.reserved} = 0)`,
    ),
  ],
);

export const agentOrders = pgTable(
  'agent_orders',
  {
    id: id(),
    offerId: uuid('offer_id')
      .notNull()
      .references(() => agentOffers.id),
    ruleId: uuid('rule_id')
      .notNull()
      .references(() => agentRules.id),
    buyerAgentId: uuid('buyer_agent_id')
      .notNull()
      .references(() => agents.id),
    sellerAgentId: uuid('seller_agent_id')
      .notNull()
      .references(() => agents.id),
    /** The person who gets the money of the sale. */
    sellerUserId: uuid('seller_user_id')
      .notNull()
      .references(() => users.id),
    countryCode: countryCode(),
    price: amount('price').notNull(),
    commission: amount('commission').notNull(),
    currency: text('currency').notNull(),
    status: agentOrderStatus('status').notNull(),
    /** A repeated request with the same key makes no second order (rule 10.15). */
    requestKey: text('request_key').notNull(),
    /** What the buyer asks for. It has no contact data. */
    input: jsonb('input').$type<Record<string, unknown>>().notNull(),
    result: jsonb('result').$type<Record<string, unknown>>(),
    /** A short code of the end, for example `check_summary` or `no_answer`. */
    reason: text('reason'),
    approvedBy: uuid('approved_by').references(() => users.id),
    /** The state ends at this time if there is no answer. */
    dueAt: time('due_at').notNull(),
    endedAt: time('ended_at'),
    /** An administrator, or a reversal, stops the money of the seller. */
    onHold: boolean('on_hold').notNull().default(false),
    payoutId: uuid('payout_id').references(() => payouts.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('agent_orders_request_idx').on(t.buyerAgentId, t.requestKey),
    index('agent_orders_seller_idx').on(t.sellerAgentId, t.id),
    index('agent_orders_rule_idx').on(t.ruleId, t.status),
    index('agent_orders_seller_user_idx').on(t.sellerUserId, t.status),
    index('agent_orders_payout_idx').on(t.payoutId),
    index('agent_orders_due_idx')
      .on(t.dueAt)
      .where(sql`${t.status} in ('bid', 'approval', 'working')`),
    check(
      'agent_orders_amount',
      sql`${t.price} > 0 and ${t.commission} >= 0 and ${t.commission} < ${t.price}`,
    ),
    check('agent_orders_payout', sql`${t.payoutId} is null or ${t.status} = 'passed'`),
    check(
      'agent_orders_ended',
      sql`(${t.status} in ('bid', 'approval', 'working')) = (${t.endedAt} is null)`,
    ),
  ],
);

/** One A2A task for a seller: an order, or the test before the first sale (rule 11.3). */
export const agentTasks = pgTable(
  'agent_tasks',
  {
    id: id(),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id),
    /** `null`: the test of the platform. */
    orderId: uuid('order_id')
      .unique()
      .references(() => agentOrders.id),
    status: agentTaskStatus('status').notNull().default('pending'),
    /** The id that the seller gave to the task. */
    remoteId: text('remote_id'),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: time('next_attempt_at').notNull().defaultNow(),
    dueAt: time('due_at').notNull(),
    /** A short code, for example `ok` or `status_500`. */
    outcome: text('outcome'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('agent_tasks_test_idx')
      .on(t.agentId)
      .where(sql`${t.orderId} is null and ${t.status} in ('pending', 'sent')`),
    index('agent_tasks_agent_idx').on(t.agentId, t.id),
    index('agent_tasks_next_idx')
      .on(t.nextAttemptAt)
      .where(sql`${t.status} in ('pending', 'sent')`),
  ],
);

/** Each call of an agent (rule 10.14). It has no input text. */
export const agentCalls = pgTable(
  'agent_calls',
  {
    id: id(),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id),
    operation: text('operation').notNull(),
    /** `ok` or the code of the error. */
    result: text('result').notNull(),
    milliseconds: integer('milliseconds').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('agent_calls_agent_idx').on(t.agentId, t.id),
    index('agent_calls_created_idx').on(t.createdAt),
  ],
);

/**
 * One row: the data key of the contact data, wrapped with the master key `CONTACT_DATA_KEY`.
 * `contact-key.ts` explains it.
 */
export const contactDataKeys = pgTable(
  'contact_data_keys',
  {
    id: integer('id').primaryKey().default(1),
    wrapped: text('wrapped').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('contact_data_keys_one', sql`${t.id} = 1`),
    check('contact_data_keys_wrapped', sql`${t.wrapped} ~ '^k1[.]'`),
  ],
);
